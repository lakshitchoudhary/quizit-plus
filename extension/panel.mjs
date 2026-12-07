import { videoExcerpt, pdfExcerpt, sectionExcerpt } from "./focus.mjs";
import { sourceSections } from "./source-processing.mjs";
import { buildDiagram } from "./diagrams.mjs";
import { renderDiagram } from "./diagram-view.mjs";
import { pageRangeKey } from "./pdf-pages.mjs";
import { pdfAddress, fetchPDFFile } from "./pdf-connect.mjs";
import {
  ensureCards,
  schedule,
  sourceLink,
  mergePack,
  evidenceFor,
} from "./learning.mjs";
import { extractDocument } from "./documents.mjs";
import {
  videoId,
  parsePack,
  promptFor,
  countValue,
  cardOK,
  quizOK,
} from "./core.mjs";
import { buildStudyPack } from "./generation.mjs";
import { sourceIdentity, readPageText } from "./sources.mjs";
import { readCaptions } from "./captions.mjs";
const $ = (id) => document.getElementById(id);
let session = null,
  view = "summary",
  card = 0,
  flipped = false,
  question = 0,
  controller = null,
  revision = 0;
const storage = chrome.storage.local;
let lastPDFFile = null,
  lastPdfAddress = null;
const status = (text, error = false) => {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
};
const run = (fn) => async () => {
  try {
    await fn();
  } catch (e) {
    status(e.message || String(e), true);
  }
};
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const button = (text, fn, cls = "secondary") => {
  const b = node("button", text, cls);
  b.addEventListener("click", run(fn));
  return b;
};
function save() {
  if (!session) return Promise.resolve();
  session.updatedAt = new Date().toISOString();
  return storage.set({
    ["video:" + session.id]: JSON.parse(JSON.stringify(session)),
  });
}
function sourceChanged() {
  const length = $("transcript").value.length;
  $("charCount").textContent = `${length.toLocaleString()} characters`;
  $("sourceBadge").textContent = length >= 150 ? "Ready" : "Needed";
  $("readyBadge").textContent =
    length >= 150 ? "Ready to study" : "Add material";
  $("readyBadge").classList.toggle("ready", length >= 150);
  $("generate").disabled = length < 150 || !!controller;
  updateFocusOptions();
}
function stop() {
  controller?.abort();
}
function counts() {
  return {
    difficulty: $("difficulty").value,
    cards: countValue($("cardCount").value),
    quiz: countValue($("quizCount").value),
  };
}
function busy(value) {
  $("study").inert = value;
  [
    "generate",
    "creationType",
    "diagramKind",
    "addFile",
    "applyPdfPages",
    "generateNotes",
    "focusSelection",
    "focusStart",
    "focusEnd",
    "focusPages",
    "focusSections",
    "generateCards",
    "generateQuiz",
    "restoreItems",
    "export",
    "choosePdf",
    "enablePdf",
    "pdfFile",
    "pdfOCR",
    "pdfPages",
    "connect",
    "allowArticles",
    "read",
    "readSelection",
    "newText",
    "textFile",
    "openSaved",
    "savedSources",
    "sourceTitle",
    "model",
    "mode",
    "difficulty",
    "ocrMode",
    "cardCount",
    "quizCount",
    "clear",
    "import",
    "copy",
  ].forEach((id) => ($(id).disabled = value));
  $("generate").disabled =
    value || !session || $("transcript").value.trim().length < 150;
  $("creationType").disabled = value || $("mode").value !== "plus";
  $("cancel").hidden = !value;
  $("cancel").textContent = "Cancel task";
}
async function connect() {
  view = "summary";
  status("Connecting to the current page…");
  stop();
  const token = ++revision;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const address = pdfAddress(tab?.url);
  if (address) {
    await connectPDF(address, tab.id);
    return;
  }
  if (!tab?.url) {
    $("articleAccess").hidden = false;
    throw Error(
      "Edge has not shared this tab’s address. For automatic PDF detection, click Enable automatic PDF connection below. For websites, Enable article access.",
    );
  }
  if (/^file:/i.test(tab.url)) {
    status(
      "The local file is not recognized as a PDF. Use Choose PDF file below.",
    );
    return;
  }
  const identity = sourceIdentity(tab.url);
  if (!identity)
    throw Error(
      "Open an article, Wikipedia page or YouTube video. For PDFs and other material, use New pasted text.",
    );
  lastPDFFile = null;
  lastPdfAddress = null;
  const { id } = identity;
  const saved = await storage.get("video:" + id);
  if (token !== revision) return;
  session = saved["video:" + id] || {
    id,
    title: (tab.title || "Reading material").replace(/ - YouTube$/, ""),
    transcript: "",
    pack: null,
    answers: {},
    known: [],
  };
  Object.assign(session, identity);
  session.tabId = tab.id;
  card = 0;
  question = 0;
  flipped = false;
  $("articleAccess").hidden = true;
  showSource();
  $("source").open = false;
  $("transcript").value = session.transcript;
  $("json").value = "";
  sourceChanged();
  render();
  status(
    session.pack
      ? "Saved study pack restored. Pick up where you left off."
      : "Source connected. Reading the available text…",
  );
  // Caption capture is independent of AI generation, including in manual mode.
  // Reuse saved transcripts instead of fetching them again on every opening.
  if (session.transcript.trim().length < 150) await readSource();
  if (token !== revision) return;
  if (!session.pack)
    status(
      "Source ready. Choose your counts, then click Start creating or a section button.",
    );
}
async function readSource(selectionOnly = false) {
  stop();
  if (!session) {
    await connect();
    return;
  }
  const token = revision,
    target = session;
  if (target.kind === "text") {
    status("Paste or import your material below, then generate.");
    return;
  }
  if (!target.tabId)
    throw Error(
      "This is a saved session. Connect its source page to read it again.",
    );
  if (target.kind === "article") {
    status(
      selectionOnly ? "Reading your selected passage…" : "Reading the article…",
    );
    let result;
    try {
      [result] = await chrome.scripting.executeScript({
        target: { tabId: target.tabId },
        func: readPageText,
        args: [target.url, selectionOnly],
      });
    } catch {
      $("articleAccess").hidden = false;
      throw Error(
        "Edge blocked reading this page. Use Enable article access above. For PDFs, use Choose PDF file above.",
      );
    }
    if (token !== revision) return;
    const data = result?.result;
    if (!data?.text) {
      if (data?.pdf) {
        $("articleAccess").hidden = true;
        status(
          "This is a PDF viewer. Download the PDF if needed, then use Choose PDF file above.",
        );
        return;
      }
      throw Error(
        data?.error || "Could not read this page. Paste its text instead.",
      );
    }
    session.transcript = data.text;
    session.title = data.title;
    session.scope = data.scope;
    $("transcript").value = data.text;
    showSource();
    sourceChanged();
    await save();
    status(data.scope + " captured. Check the source text before generating.");
    return;
  }
  status("Looking for the video transcript…");
  let captionResult;
  try {
    [captionResult] = await chrome.scripting.executeScript({
      target: { tabId: target.tabId },
      world: "MAIN",
      func: readCaptions,
      args: [target.id],
    });
  } catch (e) {
    captionResult = { result: { error: e.message } };
  }
  if (token !== revision) return;
  if (captionResult?.result?.text) {
    session.transcript = captionResult.result.text;
    session.title = captionResult.result.title;
    $("transcript").value = session.transcript;
    showSource();
    sourceChanged();
    await save();
    status("Full caption track captured.");
    return;
  }
  status("Opening YouTube’s transcript panel… This can take up to 25 seconds.");
  await chrome.scripting.executeScript({
    target: { tabId: target.tabId },
    files: ["transcript.js"],
  });
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: target.tabId },
    func: async (id) => {
      try {
        return { value: await readTranscript(id) };
      } catch (e) {
        return { error: e.message };
      }
    },
    args: [target.id],
  });
  if (token !== revision) return;
  if (!result?.result?.value)
    throw Error(
      result?.result?.error ||
        "Could not read the transcript. Paste it manually.",
    );
  $("transcript").value = result.result.value.text;
  session.transcript = $("transcript").value;
  session.title = result.result.value.title;
  $("videoTitle").textContent = session.title;
  sourceChanged();
  await save();
  status(
    "Transcript captured. Check that it covers the full video before generating.",
  );
}
async function prepare() {
  if (!session) await connect();
  if (!session) throw Error("Connect a source first.");
  session.transcript = $("transcript").value.trim();
  if (session.transcript.length < 150)
    throw Error("Add source text of at least 150 characters first.");
  await save();
}
async function accept(raw, provenance, only = "all") {
  let pack = parsePack(raw, session.id);
  const sameSource = session.packText === session.transcript;
  for (const item of [...(pack.notes || []), ...pack.flashcards, ...pack.quiz])
    if (item.evidence) {
      item.evidence = evidenceFor(
        session.transcript,
        item.evidence.quote || item.evidence,
        item.evidence.section,
      );
    }
  pack = ensureCards(mergePack(session.pack, pack, only, sameSource));
  session.packText = session.transcript;
  session.sourceEdited = false;
  pack.source = {
    kind: session.kind || "youtube",
    url: session.url || "",
    scope: session.focusedLabel || session.scope || "Full supplied text",
  };
  session.pack = pack;
  if (only === "all" || only === "quiz" || !sameSource) session.answers = {};
  if (only === "all" || only === "cards" || !sameSource) session.known = [];
  if (!sameSource) session.reviews = {};
  session.provenance = provenance;
  session.generatedAt = new Date().toISOString();
  if (only !== "all") view = only === "notes" ? "summary" : only;
  card = 0;
  question = 0;
  flipped = false;
  await save();
  await refreshLibrary();
  $("source").open = false;
  $("importSection").open = false;
  $("createPanel").open = false;
  render();
  $("studyNav").scrollIntoView?.({ block: "start" });
  status("Study pack ready. Read the summary, then test your recall.");
}
function render() {
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("selected", b.dataset.view === view);
    b.setAttribute("aria-pressed", String(b.dataset.view === view));
  });
  const root = $("study"),
    p = session?.pack;
  $("packActions").hidden = !p;
  if (!p) {
    root.replaceChildren(node("div", "", "empty"));
    const e = root.firstChild;
    e.append(
      node("div", "✦", "empty-mark"),
      node("h2", "Less rereading. More remembering."),
      node("p", "Your notes, cards and quiz will appear here."),
    );
    return;
  }
  root.replaceChildren();
  if (view === "diagram") {
    renderDiagram(root, p.diagram);
    return;
  }
  if (view === "summary") {
    root.append(
      node("p", session.provenance || "Imported study pack", "progress"),
      node("p", p.overview, "overview"),
      node("h2", "THE IDEAS TO TAKE WITH YOU", "section-label"),
    );
    p.takeaways.forEach((text, i) => {
      const row = node("div", undefined, "takeaway");
      row.append(
        node("span", String(i + 1).padStart(2, "0"), "number"),
        node("span", text),
      );
      root.append(row);
    });
    if (p.notes?.length) {
      root.append(node("h2", "DETAILED STUDY NOTES", "section-label"));
      p.notes.forEach((n) => {
        const section = node("article", undefined, "note-section");
        section.append(node("h2", n.heading));
        if (n.sourceRange)
          section.append(
            node("p", "Source section · " + n.sourceRange, "hint"),
          );
        section.append(node("p", n.explanation, "note-explanation"));
        if (n.evidence?.quote) {
          const cite = node("details");
          cite.append(
            node(
              "summary",
              n.evidence.page
                ? `Source · page ${n.evidence.page}`
                : n.evidence.time
                  ? `Source · ${n.evidence.time}`
                  : `Source · section ${n.evidence.section}`,
            ),
            node("p", n.evidence.quote),
          );
          section.append(cite);
        }
        const points = node("ul");
        n.keyPoints.forEach((t) => points.append(node("li", t)));
        section.append(points);
        for (const [label, lines] of [
          ["Examples from the source", n.examples],
          ["Limits and unclear details", n.caveats],
        ]) {
          if (lines.length) {
            section.append(node("h3", label));
            lines.forEach((t) =>
              section.append(node("p", t, "note-explanation")),
            );
          }
        }
        root.append(section);
      });
      if (p.coverage)
        root.append(
          node(
            "p",
            p.coverage.sections +
              " source sections processed · " +
              p.coverage.sourceCharacters.toLocaleString() +
              " source characters. " +
              p.coverage.practice,
            "hint",
          ),
        );
    } else
      root.append(
        node(
          "p",
          "Choose Generate notes to add detailed notes for this source.",
          "hint",
        ),
      );
    root.append(
      node(
        "p",
        "AI-generated material can be wrong. Check uncertain claims against the source.",
        "hint",
      ),
    );
  } else if (view === "cards") {
    const cards = p.flashcards.filter((c) => !c.deleted);
    if (!cards.length) {
      root.append(node("p", "No cards yet. Choose Generate cards."));
      return;
    }
    card %= cards.length;
    const c = cards[card];
    root.append(
      node(
        "div",
        `CARD ${card + 1} OF ${cards.length} · ${session.reviews?.[c.id]?.reviews || 0} reviews of this card`,
        "progress",
      ),
    );
    const face = button(
      "",
      () => {
        flipped = !flipped;
        render();
      },
      "flashcard",
    );
    face.setAttribute(
      "aria-label",
      flipped ? "Show question" : "Reveal answer",
    );
    face.append(
      node("span", flipped ? "THE ANSWER" : "RECALL BEFORE REVEALING", "hint"),
      node("span", flipped ? c.back : c.front, "face"),
      node(
        "span",
        flipped ? "Click to see the question" : "Click to reveal answer",
        "hint",
      ),
    );
    root.append(face);
    if (flipped) {
      evidenceUI(root, c, p.source);
      ratingUI(root, c, async () => {
        card = (card + 1) % cards.length;
        flipped = false;
        render();
      });
    }
    itemTools(root, c, "cards");
    const controls = node("div", undefined, "between");
    controls.append(
      button("← Previous", () => {
        card = (card - 1 + cards.length) % cards.length;
        flipped = false;
        render();
      }),
      button("Next →", () => {
        card = (card + 1) % cards.length;
        flipped = false;
        render();
      }),
    );
    root.append(controls);
  } else {
    const quizzes = p.quiz
      .map((q, i) => ({ ...q, originalIndex: i }))
      .filter((q) => !q.deleted);
    if (!quizzes.length) {
      root.append(node("p", "No questions yet. Choose Generate quiz."));
      return;
    }
    if (question >= quizzes.length) {
      const score = quizzes.filter(
        (q) =>
          (session.answers[q.id] ?? session.answers[q.originalIndex]) ===
          q.answer,
      ).length;
      root.append(
        node("p", "YOUR RECALL CHECK", "section-label"),
        node("div", `${score} / ${quizzes.length}`, "result"),
        node(
          "p",
          "Revisit missed concepts, then try again. Scores are saved for this source.",
          "overview",
        ),
        button("Review answers", () => {
          question = 0;
          render();
        }),
        button("Retry quiz", async () => {
          session.answers = {};
          question = 0;
          await save();
          render();
        }),
      );
      return;
    }
    const q = quizzes[question],
      answer = session.answers[q.id] ?? session.answers[q.originalIndex],
      answered = Number.isInteger(answer);
    root.append(
      node("div", `QUESTION ${question + 1} OF ${quizzes.length}`, "progress"),
      node("h2", q.question, "question"),
    );
    q.options.forEach((opt, index) => {
      const b = button(
        `${String.fromCharCode(65 + index)}   ${opt}`,
        async () => {
          session.answers[q.id || q.originalIndex] = index;
          await save();
          render();
        },
        "choice",
      );
      b.disabled = answered;
      if (answered && index === q.answer) b.classList.add("correct");
      else if (answered && index === answer) b.classList.add("wrong");
      root.append(b);
    });
    itemTools(root, p.quiz[q.originalIndex], "quiz");
    if (answered) {
      evidenceUI(root, q, p.source);
      if (
        q.verification?.method === "independent-option-check-v1" &&
        Array.isArray(q.verification.verdicts) &&
        q.verification.verdicts.length === 4 &&
        q.verification.verdicts.every((v) =>
          ["supported", "contradicted", "not_stated"].includes(v),
        )
      ) {
        const checked = node("details");
        checked.append(node("summary", "How the options were checked"));
        q.verification.verdicts.forEach((v, i) =>
          checked.append(
            node("p", `${String.fromCharCode(65 + i)}: ${v.replace("_", " ")}`),
          ),
        );
        checked.append(
          node(
            "p",
            "Model-based source checking is fallible. Inspect the source passage for important claims.",
            "hint",
          ),
        );
        root.append(checked);
      }
      root.append(
        node(
          "div",
          `${answer === q.answer ? "Correct." : "Not quite."} ${q.explanation}`,
          "explanation",
        ),
        button(
          question === quizzes.length - 1 ? "See results →" : "Next question →",
          () => {
            question++;
            render();
          },
        ),
      );
    }
  }
}
function openHelper() {
  const port = chrome.runtime.connectNative("com.quizit.plus");
  const pending = new Map();
  let sequence = 0;
  port.onMessage.addListener(({ id, result, error }) => {
    const request = pending.get(id);
    if (!request) return;
    if (error) request.reject(Error(error));
    else request.resolve(result);
  });
  port.onDisconnect.addListener(() => {
    const detail = chrome.runtime.lastError?.message;
    for (const request of pending.values()) {
      request.reject(Error("Quizit helper disconnected. Run SETUP.cmd if it is missing." + (detail ? " " + detail : "")));
    }
  });
  return {
    close: () => port.disconnect(),
    request(action, body, signal) {
      signal?.throwIfAborted();
      const id = ++sequence;
      let abort;
      return new Promise((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal?.addEventListener("abort", abort, { once: true });
        pending.set(id, { resolve, reject });
        port.postMessage({ id, action, body });
      }).finally(() => {
        signal?.removeEventListener("abort", abort);
        pending.delete(id);
      });
    },
  };
}

let allowanceConfirmed = false;
async function withHelper(task) {
  const helper = openHelper();
  try {
    return await task(helper.request);
  } finally {
    helper.close();
  }
}

async function quizitRequest(request, path, body, signal) {
  if (path !== "chat") throw Error("Unsupported generation action.");
  if (!body.messages.length) return {};
  const messages = [
    ...body.messages,
    {
      role: "developer",
      content: "Return only one JSON object, without Markdown or extra commentary. In quiz explanations state the underlying reason without referring to option letters or numbers because Quizit shuffles choices. Follow this JSON schema: " +
        JSON.stringify(body.format),
    },
  ];
  return request("generate", { model: body.model, messages, allowanceConfirmed }, signal);
}

async function refreshModels(request, signal) {
  const { models } = await request("models", null, signal);
  if (!models.length) throw Error("This ChatGPT account returned no eligible models.");
  const picker = $("model");
  const saved = picker.value;
  picker.replaceChildren(...models.map(({slug, displayName}) => new Option(displayName, slug)));
  if (models.some(({slug}) => slug === saved)) picker.value = saved;
}

async function checkModel(request, signal) {
  const connection = await request("session", null, signal);
  if (connection.status !== "connected" || !connection.sharing)
    throw Error("Sign in with your personal ChatGPT Plus plan and allow plan usage.");
  if (!allowanceConfirmed)
    throw Error("Verify the Quizit limit in ChatGPT Usage and confirm it in Preferences.");
  await refreshModels(request, signal);
  $("engineStatus").textContent = "ChatGPT Plus ready";
  return $("model").value;
}
async function generate(only = "all") {
  if (controller) return;
  if (!session)
    throw Error("Connect a source or create a pasted-text session first.");
  const requested = counts();
  await navigator.locks.request(
    "quizit-generation",
    { ifAvailable: true },
    async (lock) => {
      if (!lock)
        throw Error(
          "Quizit! is generating in another sidebar. Wait for that job to finish.",
        );
      const ctrl = new AbortController();
      controller = ctrl;
      busy(true);
      const token = revision,
        target = session;
      let helper;
      try {
        await prepare();
        if (!allowanceConfirmed) throw Error("Verify the Quizit limit in ChatGPT Usage and confirm it in Preferences.");
        helper = openHelper();
        const model = await checkModel(helper.request, ctrl.signal);
        target.generationCache ||= {};
        const result = await (
          only === "diagram" ? buildDiagram : buildStudyPack
        )({
          id: target.id,
          title: target.title,
          transcript: target.transcript,
          model,
          ...requested,
          only,
          kind: $("diagramKind").value,
          signal: ctrl.signal,
          call: (...args) => quizitRequest(helper.request, ...args),
          cache: target.generationCache,
          checkpoint: async (cache) => {
            target.generationCache = cache;
            await storage.set({ ["video:" + target.id]: target });
          },
          onSection: (section, index, total) => {
            if (token !== revision) return;
            let preview = $("generationPreview");
            if (!preview) {
              preview = node("section", undefined, "note-section");
              preview.id = "generationPreview";
              $("study").before(preview);
            }
            preview.append(
              node("h3", `Completed notes · section ${index}/${total}`),
            );
            for (const note of section.notes) {
              preview.append(
                node("h4", note.heading),
                node("p", note.explanation),
              );
            }
          },
          progress: (message) => {
            if (token === revision)
              status(message + ". Keep this sidebar open.");
          },
        });
        if (token !== revision || ctrl.signal.aborted) return;
        await accept(JSON.stringify(result.pack), "ChatGPT Plus · " + model, only);
        status(
          (only === "diagram"
            ? `Diagram ready · ${result.pack.diagram.nodes.length} points · `
            : only === "notes"
              ? `Notes ready · ${result.pack.notes.length} topics · `
              : `Ready · ${result.pack.flashcards.length} cards · ${result.pack.quiz.length} questions · `) +
            result.stats.seconds +
            "s." +
            (result.stats.cacheHits
              ? " " + result.stats.cacheHits + " saved sections reused."
              : ""),
        );
      } catch (e) {
        const message = ctrl.signal.aborted
          ? "Generation cancelled or timed out. Finished sections are saved; your previous pack is unchanged."
          : e.message;
        if (token === revision)
          status(
            message,
            true,
          );
      } finally {
        helper?.close();
        $("generationPreview")?.remove();
        if (controller === ctrl) {
          controller = null;
          busy(false);
        }
      }
    },
  );
}
function modeChanged() {
  const local = $("mode").value === "plus";
  $("localSettings").hidden = !local;
  $("localActions").hidden = !local;
  $("manualActions").hidden = local;
  $("creationType").disabled = !local;
  if (!local) $("creationType").value = "all";
  creationChanged();
  return storage.set({
    settings: {
      mode: $("mode").value,
      model: $("model").value.trim(),
      autoGenerate: false,
      creationType: $("creationType").value,
      diagramKind: $("diagramKind").value,
      ocrMode: $("ocrMode").value,
      pdfPages: $("pdfPages").value.trim(),
      ...counts(),
    },
  });
}
function showSource() {
  $("videoTitle").textContent = session.title;
  $("sourceTitle").value = session.title;
  const pdf = focusKind() === "pdf";
  $("sourceType").textContent = pdf
    ? "PDF DOCUMENT"
    : session.kind === "youtube"
      ? "YOUTUBE VIDEO"
      : session.kind === "article"
        ? "ARTICLE"
        : "YOUR NOTES";
  let origin = "";
  try {
    origin = new URL(session.url).hostname;
  } catch {}
  const pageLabel = (session.scope || "")
    .match(/(?:Pages? [\d, -]+|All \d+ pages)/)?.[0]
    ?.trim();
  $("videoMeta").textContent = pdf
    ? pageLabel
      ? pageLabel + " · Local document"
      : "Local document"
    : session.kind === "text"
      ? "Your notes · saved on this device"
      : origin.replace(/^www\./, "") || "Saved on this device";
  $("createPanel").open = !session.pack;
  $("applyPdfPages").hidden = !(lastPDFFile || lastPdfAddress);
  $("read").textContent =
    session.kind === "youtube" ? "Read YouTube transcript" : "Read page text";
  $("read").hidden = session.kind === "text" || !!session.focusedLabel;
  $("readSelection").hidden = session.kind !== "article" || !!session.focusedLabel;
  updateFocusOptions();
}
async function refreshLibrary() {
  const all = await storage.get(null);
  for (const [key, s] of Object.entries(all))
    if (
      key.startsWith("video:") &&
      s.pack &&
      (s.packText === undefined ||
        [...s.pack.flashcards, ...s.pack.quiz].some((x) => !x.id))
    ) {
      ensureCards(s.pack);
      s.packText ??= s.transcript;
      await storage.set({ [key]: s });
    }
  const select = $("savedSources");
  select.replaceChildren();
  const placeholder = node("option", "Choose saved material");
  placeholder.value = "";
  select.append(placeholder);
  Object.entries(all)
    .filter(
      ([key, v]) =>
        key.startsWith("video:") && v?.id && (v.pack || v.transcript),
    )
    .sort((a, b) =>
      (b[1].updatedAt || b[1].generatedAt || "").localeCompare(
        a[1].updatedAt || a[1].generatedAt || "",
      ),
    )
    .forEach(([key, v]) => {
      const option = node("option", (v.pack ? "✓ " : "") + v.title);
      option.value = key;
      select.append(option);
    });
}
async function newText(
  text = "",
  title = "Untitled reading",
  sourceId = null,
  keepPDF = false,
) {
  if (!keepPDF) {
    lastPDFFile = null;
    lastPdfAddress = null;
  }
  stop();
  ++revision;
  session = {
    id: sourceId || "text:" + crypto.randomUUID(),
    kind: "text",
    title,
    transcript: text,
    pack: null,
    answers: {},
    known: [],
    scope: "Supplied text",
  };
  view = "summary";
  card = question = 0;
  flipped = false;
  showSource();
  $("transcript").value = text;
  $("source").open = !text;
  $("libraryPanel").hidden = true;
  sourceChanged();
  render();
  await save();
  await refreshLibrary();
  status(
    "Add a title and paste text, or import a PDF, DOCX, TXT or Markdown file. Then generate your study pack.",
  );
}
function evidenceUI(root, item, source) {
  const details = node("details", undefined, "box");
  details.append(node("summary", "Source passage"));
  if (item.evidence?.quote) {
    details.append(node("blockquote", item.evidence.quote));
    details.append(
      node(
        "p",
        "Original source context selected by AI. Check whether it supports the answer.",
        "hint",
      ),
    );
    details.append(
      node(
        "p",
        [
          item.evidence.page ? "Page " + item.evidence.page : "",
          item.evidence.time ? "Time " + item.evidence.time : "",
          item.evidence.section ? "Section " + item.evidence.section : "",
        ]
          .filter(Boolean)
          .join(" · "),
        "hint",
      ),
    );
    if (item.edited)
      details.append(
        node(
          "p",
          "Edited answer: check that this passage still supports your correction.",
          "hint",
        ),
      );
  } else
    details.append(
      node(
        "p",
        "This older or imported item has no checked source quotation. Regenerate this section to add citations.",
        "hint",
      ),
    );
  const url = sourceLink(source, item.evidence);
  if (url) {
    const a = node(
      "a",
      item.evidence?.time
        ? "Open video at " + item.evidence.time
        : "Open original source",
    );
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    details.append(a);
  }
  root.append(details);
}
const ratingLocks = new Set();
function ratingUI(root, c, after) {
  const row = node("div", undefined, "review-row"),
    target = session,
    token = revision,
    lockKey = target.id + ":" + c.id;
  let recorded = false;
  for (const [key, label] of [
    ["again", "Again · 10m"],
    ["hard", "Hard"],
    ["good", "Good"],
    ["easy", "Easy"],
  ])
    row.append(
      button(label, async () => {
        if (
          recorded ||
          ratingLocks.has(lockKey) ||
          target !== session ||
          token !== revision
        )
          return;
        recorded = true;
        ratingLocks.add(lockKey);
        row.querySelectorAll("button").forEach((b) => (b.disabled = true));
        try {
          target.reviews ||= {};
          const previous = target.reviews[c.id];
          target.reviews[c.id] = schedule(previous, key);
          try {
            await storage.set({
              ["video:" + target.id]: JSON.parse(JSON.stringify(target)),
            });
          } catch (e) {
            if (previous) target.reviews[c.id] = previous;
            else delete target.reviews[c.id];
            throw e;
          }
          if (target === session && token === revision) {
            await refreshLibrary();
            await after();
          }
        } catch (e) {
          recorded = false;
          row.querySelectorAll("button").forEach((b) => (b.disabled = false));
          throw e;
        } finally {
          ratingLocks.delete(lockKey);
        }
      }),
    );
  root.append(
    row,
    node(
      "p",
      "Again repeats in 10 minutes. First Good: 1 day; Easy: 4 days. Later successful reviews increase the interval.",
      "hint",
    ),
  );
}

function itemTools(root, item, type) {
  const row = node("div", undefined, "review-row");
  row.append(
    button("Edit", () => editItem(item, type)),
    button(item.flagged ? "Unflag" : "Flag", async () => {
      item.flagged = !item.flagged;
      await save();
      await refreshLibrary();
      render();
    }),
    button("Delete", async () => {
      item.deleted = true;
      session.answers = {};
      await save();
      await refreshLibrary();
      render();
      status(
        "Item hidden. Restore deleted items in Your study library to undo.",
      );
    }),
  );
  root.append(row);
  if (item.flagged)
    root.append(
      node(
        "p",
        "Flagged for checking · excluded from the daily card queue.",
        "hint",
      ),
    );
}
function editItem(item, type) {
  const root = $("study");
  root.replaceChildren(
    node("h2", type === "cards" ? "Edit flashcard" : "Edit question"),
  );
  const fields = {};
  const field = (key, label, value) => {
    const l = node("label", label),
      input = node("textarea");
    input.value = value;
    input.rows = 3;
    l.append(input);
    root.append(l);
    fields[key] = input;
  };
  if (type === "cards") {
    field("front", "Question", item.front);
    field("back", "Answer", item.back);
  } else {
    field("question", "Question", item.question);
    item.options.forEach((x, i) => field("option" + i, "Option " + (i + 1), x));
    field("answer", "Correct option (1–4)", String(item.answer + 1));
    field("explanation", "Explanation", item.explanation);
  }
  root.append(
    button("Save changes", async () => {
      const patch =
        type === "cards"
          ? { front: fields.front.value.trim(), back: fields.back.value.trim() }
          : {
              question: fields.question.value.trim(),
              options: [0, 1, 2, 3].map((i) =>
                fields["option" + i].value.trim(),
              ),
              answer: Number(fields.answer.value) - 1,
              explanation: fields.explanation.value.trim(),
            };
      if (!(type === "cards" ? cardOK(patch) : quizOK(patch)))
        throw Error(
          "Fill every field. Quiz options must differ; correct option must be 1–4.",
        );
      Object.assign(item, patch, { edited: true });
      delete item.verification; // The previous model checks do not cover an edited item.
      if (session.reviews) delete session.reviews[item.id];
      session.answers = {};
      await save();
      await refreshLibrary();
      render();
      status(
        type === "cards"
          ? "Changes saved. Review progress for this card has been reset."
          : "Question updated. Quiz answers reset so you can retry.",
      );
    }),
    button("Cancel editing", render),
  );
}
$("restoreItems").onclick = run(async () => {
  if (!session?.pack) throw Error("Open saved material first.");
  for (const x of [...session.pack.flashcards, ...session.pack.quiz])
    x.deleted = false;
  await save();
  await refreshLibrary();
  render();
  status("Deleted items restored for this source.");
});

$("newText").onclick = run(() => newText());
$("readSelection").onclick = run(() => readSource(true));
let editTimer;
function saveSourceEdits() {
  clearTimeout(editTimer);
  const target = session,
    token = revision;
  if (!target) return;
  target.title = $("sourceTitle").value.trim() || "Untitled reading";
  if (target.transcript !== $("transcript").value) target.sourceEdited = true;
  target.transcript = $("transcript").value;
  $("videoTitle").textContent = target.title;
  editTimer = setTimeout(() => {
    if (token === revision)
      save()
        .then(refreshLibrary)
        .catch((e) => status(e.message, true));
  }, 250);
}
$("sourceTitle").addEventListener("input", saveSourceEdits);
$("sourceTitle").onchange = run(async () => {
  if (session) {
    session.title = $("sourceTitle").value.trim() || "Untitled reading";
    showSource();
    await save();
    await refreshLibrary();
  }
});
async function importFile(file, ocrMode) {
  if (!file) return;
  lastPDFFile = /\.pdf$/i.test(file.name) ? file : null;
  lastPdfAddress = null;
  $("applyPdfPages").hidden = !lastPDFFile;
  const ctrl = new AbortController();
  controller = ctrl;
  busy(true);
  status("Reading document locally…");
  try {
    const result = await extractDocument(
      file,
      status,
      ctrl.signal,
      ocrMode,
      $("pdfPages").value,
    );
    controller = null;
    await newText(
      result.text,
      result.title + (result.selection ? " · " + result.selection.label : ""),
      null,
      true,
    );
    session.pdfRange = $("pdfPages").value;
    session.scope =
      "Imported " +
      result.filename +
      (result.selection ? " · " + result.selection.label : "");
    await save();
    showSource();
    $("materialOptions").open = false;
    $("articleAccess").hidden = true;
    status(
      "Document imported. " +
        (result.warnings.join(" ") ||
          "Check the extracted text, set your counts, then click Start creating."),
    );
  } catch (e) {
    if (ctrl.signal.aborted)
      status("Document import cancelled. Previous source kept.");
    else {
      if (/page range|selected text|OCR/i.test(e.message)) {
        $("materialOptions").open = true;
        $("pdfPages").focus?.();
      }
      throw e;
    }
  } finally {
    if (controller === ctrl) controller = null;
    busy(false);
    $("textFile").value = "";
    $("pdfFile").value = "";
  }
}
$("textFile").onchange = run(() =>
  importFile($("textFile").files[0], ocrChoice()),
);
async function connectPDF(address, tabId) {
  const token = revision;
  lastPDFFile = null;
  lastPdfAddress = address;
  $("applyPdfPages").hidden = false;
  $("articleAccess").hidden = true;
  $("pdfAddress").textContent = "PDF address: " + address;
  if (
    address.startsWith("file:") &&
    !(await chrome.extension.isAllowedFileSchemeAccess())
  ) {
    showPDFSetup();
    status(
      "PDF address detected. In edge://extensions → Quizit! → Details, enable Allow access to file URLs. Then click Connect current page again.",
    );
    return;
  }
  const range = pageRangeKey($("pdfPages").value);
  const key =
    "pdf:" +
    address +
    (range === "all" ? "" : "|pages:" + range) +
    (ocrChoice() === "none" ? "" : "|ocr:" + ocrChoice());
  const saved = await storage.get("video:" + key);
  if (token !== revision) return;
  if (saved["video:" + key]?.transcript) {
    session = saved["video:" + key];
    session.tabId = tabId;
    card = question = 0;
    flipped = false;
    showSource();
    $("transcript").value = session.transcript;
    sourceChanged();
    render();
    status("Saved PDF restored. No AI generation started.");
    return;
  }
  const ctrl = new AbortController();
  controller = ctrl;
  busy(true);
  try {
    status("Reading PDF directly from its address…");
    let file;
    try {
      file = await fetchPDFFile(address, ctrl.signal);
    } catch (e) {
      throw Error(
        e.message + " If Edge blocks file access, use Choose PDF file.",
      );
    }
    const result = await extractDocument(
      file,
      status,
      ctrl.signal,
      ocrChoice(),
      $("pdfPages").value,
    );
    ctrl.signal.throwIfAborted();
    if (token !== revision) return;
    controller = null;
    await newText(
      result.text,
      result.title + (result.selection ? " · " + result.selection.label : ""),
      key,
      true,
    );
    session.pdfRange = $("pdfPages").value;
    session.url = address;
    session.tabId = tabId;
    session.scope =
      "PDF · " +
      result.filename +
      (result.selection ? " · " + result.selection.label : "");
    await save();
    await refreshLibrary();
    showSource();
    status(
      "PDF connected. " +
        (result.warnings.join(" ") ||
          "Set your counts and click Start creating."),
    );
  } catch (e) {
    if (/page range|selected text|OCR/i.test(e.message))
      $("materialOptions").open = true;
    status(ctrl.signal.aborted ? "PDF connection cancelled." : e.message, true);
  } finally {
    if (controller === ctrl) controller = null;
    busy(false);
  }
}
$("enablePdf").onclick = run(async () => {
  const granted = await chrome.permissions.request({ permissions: ["tabs"] });
  if (!granted) {
    status(
      "Tab-address access was not granted. Use Choose PDF file instead.",
      true,
    );
    return;
  }
  await connect();
});

$("choosePdf").onclick = () => {
  $("pdfFile").click();
};
$("pdfFile").onchange = run(() =>
  importFile($("pdfFile").files[0], ocrChoice()),
);

$("openSaved").onclick = run(async () => {
  const key = $("savedSources").value;
  if (!key) return;
  const data = await storage.get(key);
  if (!data[key]) throw Error("Saved source no longer exists.");
  stop();
  ++revision;
  session = data[key];
  lastPDFFile = null;
  lastPdfAddress = pdfAddress(session.url);
  if (session.pdfRange !== undefined) $("pdfPages").value = session.pdfRange;
  session.kind ||= "youtube";
  session.tabId = null;
  view = "summary";
  card = question = 0;
  flipped = false;
  showSource();
  $("transcript").value = session.transcript;
  sourceChanged();
  render();
  $("libraryPanel").hidden = true;
  status("Saved material restored. No AI generation needed.");
});
$("settingsButton").onclick = () => {
  $("settings").hidden = !$("settings").hidden;
};
// Request synchronously from this click, before any await: browsers require a user gesture.
$("allowArticles").onclick = run(async () => {
  const granted = await chrome.permissions.request({
    origins: ["https://*/*", "http://*/*"],
  });
  if (!granted) {
    status(
      "Article access was not granted. You can try again or use New pasted text.",
      true,
    );
    return;
  }
  $("articleAccess").hidden = true;
  await connect();
});
$("connect").onclick = run(async () => {
  $("connect").disabled = true;
  try {
    await connect();
  } finally {
    $("connect").disabled = false;
  }
});
$("read").onclick = run(readSource);
$("copy").onclick = run(async () => {
  await prepare();
  const prompt = promptFor(session.id, session.title, session.transcript, counts());
  await navigator.clipboard.writeText(prompt);
  $("importSection").open = true;
  status(
    "Prompt copied. Paste it into this chat, then import the JSON response below.",
  );
});
$("import").onclick = run(async () => {
  await prepare();
  await accept($("json").value, "Imported from your AI chat");
});
function focusKind() {
  if (session?.id.startsWith("pdf:") || pdfAddress(session?.url) ||
      /\.pdf(?:\s|$)/i.test(session?.scope || "")) return "pdf";
  return session?.kind === "youtube" ? "video" : "article";
}

function updateFocusOptions() {
  const focused = $("creationType").value === "focusedNotes";
  $("focusOptions").hidden = !focused;
  $("generateLabel").textContent = focused ? "Create notes from range" : "Start creating";
  if (!focused) return;
  const kind = focusKind();
  $("focusOutline").hidden = kind !== "article";
  if (kind === "article" && $("focusOutline").open) renderFocusOutline();
  $("focusVideo").hidden = kind !== "video";
  $("focusPagesRow").hidden = kind !== "pdf";
  $("focusArticle").hidden = kind !== "article";
  $("focusSelection").hidden = session?.kind !== "article" || !session.tabId || !!session.focusedLabel;
  if (kind === "video") {
    $("focusHint").textContent = "Use transcript times, such as 08:30–15:00. Captions starting in this range are included.";
  } else if (kind === "pdf") {
    $("focusHint").textContent = "Use PDF page positions. Reopen the PDF if the pages you need aren’t loaded.";
  } else {
    const total = sourceSections($("transcript").value).length;
    $("focusHint").textContent = session?.kind === "article" && !session.focusedLabel
      ? `Sections: ${total}. Or highlight text on the page and use the button above.`
      : `Choose from ${total} source sections.`;
  }
}

function renderFocusOutline() {
  const outline = $("focusOutlineList");
  const parts = sourceSections($("transcript").value);
  outline.replaceChildren(...parts.map(part => node("li", part.replace(/\s+/g, " ").slice(0, 115))));
}

$("focusOutline").ontoggle = () => {
  if ($("focusOutline").open) renderFocusOutline();
};

async function createFocusedNotes(highlighted = false) {
  if (controller || !session) return;
  if (!allowanceConfirmed) throw Error("Verify the Quizit app limit in ChatGPT Usage and confirm it in Preferences.");
  const original = session;
  const kind = focusKind();
  const text = $("transcript").value.trim();
  const token = revision;
  const ctrl = new AbortController();
  controller = ctrl;
  busy(true);
  let range;
  try {
    if (kind === "video") {
      const start = $("focusStart").value.trim(), end = $("focusEnd").value.trim();
      range = { text: videoExcerpt(text, start, end), label: start + "–" + end };
    } else if (kind === "pdf") {
      const pages = $("focusPages").value.trim();
      range = pdfExcerpt(text, pages);
      if (!range) {
        const address = lastPdfAddress || pdfAddress(original.url);
        const file = lastPDFFile || (address && await fetchPDFFile(address, ctrl.signal));
        if (!file) throw Error("Reopen the original PDF to read these pages.");
        const result = await extractDocument(file, status, ctrl.signal, ocrChoice(), pages);
        range = { text: result.text, label: result.selection.label };
      }
    } else if (highlighted) {
      if (original.kind !== "article" || !original.tabId || original.focusedLabel)
        throw Error("Connect the article and highlight a passage first.");
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: original.tabId }, func: readPageText, args: [original.url, true],
      });
      if (!result?.result?.text) throw Error(result?.result?.error || "Highlight a passage in the article first.");
      range = { text: result.result.text, label: "Highlighted passage" };
    } else {
      range = sectionExcerpt(text, $("focusSections").value);
    }
    if (range.text.trim().length < 150)
      throw Error("This selection has less than 150 characters. Choose a longer passage.");
    const key = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([original.id, range.label, range.text])));
    const id = "focus:" + Array.from(new Uint8Array(key), byte => byte.toString(16).padStart(2, "0")).join("");
    const saved = await storage.get("video:" + id);
    ctrl.signal.throwIfAborted();
    if (token !== revision) return;
    ++revision;
    session = saved["video:" + id] || {
      id, title: original.title + " · " + range.label, kind: original.kind,
      url: original.url, scope: original.scope, focusedLabel: range.label,
      transcript: range.text, pack: null, answers: {}, known: [],
    };
    view = "summary";
    card = question = 0;
    flipped = false;
    $("transcript").value = session.transcript;
    $("source").open = false;
    $("creationType").value = "notes";
    await modeChanged();
    showSource();
    sourceChanged();
    render();
    await save();
  } finally {
    if (controller === ctrl) {
      controller = null;
      busy(false);
    }
  }
  await generate("notes");
}

$("focusSelection").onclick = run(() => createFocusedNotes(true));
$("generate").onclick = run(() => $("creationType").value === "focusedNotes"
  ? createFocusedNotes() : generate($("creationType").value));
$("generateNotes").onclick = run(() => generate("notes"));
$("generateCards").onclick = run(() => generate("cards"));
$("generateQuiz").onclick = run(() => generate("quiz"));
$("cancel").onclick = () => {
  stop();
  status("Generation cancelled.");
};
$("test").onclick = run(() => withHelper(async (request) => {
  const model = await checkModel(request, AbortSignal.timeout(20_000));
  status("ChatGPT Plus is ready · " + model);
}));
$("signInPlus").onclick = run(() => withHelper(async (request) => {
  allowanceConfirmed = false;
  await storage.set({ quizitAllowanceConfirmed: false });
  status("Complete authorization in the browser using your personal Plus account.");
  const result = await request("signin", null, AbortSignal.timeout(600_000));
  if (!result.sharing) throw Error("ChatGPT plan usage was not granted.");
  await refreshModels(request, AbortSignal.timeout(20_000));
  checkAIReadiness();
  status("Connected. Review your Quizit app limit in ChatGPT Usage before generating.");
}));
$("confirmAllowance").onclick = run(async () => {
  allowanceConfirmed = true;
  await storage.set({ quizitAllowanceConfirmed: true });
  checkAIReadiness();
});
$("disconnectPlus").onclick = run(() => withHelper(async (request) => {
  allowanceConfirmed = false;
  await storage.set({ quizitAllowanceConfirmed: false });
  await request("disconnect", null, AbortSignal.timeout(30_000));
  checkAIReadiness();
}));
$("mode").onchange = run(async () => {
  stop();
  await modeChanged();
  checkAIReadiness();
});
$("model").onchange = run(async () => {
  await modeChanged();
  checkAIReadiness();
});

$("pdfPages").onchange = run(modeChanged);
$("ocrMode").onchange = run(modeChanged);
$("creationType").onchange = run(modeChanged);
$("diagramKind").onchange = run(modeChanged);
$("difficulty").onchange =
  $("cardCount").onchange =
  $("quizCount").onchange =
    run(modeChanged);
for (const id of ["cardCount", "quizCount"])
  $(id).addEventListener("input", () => {
    try {
      counts();
    } catch {
      return;
    }
    modeChanged().catch((e) => status(e.message, true));
  });
$("transcript").addEventListener("input", () => {
  saveSourceEdits();
  sourceChanged();
  if (controller) {
    stop();
    status("Generation cancelled because the transcript changed.");
  }
});
$("transcript").addEventListener(
  "change",
  run(async () => {
    if (session) {
      session.transcript = $("transcript").value;
      await save();
    }
  }),
);
document.querySelectorAll("[data-view]").forEach(
  (b) =>
    (b.onclick = () => {
      view = b.dataset.view;
      render();
    }),
);
$("export").onclick = run(() => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(session.pack, null, 2)], {
      type: "application/json",
    }),
  );
  const a = node("a");
  a.href = url;
  a.download = `quizit-${session.title.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 70)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("clear").onclick = run(async () => {
  if (!confirm("Delete this source’s saved text, study pack and progress?"))
    return;
  stop();
  ++revision;
  await storage.remove("video:" + session.id);
  session.pack = null;
  session.packText = null;
  session.reviews = {};
  session.generationCache = {};
  session.transcript = "";
  session.answers = {};
  session.known = [];
  $("transcript").value = "";
  sourceChanged();
  render();
  await refreshLibrary();
  status("This saved session was deleted.");
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (
    session?.tabId === tabId &&
    change.url &&
    sourceIdentity(change.url)?.id !== session.id
  ) {
    stop();
    ++revision;
    status(
      "The tab changed pages. This pack still belongs to the previous source; click Connect current page to switch.",
    );
  }
});
chrome.tabs.onActivated.addListener(() => {
  status(
    "Tab changed. Click Connect current page if you want to switch your study session.",
  );
});

function ocrChoice() {
  return ["none", "missing", "all"].includes($("ocrMode").value)
    ? $("ocrMode").value
    : "missing";
}
function creationChanged() {
  const kind = $("creationType").value;
  updateFocusOptions();
  $("diagramOptions").hidden = kind !== "diagram";
  $("quizCountLabel").hidden = !["all", "quiz"].includes(kind);
  $("cardCountLabel").hidden = !["all", "cards"].includes(kind);
}
function showPDFSetup() {
  $("settings").hidden = false;
  $("settings").querySelector("details").open = true;
}
function checkAIReadiness() {
  $("engineStatus").textContent = $("mode").value !== "plus"
    ? "Manual AI mode"
    : allowanceConfirmed ? "ChatGPT Plus · on demand" : "Verify ChatGPT app limit";
}
$("libraryButton").onclick = () => {
  $("libraryPanel").hidden = !$("libraryPanel").hidden;
};
$("closeLibrary").onclick = () => {
  $("libraryPanel").hidden = true;
};
$("addFile").onclick = () => {
  $("textFile").click();
};
$("pdfHelp").onclick = showPDFSetup;
$("engineStatus").onclick = () => {
  $("settings").hidden = false;
};
$("applyPdfPages").onclick = run(async () => {
  if (lastPDFFile) await importFile(lastPDFFile, ocrChoice());
  else {
    const address = lastPdfAddress || pdfAddress(session?.url);
    if (address) {
      stop();
      ++revision;
      await connectPDF(address, session?.tabId || null);
    }
  }
});

document.documentElement.dataset.panelReady = "true";
$("connect").disabled = false;
await run(async () => {
  const { settings } = await storage.get("settings");
  if (settings) {
    $("creationType").value = [
      "all",
      "notes",
      "focusedNotes",
      "cards",
      "quiz",
      "diagram",
    ].includes(settings.creationType)
      ? settings.creationType
      : "all";
    $("ocrMode").value = ["none", "missing", "all"].includes(settings.ocrMode)
      ? settings.ocrMode
      : "missing";
    $("pdfPages").value = settings.pdfPages || "";
    $("mode").value = settings.mode === "manual" ? "manual" : "plus";
    if (settings.model && settings.mode === "plus") {
      $("model").add(new Option(settings.model, settings.model));
      $("model").value = settings.model;
    }
    $("difficulty").value = ["beginner", "standard", "advanced"].includes(
      settings.difficulty,
    )
      ? settings.difficulty
      : "standard";
    $("cardCount").value = settings.cards || 5;
    $("quizCount").value = settings.quiz || 5;
  } else {
    $("mode").value = "plus";
  }
  $("diagramKind").value =
    settings.diagramKind === "flowchart" ? "flowchart" : "mindmap";
  const { quizitAllowanceConfirmed } = await storage.get("quizitAllowanceConfirmed");
  allowanceConfirmed = quizitAllowanceConfirmed === true;
  await modeChanged();
  await refreshLibrary();
  try {
    await connect();
  } catch (e) {
    status(e.message, true);
  }
})();
checkAIReadiness();
