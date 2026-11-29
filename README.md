# Codex Renderer Obsidian Plugin

A thin Obsidian renderer UI for the official local [Codex CLI](https://github.com/google-deepmind/codex).

## Design Philosophy

- **Official local CLI integration**: Codex requests use the official local CLI for session state, execution sandboxing, and ChatGPT subscription authentication.
- **Zero API keys**: The plugin requires no direct OpenAI/Anthropic API keys and does not provide setting options for adding keys.
- **Conversation history**: Codex CLI rollout files live under `~/.codex/sessions/`. DeepSeek Harness sessions live under `~/.dsh/sessions/`. The local `history.json` cache is for Obsidian UI convenience. A chat is bound to the provider it started on; pick a DeepSeek model before the first message (or switch from ChatGPT, which hands the recent context over).
- **Codex App History vs CLI**: Codex app sidebar/history may not show non-interactive `codex exec` runs.
- **Vault traces**: The standard vault importer reads Codex and DeepSeek Harness session files.

## Settings & CLI Argument Binding

- **Model selection**: The composer's model menu has a **ChatGPT** group and a **DeepSeek** group. A ChatGPT choice passes `-m <model>` to `codex exec`; "Default" passes no model parameter (letting local Codex configuration choose). A DeepSeek choice routes that chat to DeepSeek Harness instead of Codex.
- **Dynamic model catalog**: ChatGPT models, display names, ordering, defaults, and supported reasoning levels are refreshed from the installed CLI via `codex debug models`. DeepSeek models are read from the signed-in DeepSeek account's `/models` listing, the same source the Harness picker uses, and refresh automatically when the menu is opened (at most every five minutes) or from settings. Both bundled lists are only explicitly labelled offline fallbacks.
- **Reasoning effort override**: The control follows the selected provider. ChatGPT chats keep the ChatGPT Codex labels — `Light`, `Medium`, `High`, `Extra High`, and `Ultra` when the model supports them — and pass `-c model_reasoning_effort="<value>"`. DeepSeek chats use DeepSeek's own levels, `Off`, `Low`, `High`, and `Max` (default `High`), and apply them to the ACP session; this mirrors the DeepSeek Harness client rather than Codex's names.
- **Web search**: Toggleable in settings. If enabled, passes `--search` to the execution command.
- **Sandbox mode**: Defaults to `workspace-write` (passes `--sandbox workspace-write` to `codex exec`).
- **Approval policy**: `codex exec` does not accept the top-level `--ask-for-approval` flag, so the renderer does not pass approval-policy arguments. It also never uses dangerous overrides like `--dangerously-bypass-approvals-and-sandbox`.
- **Renderer environment parity**: When Obsidian is launched from the macOS GUI, its environment may omit the merged ChatGPT app, legacy Codex.app, Codex primary runtime, and Homebrew paths. The renderer searches and prepends both `/Applications/ChatGPT.app/Contents/Resources` and the legacy Codex.app location before spawning the CLI, while retaining the other common tool paths. Desktop-only app tools such as Browser, Chrome, Computer Use, and image generation remain desktop capabilities, not renderer-provided CLI tools.

## Direct DeepSeek models

Pick a **DeepSeek** model in the composer's model menu to run that chat on DeepSeek Harness from the first message. The menu lists the models your signed-in account currently offers (for example `DeepSeek-V4.1-Flash` and `DeepSeek-V4-Pro`); the list is refreshed from the account listing, so newly rolled-out models appear without a plugin update. Switching to DeepSeek inside an existing ChatGPT chat carries up to 24,000 characters of recent completed turns into the new DeepSeek session.

DeepSeek turns run over the Harness ACP profile, which lets the renderer apply the selected model and reasoning effort to the session before every turn, including on follow-ups. That means the model and effort can be changed mid-conversation. Text and PNG, JPEG, WebP or GIF images both go through ACP; text-only models are marked **· text only** in the menu (for example `DeepSeek-V4-Pro`) and the composer refuses an image before sending instead of failing mid-turn.

Because ACP carries images inline as base64 and the Harness validator overflows on multi-megabyte payloads, images larger than about 1.4 MB are re-encoded to a JPEG with a 1568 px long edge before a DeepSeek turn. The original attachment stays unchanged in the chat; Codex turns still receive the original file. The Harness still needs the network and your signed-in DeepSeek account.

**History** shows a DeepSeek conversation with its model name and the same action row as a ChatGPT chat: **Copy Resume** copies a `dsh --profile headless --session-id …` command, and **Copy Session ID** copies the id for use with a running Harness.

The catalog refresh reads the account token from the Harness credential document (`$DSH_HOME/.credentials.yaml`, normally `~/.dsh/.credentials.yaml`) and sends it only to `https://api.deepseek.com/models`, exactly like the Harness does. If the file, token or network is unavailable, the composer falls back to the bundled `deepseek-flash` and `deepseek-v4-pro` entries and the settings page labels the catalog as a fallback.

## DeepSeek Harness fallback

Enable **DeepSeek Harness fallback** in the plugin settings on a Mac with DeepSeek Harness installed in Applications and signed in. A new chat starts with Codex. After a detected connection failure or usage limit (including ChatGPT subscription caps), the plugin tries DeepSeek once if Codex has produced no reply or tool activity. DeepSeek receives the current request, including its text attachments and images, and up to 24,000 characters of recent completed chat. The fallback uses the last DeepSeek model and effort chosen in the composer, or `deepseek-flash` at `High` if none was chosen.

Follow-ups use the DeepSeek session so it can retain context. Restart with **New Chat** to use Codex again, or open the original Codex chat in **History**. DeepSeek replies are labelled in the chat with their model. **Rewind & edit** is available in Codex chats; a DeepSeek chat keeps its conversation history in `~/.dsh/sessions/`.

## Rewind and edit

Click **Rewind & edit** below any of your messages after Codex finishes replying. The chat returns to just before that message, and its text, images, file context, selections, and quotations return to the composer. Edit it and send again.

The renderer uses the official Codex app-server to match saved prompts to turn IDs and fork only the preceding history. The original conversation stays in **History**, and the new conversation is labelled **Rewind branch**. Rewinding the first message starts a fresh session on the next send. Existing drafts must be sent or cleared before rewinding.

This rewinds conversation context only; it keeps any file changes and other actions already performed. It never rewrites official Codex session files. If the installed CLI cannot fork at the requested boundary, or saved history differs from the displayed chat, rewind fails without changing the current chat or draft. Recent CLI versions with paginated history are supported; older versions must support `thread/fork` with `lastTurnId`.

## Development

```bash
npm install
npm run build
npm test
```

On macOS, `npm run build` also builds the AppKit Continuity Camera helper used by the composer’s **Import from iPhone…** context-menu action. The helper opens a small native window; right-click its text area and choose **Import from iPhone** to take a photo, scan a document, or add a sketch. Captured pages are added to the current message as image attachments. Other platforms build the renderer without the macOS helper.

The repository intentionally excludes local runtime state:

- `history.json` — local UI cache of conversations
- `data.json` — local plugin settings
- `attachments/` — pasted or dropped local images
- `node_modules/` and generated build artifacts

## Manual Obsidian Smoke Steps

Use the following steps to verify that the plugin works inside Obsidian:

1. **Enable the plugin**: Open Obsidian Settings -> Community Plugins. Enable the `Codex Renderer` plugin.
2. **Open Codex Chat**: Click the terminal ribbon icon to open a new blank Codex chat window. Run `Open Codex Chat` from the command palette to reveal an existing chat pane, or run `Open New Codex Chat Window` to create another blank window.
3. **Send a message**: Type a short prompt (e.g., "Hello, Codex") and hit Enter or click Send.
4. **Confirm session creation**: Verify that a new session JSONL file and index entry is written to your official history directory:
   - Check `~/.codex/session_index.jsonl` to see the new entry.
5. **Resume the chat**: Write another message in the same chat. Verify that the child process logs confirm the execution of `codex exec resume --json <sessionId> -`.
6. **AI Conversation Tracing**: Run the Vault integration script:
   ```bash
   python3 scripts/copilot.py writeback-ai-day --date YYYY-MM-DD
   ```
   Confirm that the script correctly processes the conversation from official Codex session files under `~/.codex/` and links it in your daily journal under `## 💬 From Kai` using wikilinks.
7. **iPhone image import (macOS)**: Right-click the chat input and choose **Import from iPhone…**. In the native helper window, right-click the text area and choose **Import from iPhone** -> **Take Photo**, **Scan Documents**, or **Add Sketch**. Confirm the captured image pages appear as attachment chips and are sent with the next message.
