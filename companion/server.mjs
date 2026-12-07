import { spawn } from "node:child_process";
import { join } from "node:path";
import { createChatGPT } from "./vendor/local/dist/index.js";

const allowedRoles = new Set(["system", "developer", "user", "assistant"]);
let allowedModels = new Set();

function dpapi(operation, input) {
  const script = `Add-Type -AssemblyName System.Security
    $data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result = [Security.Cryptography.ProtectedData]::${operation}($data, $null, 'CurrentUser')
    [Console]::Write([Convert]::ToBase64String($result))`;
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
    let output = "";
    child.stdout.on("data", (part) => { output += part; });
    child.stdin.on("error", reject);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code || !output) reject(Error("Windows could not protect the Quizit sign-in."));
      else resolve(Buffer.from(output, "base64"));
    });
    child.stdin.end(Buffer.from(input).toString("base64"));
  });
}

const chatgpt = createChatGPT({
  appName: "Quizit",
  appId: "quizit",
  redirectPort: 0,
  sendHostId: true,
  storageDir: join(process.env.LOCALAPPDATA, "Quizit", "ChatGPT"),
  credentialEncryption: {
    id: "windows-dpapi-current-user",
    isAvailable: () => process.platform === "win32",
    encrypt: (text) => dpapi("Protect", Buffer.from(text, "utf8")),
    decrypt: async (bytes) => (await dpapi("Unprotect", bytes)).toString("utf8"),
  },
});

async function handle(action, body, signal) {
  if (action === "session") {
    const { status, sharing } = await chatgpt.getSession();
    return { status, sharing };
  }
  if (action === "signin") {
    const { status, sharing } = await chatgpt.signIn({ signal });
    return { status, sharing };
  }
  if (action === "disconnect") {
    await chatgpt.disconnect();
    return {};
  }
  if (action === "models") {
    const models = await chatgpt.listModels({ signal });
    allowedModels = new Set(models.map(({ slug }) => slug));
    return { models };
  }
  if (action !== "generate") throw Error("Unknown Quizit helper action.");
  if (body.allowanceConfirmed !== true) throw Error("Verify the Quizit app limit before generating.");
  const { model, messages } = body;
  if (!allowedModels.has(model) || !Array.isArray(messages) || !messages.length ||
      messages.some(message => !allowedRoles.has(message?.role) || typeof message.content !== "string")) {
    throw Error("Quizit sent an invalid generation request.");
  }
  const input = messages.map(({ role, content }) => ({ role: role === "system" ? "developer" : role, content }));
  const result = await chatgpt.streamResponse({ model, input, signal });
  if (!result.text.trim()) throw Error("ChatGPT returned no content.");
  return { message: { content: result.text } };
}

function reply(id, data) {
  const payload = Buffer.from(JSON.stringify({ id, ...data }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length);
  process.stdout.write(Buffer.concat([header, payload]));
}

let remainder = Buffer.alloc(0);
let pending = Promise.resolve();
const shutdown = new AbortController();
process.stdin.on("end", () => shutdown.abort());
process.stdin.on("data", (chunk) => {
  remainder = Buffer.concat([remainder, chunk]);
  while (remainder.length >= 4) {
    const size = remainder.readUInt32LE();
    if (size > 400_000) {
      shutdown.abort();
      process.stdin.destroy();
      return;
    }
    if (remainder.length < size + 4) return;
    const frame = remainder.subarray(4, size + 4);
    remainder = remainder.subarray(size + 4);
    pending = pending.then(async () => {
      if (shutdown.signal.aborted) return;
      let request;
      try {
        request = JSON.parse(frame.toString("utf8"));
        const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(600_000)]);
        const result = await handle(request.action, request.body ?? {}, signal);
        if (!shutdown.signal.aborted) reply(request.id, { result });
      } catch (error) {
        if (!shutdown.signal.aborted) reply(request?.id, { error: error.message });
      }
    });
  }
});
