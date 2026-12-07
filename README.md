# Quizit! 1.3.0

Quizit is a study sidebar for Microsoft Edge on Windows. It turns YouTube captions, articles, PDFs, and pasted text into notes, flashcards, quizzes, and diagrams. **Notes from a selected part** accepts video timestamps, PDF page ranges, or an article excerpt and saves the result separately.

## Install and connect your own ChatGPT account

1. Download this repository as a ZIP and extract it to a folder you will keep. Install [Node.js](https://nodejs.org/) 22 or newer if needed.
2. In Edge, open `edge://extensions`, enable **Developer mode**, select **Load unpacked**, and choose the extracted `extension` folder.
3. Copy Quizit's extension ID from the Extensions page. Run `SETUP.cmd` from the extracted repository and paste that ID. Setup compiles the Windows helper and registers it for that extension in your Windows account.
4. Open Quizit, go to **Preferences**, and choose **Continue with ChatGPT**. Sign in on OpenAI's site with your own eligible account, select your personal workspace, and allow ChatGPT plan usage.
5. In [ChatGPT Settings → Usage](https://chatgpt.com/settings/usage), verify your choices for connected-app credits. To keep Quizit within the included allowance, leave connected-app credit use off and set Quizit's app limit below 100% if the cap is available. Confirm the limit in Quizit when it is set and choose **Check connection**.
6. Open a source, choose the material you want, and click **Start creating**. Edge launches the helper on demand.

Each user authorizes their own account. Quizit uses [OpenAI's Sign in with ChatGPT integration](https://developers.openai.com/siwc/token-sharing-open-source) with the signed-in account's plan and limits. An API key is unnecessary. The model catalog and entitlement depend on the account and workspace. Longer jobs process sections in order and save completed sections for retry.

## Data and licensing

Edge stores study material locally in its extension storage. Quizit sends selected source text and generation prompts to OpenAI when you request generation. The Windows helper stores authorization locally using Windows user-scoped credential protection. This repository contains the application and test fixtures.

Quizit source is MIT licensed. The bundled OpenAI Sign in with ChatGPT development kit is distributed under its [noncommercial license](companion/vendor/DEVKIT-LICENSE). Other bundled notices are in [the extension notices](THIRD_PARTY_NOTICES.md) and [the helper notices](companion/vendor/THIRD_PARTY_NOTICES.md).

## Test

With Node.js 22+ and the pnpm version specified in `package.json`, run `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm test`. Automated tests use mock model responses and require no ChatGPT account.
