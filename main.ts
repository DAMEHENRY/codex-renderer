/**
 * main.ts — Codex Renderer: thin Obsidian UI for the official Codex CLI.
 *
 * Architecture:
 *   main.ts          — Plugin lifecycle, settings, views (this file)
 *   codex-bridge.ts  — Spawn/manage codex CLI child processes
 *   session-logic.ts — Pure logic (no DOM, no Obsidian deps)
 *
 * Official Codex history (~/.codex/sessions/) is the source of truth.
 * The local history.json here is a UI convenience cache only.
 */

import {
  addIcon,
  App,
  ItemView,
  MarkdownRenderer,
  MarkdownView,
  Menu,
  Modal,
  Notice,
  Platform,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import * as path from "path";
import {
  sendPrompt,
  killCodexProcess,
  isCodexRunning,
  resolveCodexPath,
  fetchModelCatalog,
  rewindConversation,
  type CodexBridgeSettings,
} from "./codex-bridge";
import {
  buildContextPrompt,
  getSupportedFiles,
  fileTypeBadge,
  truncateText,
  generateTitle,
  cloneMessage,
  extractMentionedPaths,
  formatContextSummary,
  isImageFilePath,
  appendPartialWarning,
  IMAGE_EXTENSIONS,
  SUPPORTED_EXTENSIONS,
  looksLikeInvalidResume,
  isSelectionInsideContainer,
  getFallbackModelCatalog,
  getEffortOptionsForModel,
  getEffortDisplayLabel,
  getImageOnlyPromptAndDisplay,
  imageSrcForPath,
  normalizeMathForObsidian,
  vaultFilePathFromHref,
  isAbsoluteFileHref,
  isImeCompositionEvent,
  type ContextChip,
} from "./session-logic";
import { getRewindDraft } from "./rewind-logic";
import { buildHarnessHandoff, fetchDeepSeekCatalog, DEEPSEEK_HARNESS_PATH } from "./deepseek-harness";
import {
  DEFAULT_DEEPSEEK_EFFORT,
  DEFAULT_DEEPSEEK_MODEL,
  DEEPSEEK_ACCOUNT_PROVIDER,
  DEEPSEEK_PROVIDER_LABEL,
  encodeDeepSeekModel,
  findDeepSeekModel,
  getBuiltinDeepSeekCatalog,
  getDeepSeekEffortIds,
  getDeepSeekEffortLabel,
  getDeepSeekEffortOptions,
  isDeepSeekModelValue,
  normalizeDeepSeekCatalog,
  parseDeepSeekModelValue,
  type DeepSeekModelEntry,
} from "./deepseek-models";

/* ================================================================== */
/*  Constants                                                         */
/* ================================================================== */

const VIEW_TYPE = "codex-renderer-view";
const VIEW_ICON = "codex-logo";

/**
 * Codex's official icon, drawn on a 20x20 grid and scaled into the 100x100 box
 * Obsidian's icon registry expects. The artwork already uses currentColor, so it
 * inherits ribbon and tab-header states like every other Obsidian icon.
 */
const CODEX_LOGO_SVG = '<g transform="scale(5)"><path d="M13.333 11.418C13.7002 11.418 13.9978 11.7159 13.998 12.083C13.998 12.4503 13.7003 12.748 13.333 12.748H10.833C10.4657 12.748 10.168 12.4503 10.168 12.083C10.1682 11.7159 10.4659 11.418 10.833 11.418H13.333Z" fill="currentColor" /><path d="M6.74121 7.34668C7.0561 7.15796 7.46442 7.26036 7.65332 7.5752L8.90332 9.6582C9.02949 9.86874 9.02961 10.1323 8.90332 10.3428L7.65332 12.4258C7.46441 12.7403 7.05597 12.8427 6.74121 12.6543C6.42637 12.4654 6.32396 12.0561 6.5127 11.7412L7.55664 10L6.5127 8.25879C6.324 7.94395 6.4265 7.53562 6.74121 7.34668Z" fill="currentColor" /><path fill-rule="evenodd" clip-rule="evenodd" d="M9.00195 1.75C10.1157 1.75021 11.1362 2.15467 11.9238 2.82227C12.1849 2.77516 12.455 2.74903 12.7295 2.74902C15.2262 2.74978 17.2507 4.77449 17.251 7.27148C17.2509 7.54581 17.2238 7.81473 17.1768 8.0752C17.8448 8.86317 18.2499 9.88479 18.25 10.999C18.2496 12.9609 16.9996 14.6284 15.2549 15.2549C14.6285 16.9998 12.9608 18.2497 10.999 18.25C9.88486 18.25 8.86411 17.8448 8.07617 17.1768C7.8155 17.2239 7.54592 17.2509 7.27148 17.251C4.77445 17.2507 2.7504 15.2257 2.75 12.7285C2.75003 12.4539 2.77608 12.1848 2.82324 11.9238C2.20237 11.1913 1.80895 10.2574 1.75684 9.23438L1.75 9.00098C1.75022 7.03932 2.99952 5.36992 4.74414 4.74316C5.37104 2.99851 7.04034 1.75002 9.00195 1.75ZM9.00195 3.07812C7.52474 3.07814 6.27967 4.08156 5.91504 5.44531C5.85362 5.67419 5.67418 5.85363 5.44531 5.91504C4.08208 6.27984 3.07836 7.52408 3.07812 9.00098C3.07826 9.88321 3.43594 10.682 4.01465 11.2607C4.1816 11.4283 4.24663 11.6728 4.18555 11.9014C4.11505 12.1653 4.07719 12.4429 4.07715 12.7285C4.07755 14.4925 5.50753 15.9225 7.27148 15.9229C7.55712 15.9228 7.83548 15.886 8.09961 15.8154L8.18652 15.7979C8.38833 15.7722 8.59297 15.8403 8.73926 15.9863C9.31801 16.5649 10.1168 16.9218 10.999 16.9219C12.4759 16.9216 13.7203 15.9183 14.085 14.5547L14.1133 14.4707C14.1918 14.2821 14.3542 14.1386 14.5547 14.085C15.9181 13.7203 16.9225 12.4758 16.9229 10.999C16.9228 10.1168 16.5648 9.31802 15.9863 8.73926C15.819 8.57175 15.7544 8.3274 15.8154 8.09863C15.886 7.83454 15.9238 7.5568 15.9238 7.27148C15.9235 5.50751 14.4924 4.07762 12.7285 4.07715C12.4424 4.0772 12.164 4.11412 11.9004 4.18457C11.672 4.24541 11.4282 4.18048 11.2607 4.01367C10.7183 3.47141 9.98306 3.12271 9.16699 3.08105L9.00195 3.07812Z" fill="currentColor" /></g>';
const MAX_CONVERSATIONS = 20;
const WRITE_DEBOUNCE_MS = 500;
const SELECTION_POLL_MS = 250;
/** Re-check the account's DeepSeek listing at most this often. */
const DEEPSEEK_CATALOG_TTL_MS = 5 * 60 * 1000;
/**
 * ACP carries images inline as base64. The Harness base64 validator overflows
 * its stack on multi-megabyte payloads, so large images are re-encoded before
 * a DeepSeek turn; 1.4 MB of JPEG stays well below that boundary.
 */
const ACP_IMAGE_SAFE_BYTES = 1_400_000;
const ACP_IMAGE_MAX_EDGE = 1568;

/** Popout window geometry: a chat column, cascaded so windows never stack exactly. */
const POPOUT_WIDTH = 520;
const POPOUT_HEIGHT = 820;
const POPOUT_CASCADE_PX = 36;

/* ================================================================== */
/*  Settings                                                          */
/* ================================================================== */

export interface CodexRendererSettings {
  codexCliPath: string;
  modelPresets: string[];
  modelCatalog: any[];
  deepSeekCatalog: DeepSeekModelEntry[];
  deepSeekCatalogUpdatedAt: number;
  deepSeekCatalogSource: "listing" | "builtin" | "";
  deepSeekProvider: string;
  deepSeekModel: string;
  deepSeekEffort: string;
  selectedModel: string;
  reasoningEffort: string;
  webSearchMode: string;
  sandboxMode: string;
  approvalPolicy: string;
  requestTimeoutMinutes: number;
  deepSeekFallback: boolean;
  maxFileContextChars: number;
  maxTotalContextChars: number;
  viewPlacement: string;
}

const DEFAULT_SETTINGS: CodexRendererSettings = {
  codexCliPath: "codex",
  modelPresets: getFallbackModelCatalog().map((m) => m.slug),
  modelCatalog: getFallbackModelCatalog(),
  deepSeekCatalog: getBuiltinDeepSeekCatalog(),
  deepSeekCatalogUpdatedAt: 0,
  deepSeekCatalogSource: "builtin",
  deepSeekProvider: DEEPSEEK_ACCOUNT_PROVIDER,
  deepSeekModel: DEFAULT_DEEPSEEK_MODEL,
  deepSeekEffort: DEFAULT_DEEPSEEK_EFFORT,
  selectedModel: "",
  reasoningEffort: "default",
  webSearchMode: "off",
  sandboxMode: "workspace-write",
  approvalPolicy: "never",
  requestTimeoutMinutes: 20,
  deepSeekFallback: false,
  maxFileContextChars: 20000,
  maxTotalContextChars: 100000,
  viewPlacement: "right",
};

/* ================================================================== */
/*  Interfaces                                                        */
/* ================================================================== */

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  displayContent: string;
  composerText?: string;
  deepSeek?: boolean;
  deepSeekModel?: string;
  timestamp: number;
  sendStatus: SendStatus;
  contextAttachments: ContextChip[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
}

type SendStatus =
  | "idle"
  | "success"
  | "cancelled"
  | "timeout"
  | "spawn-error"
  | "process-error"
  | "error"
  | "no-result"
  | "pending";

interface Conversation {
  sessionId: string;
  deepSeek?: boolean;
  fallbackSourceId?: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  lastModel: string;
  lastModelLabel?: string;
  lastEffort?: string;
  rewindSourceId?: string;
  messages: ChatMessage[];
}

/* ================================================================== */
/*  History Store                                                     */
/* ================================================================== */

class HistoryStore {
  private conversations: Conversation[] = [];
  private path: string;
  private writeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private app: App) {
    // @ts-ignore
    const base = app.vault.adapter?.basePath || process.cwd();
    this.path = path.join(base, ".obsidian", "plugins", "codex-renderer", "history.json");
  }

  load(): void {
    try {
      const fs = require("fs");
      if (fs.existsSync(this.path)) {
        const raw = fs.readFileSync(this.path, "utf-8");
        this.conversations = JSON.parse(raw);
        if (!Array.isArray(this.conversations)) this.conversations = [];
      } else {
        this.conversations = [];
      }
    } catch (e) {
      console.error("Codex Renderer: failed to read history.json", e);
      this.conversations = [];
    }
  }

  getConversations(): Conversation[] {
    return cloneMessage(this.conversations);
  }

  save(conversations: Conversation[]): void {
    this.conversations = cloneMessage(conversations);
    this.scheduleWrite();
  }

  private scheduleWrite(): void {
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      this.atomicWrite();
    }, WRITE_DEBOUNCE_MS);
  }

  flushNow(): void {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    this.atomicWrite();
  }

  private atomicWrite(): void {
    try {
      const fs = require("fs");
      const dir = path.dirname(this.path);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = this.path + ".tmp";
      fs.writeFileSync(tmpPath, JSON.stringify(this.conversations, null, 2), "utf-8");
      fs.renameSync(tmpPath, this.path);
    } catch (e) {
      console.error("Codex Renderer: failed to write history.json", e);
    }
  }
}

/* ================================================================== */
/*  Markdown Render Queue                                             */
/* ================================================================== */

const renderStateMap = new WeakMap<HTMLElement, { version: number; token: number }>();
const renderQueue: Array<() => Promise<void>> = [];
let renderRunning = false;
let renderTokenCounter = 0;

function enqueueRender(
  md: string,
  el: HTMLElement,
  sourcePath: string,
  app: App,
  version: number,
): void {
  const normalized = normalizeMathForObsidian(md);
  const token = ++renderTokenCounter;
  renderStateMap.set(el, { version, token });
  renderQueue.push(async () => {
    const state = renderStateMap.get(el);
    if (!state || state.version !== version || state.token !== token) return;
    try {
      el.innerHTML = "";
      await MarkdownRenderer.render(app, normalized.markdown, el, sourcePath, undefined as any);
      const latestState = renderStateMap.get(el);
      if (!latestState || latestState.version !== version || latestState.token !== token) return;
      attachMathSources(el, normalized.mathSources);
      postProcessVaultLinks(el, app);
      postProcessWikilinks(el, app);
    } catch {
      const latestState = renderStateMap.get(el);
      if (latestState && latestState.version === version && latestState.token === token) {
        el.setText(md);
      }
    }
  });
  drainRenderQueue();
}

function attachMathSources(el: HTMLElement, mathSources: string[]): void {
  const mathNodes = Array.from(
    el.querySelectorAll<HTMLElement>(".math.math-inline, .math.math-block"),
  );
  if (mathNodes.length !== mathSources.length) return;

  mathNodes.forEach((node, index) => {
    node.dataset.cxMathSource = mathSources[index];
  });
}

async function drainRenderQueue(): Promise<void> {
  if (renderRunning) return;
  renderRunning = true;
  while (renderQueue.length > 0) {
    const fn = renderQueue.shift()!;
    await fn();
  }
  renderRunning = false;
}

/* ================================================================== */
/*  Wikilink post-processing                                          */
/* ================================================================== */

function postProcessWikilinks(el: HTMLElement, app: App): void {
  // Pass 1: Obsidian-generated internal-link anchors
  const anchors = el.querySelectorAll("a.internal-link");
  anchors.forEach((a) => {
    // Absolute vault paths were already bound by postProcessVaultLinks.
    if (a.hasAttribute(VAULT_LINK_ATTR)) return;
    const href = a.getAttribute("data-href") || a.getAttribute("href") || a.textContent || "";
    if (!href) return;
    a.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      // openLinkText on an absolute path would create a new empty note.
      if (isAbsoluteFileHref(href)) {
        new Notice(`Not a file in this vault: ${href}`);
        return;
      }
      app.workspace.openLinkText(href, "", "tab");
    });
  });

  // Pass 2: Raw [[wikilinks]] in text nodes
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    if (node.parentElement) {
      const tag = node.parentElement.tagName.toLowerCase();
      if (tag === "pre" || tag === "code" || tag === "a") continue;
    }
    if (node.textContent && node.textContent.includes("[[")) {
      textNodes.push(node);
    }
  }
  for (const tn of textNodes) {
    const text = tn.textContent || "";
    const regex = /\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g;
    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      if (m.index > last) {
        frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      }
      const linkTarget = m[1];
      const display = m[2] || m[1];
      const a = document.createElement("a");
      a.className = "internal-link cx-wikilink";
      a.textContent = display;
      a.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        app.workspace.openLinkText(linkTarget, "", "tab");
      });
      frag.appendChild(a);
      last = m.index + m[0].length;
    }
    if (last < text.length) {
      frag.appendChild(document.createTextNode(text.slice(last)));
    }
    if (last > 0) {
      tn.parentNode?.replaceChild(frag, tn);
    }
  }
}

const VAULT_LINK_ATTR = "data-cx-vault-link";

/**
 * Convert citations of existing vault files into Obsidian links.
 *
 * Obsidian marks a link target without a colon as internal, so
 * `[x](</abs/vault/note.md>)` arrives as `a.internal-link` with the decoded
 * absolute path in `data-href`, while `[x](/abs/vault/note.md:12)` arrives as
 * an external link. Both shapes are handled here; this must run before
 * postProcessWikilinks binds the raw href. Everything else is left untouched.
 */
function postProcessVaultLinks(el: HTMLElement, app: App): void {
  const vaultRoot = (app.vault.adapter as any)?.basePath;
  if (!vaultRoot) return;

  const anchors = el.querySelectorAll<HTMLAnchorElement>("a[href], a[data-href]");
  anchors.forEach((anchor) => {
    const href = anchor.getAttribute("data-href") || anchor.getAttribute("href") || "";
    const vaultPath = vaultFilePathFromHref(href, vaultRoot);
    if (!vaultPath) return;

    const file = app.vault.getAbstractFileByPath(vaultPath);
    if (!(file instanceof TFile)) return;

    anchor.classList.remove("external-link");
    anchor.classList.add("internal-link", "cx-wikilink");
    anchor.removeAttribute("target");
    anchor.removeAttribute("rel");
    anchor.setAttribute("data-href", vaultPath);
    anchor.setAttribute(VAULT_LINK_ATTR, "");
    anchor.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      app.workspace.openLinkText(vaultPath, "", "tab");
    });
  });
}

/* ================================================================== */
/*  Utility                                                           */
/* ================================================================== */

/** Model name shown in history for either provider. */
function conversationModelLabel(conv: Conversation): string {
  if (!conv.deepSeek) return conv.lastModel || "";
  const parsed = parseDeepSeekModelValue(conv.lastModel);
  const bundled = parsed ? getBuiltinDeepSeekCatalog().find((entry) => entry.model === parsed.model) : undefined;
  return conv.lastModelLabel || bundled?.displayName || parsed?.model || "DeepSeek";
}

function formatRelativeDate(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const dayMs = 86400000;
  if (diff < dayMs && d.getDate() === now.getDate()) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  if (diff < 2 * dayMs) return "Yesterday";
  if (diff < 7 * dayMs) return `${Math.floor(diff / dayMs)}d ago`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/* ================================================================== */
/*  Plugin                                                            */
/* ================================================================== */

export default class CodexRendererPlugin extends Plugin {
  settings!: CodexRendererSettings;
  historyStore!: HistoryStore;
  private freshChatLeaves = new WeakSet<WorkspaceLeaf>();
  private deepSeekCatalogRefresh: Promise<void> | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.settings.deepSeekCatalog = normalizeDeepSeekCatalog(this.settings.deepSeekCatalog);
    if (!this.settings.deepSeekCatalogUpdatedAt) this.settings.deepSeekCatalogSource = "builtin";

    if (!this.settings.modelCatalog || this.settings.modelCatalog.length === 0) {
      this.settings.modelCatalog = getFallbackModelCatalog();
      this.settings.modelPresets = this.settings.modelCatalog.map((m) => m.slug);
      await this.saveSettings();
    }
    this.refreshModelCatalogQuietly();
    void this.refreshDeepSeekCatalogQuietly();

    this.historyStore = new HistoryStore(this.app);
    this.historyStore.load();

    addIcon(VIEW_ICON, CODEX_LOGO_SVG);
    this.registerView(VIEW_TYPE, (leaf) => new CodexChatView(leaf, this));

    const ribbonEl = this.addRibbonIcon(VIEW_ICON, "Open New Codex Chat", () => {
      this.activateNewView();
    });
    ribbonEl.setAttribute("aria-label", "Open New Codex Chat");

    this.addCommand({
      id: "open-codex-chat",
      name: "Open Codex Chat",
      callback: () => this.activateView(),
    });

    this.addCommand({
      id: "open-new-codex-chat-window",
      name: "Open New Codex Chat Window",
      callback: () => this.activatePopoutView(),
    });

    this.addSettingTab(new CodexRendererSettingTab(this.app, this));
  }

  async refreshModelCatalogQuietly(): Promise<void> {
    console.log("Codex Renderer: refreshing model catalog from Codex CLI...");
    try {
      const catalog = await fetchModelCatalog(this.settings.codexCliPath);
      if (catalog && catalog.length > 0) {
        this.settings.modelCatalog = catalog;
        this.settings.modelPresets = catalog.map((m) => m.slug);
        await this.saveSettings();
        console.log(`Codex Renderer: successfully loaded ${catalog.length} models from Codex CLI.`);

        this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach((leaf) => {
          if (leaf.view instanceof CodexChatView) {
            leaf.view.updateModelDropdownOptions();
          }
        });
      } else {
        console.warn("Codex Renderer: fetchModelCatalog returned empty or null. Using fallback models.");
      }
    } catch (err) {
      console.error("Codex Renderer: failed to refresh model catalog from Codex CLI", err);
    }
  }

  /**
   * Refresh the DeepSeek models the signed-in account offers. The account
   * listing is the same source the Harness picker uses, so a newly rolled-out
   * model appears without a plugin update. A failed refresh keeps the last
   * catalog; a first run falls back to the bundled models.
   */
  async refreshDeepSeekCatalogQuietly(force = false): Promise<void> {
    const age = Date.now() - (this.settings.deepSeekCatalogUpdatedAt || 0);
    if (!force && age < DEEPSEEK_CATALOG_TTL_MS) return;
    if (this.deepSeekCatalogRefresh) return this.deepSeekCatalogRefresh;
    this.deepSeekCatalogRefresh = (async () => {
      try {
        const result = await fetchDeepSeekCatalog(DEEPSEEK_HARNESS_PATH);
        const changed = JSON.stringify(result.models) !== JSON.stringify(this.settings.deepSeekCatalog)
          || result.source !== this.settings.deepSeekCatalogSource;
        this.settings.deepSeekCatalog = result.models;
        this.settings.deepSeekCatalogUpdatedAt = result.fetchedAt;
        this.settings.deepSeekCatalogSource = result.source;
        await this.saveSettings();
        if (changed) {
          this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach((leaf) => {
            if (leaf.view instanceof CodexChatView) leaf.view.updateModelDropdownOptions();
          });
        }
        if (result.source === "builtin") {
          console.warn(`Codex Renderer: using bundled DeepSeek models (${result.detail || "no listing"}).`);
        }
      } catch (err) {
        console.error("Codex Renderer: failed to refresh DeepSeek models", err);
      } finally {
        this.deepSeekCatalogRefresh = null;
      }
    })();
    return this.deepSeekCatalogRefresh;
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  onunload(): void {
    // Stop every Codex child this plugin started, so disabling or reloading
    // the plugin never leaves a codex process running in the background.
    killCodexProcess();
    if (this.historyStore) {
      this.historyStore.flushNow();
    }
  }

  activateView(): void {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;
    const leaves = workspace.getLeavesOfType(VIEW_TYPE);
    if (leaves.length > 0) {
      leaf = leaves[0];
    } else {
      const placement = this.settings.viewPlacement;
      if (placement === "left") {
        leaf = workspace.getLeftLeaf(false);
      } else if (placement === "tab") {
        leaf = workspace.getLeaf("tab");
      } else {
        leaf = workspace.getRightLeaf(false);
      }
      if (leaf) leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    if (leaf) workspace.revealLeaf(leaf);
  }

  async activateNewView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;

    // A second chat belongs in its own full-height sidebar tab. getRightLeaf(true)
    // splits the sidebar instead, stacking the two chats as half-height panes, so
    // create the leaf as a sibling inside the existing chat's tab group.
    const existing = workspace.getLeavesOfType(VIEW_TYPE);
    const host = existing.length > 0 ? existing[existing.length - 1].parent : null;
    if (host) {
      try {
        const siblings = (host as unknown as { children?: unknown[] }).children;
        leaf = workspace.createLeafInParent(host as any, siblings ? siblings.length : 0);
      } catch {
        leaf = null;
      }
    }

    // No chat open yet (or the tab group is gone) — fall back to the configured
    // placement, still without splitting.
    if (!leaf) {
      const placement = this.settings.viewPlacement;
      if (placement === "left") {
        leaf = workspace.getLeftLeaf(false);
      } else if (placement === "tab") {
        leaf = workspace.getLeaf("tab");
      } else {
        leaf = workspace.getRightLeaf(false);
      }
    }
    if (!leaf) leaf = workspace.getLeaf("tab");
    if (!leaf) return;

    this.freshChatLeaves.add(leaf);
    await leaf.setViewState({
      type: VIEW_TYPE,
      active: true,
      state: { freshChat: true },
    });
    workspace.revealLeaf(leaf);
  }

  /**
   * Open a chat in its own popout window.
   *
   * A sidebar shows one tab at a time, so a second chat there hides the first —
   * "New Window" should give a window you can put beside the main one instead.
   * openPopoutLeaf() is desktop-only and throws on mobile, so fall back to the
   * sidebar tab there.
   */
  async activatePopoutView(): Promise<void> {
    const { workspace } = this.app;
    const init: { x?: number; y?: number; size: { width: number; height: number } } = {
      size: { width: POPOUT_WIDTH, height: POPOUT_HEIGHT },
    };
    const origin = this.nextPopoutOrigin();
    if (origin) {
      init.x = origin.x;
      init.y = origin.y;
    }

    let leaf: WorkspaceLeaf | null = null;
    try {
      leaf = workspace.openPopoutLeaf(init);
    } catch {
      leaf = null;
    }
    if (!leaf) {
      await this.activateNewView();
      return;
    }

    this.freshChatLeaves.add(leaf);
    await leaf.setViewState({
      type: VIEW_TYPE,
      active: true,
      state: { freshChat: true },
    });
    workspace.revealLeaf(leaf);
  }

  /**
   * Where to place the next popout.
   *
   * Obsidian puts every popout at the same default spot, so a second window
   * lands exactly on top of the first and reads as "the window was replaced".
   * Cascade off the most recent chat popout instead; returns null when there is
   * none, letting Obsidian pick the default position.
   */
  private nextPopoutOrigin(): { x: number; y: number } | null {
    // Walk every leaf, not just this plugin's: the newest popout comes last in
    // layout order, and cascading off any popout keeps a new chat window from
    // landing exactly on another plugin's.
    let last: Window | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      try {
        const win = leaf.getContainer().win;
        if (win && win !== window) last = win;
      } catch {
        // Leaf detached mid-iteration — skip it.
      }
    });
    if (!last) return null;

    const x = (last as Window).screenX + POPOUT_CASCADE_PX;
    const y = (last as Window).screenY + POPOUT_CASCADE_PX;

    // Once the cascade would run off screen, start over from Obsidian's default.
    const availWidth = window.screen ? window.screen.availWidth : 0;
    const availHeight = window.screen ? window.screen.availHeight : 0;
    if (availWidth && x + POPOUT_WIDTH > availWidth) return null;
    if (availHeight && y + POPOUT_HEIGHT > availHeight) return null;

    return { x, y };
  }

  consumeFreshChatLeaf(leaf: WorkspaceLeaf): boolean {
    const isFresh = this.freshChatLeaves.has(leaf);
    if (isFresh) this.freshChatLeaves.delete(leaf);
    return isFresh;
  }
}

/* ================================================================== */
/*  Settings Tab                                                      */
/* ================================================================== */

class CodexRendererSettingTab extends PluginSettingTab {
  plugin: CodexRendererPlugin;

  constructor(app: App, plugin: CodexRendererPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private addOption(group: HTMLOptGroupElement, value: string, label: string): void {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    group.appendChild(option);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Codex Renderer Settings" });

    new Setting(containerEl)
      .setName("Codex CLI path")
      .setDesc("Path to the codex binary. Leave 'codex' to auto-discover.")
      .addText((t) =>
        t
          .setPlaceholder("codex")
          .setValue(this.plugin.settings.codexCliPath)
          .onChange(async (v) => {
            this.plugin.settings.codexCliPath = v.trim() || "codex";
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("DeepSeek Harness fallback")
      .setDesc("Automatic failover only: when Codex hits a connection failure or usage limit before any reply or tool run, retry on your signed-in DeepSeek account with the last DeepSeek model you picked. To use DeepSeek on purpose, pick a DeepSeek model in the composer.")
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.deepSeekFallback)
        .onChange(async (value) => {
          this.plugin.settings.deepSeekFallback = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Model presets")
      .setDesc("One model name per line. These appear as fallback in the model dropdown if catalog is empty.")
      .addTextArea((t) =>
        t
          .setPlaceholder("gpt-5.5\ngpt-5.4\ngpt-5.4-mini")
          .setValue(this.plugin.settings.modelPresets.join("\n"))
          .onChange(async (v) => {
            this.plugin.settings.modelPresets = v
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Refresh models from Codex")
      .setDesc("Fetch the latest model catalog dynamically from the local Codex CLI config.")
      .addButton((b) =>
        b
          .setButtonText("Refresh models")
          .setCta()
          .onClick(async () => {
            b.setDisabled(true);
            b.setButtonText("Refreshing...");
            try {
              const catalog = await fetchModelCatalog(this.plugin.settings.codexCliPath);
              if (catalog && catalog.length > 0) {
                this.plugin.settings.modelCatalog = catalog;
                this.plugin.settings.modelPresets = catalog.map((m) => m.slug);
                await this.plugin.saveSettings();
                new Notice(`Loaded ${catalog.length} models from Codex!`);
                this.display();
              } else {
                new Notice("No models returned by Codex CLI.");
              }
            } catch (err) {
              new Notice(`Failed to refresh models: ${err instanceof Error ? err.message : String(err)}`);
            } finally {
              b.setDisabled(false);
              b.setButtonText("Refresh models");
            }
          })
      );

    const isFallback = !this.plugin.settings.modelCatalog || this.plugin.settings.modelCatalog.length === 0 || 
      JSON.stringify(this.plugin.settings.modelCatalog) === JSON.stringify(getFallbackModelCatalog());

    new Setting(containerEl)
      .setName("Model catalog status")
      .setDesc(isFallback ? "⚠️ Using fallback model catalog. Click 'Refresh models' to fetch from local Codex CLI." : `✅ Loaded ${this.plugin.settings.modelCatalog.length} models from Codex CLI.`);

    const deepSeekCount = normalizeDeepSeekCatalog(this.plugin.settings.deepSeekCatalog).length;
    const deepSeekSource = this.plugin.settings.deepSeekCatalogSource === "listing"
      ? "live DeepSeek account listing"
      : "bundled fallback (offline or signed out)";
    const deepSeekUpdated = this.plugin.settings.deepSeekCatalogUpdatedAt
      ? formatRelativeDate(this.plugin.settings.deepSeekCatalogUpdatedAt)
      : "never";
    new Setting(containerEl)
      .setName("DeepSeek models")
      .setDesc(`${deepSeekCount} models from the ${deepSeekSource}; updated ${deepSeekUpdated}. The listing is read with your signed-in Harness account token, so new DeepSeek models appear automatically.`)
      .addButton((b) =>
        b.setButtonText("Refresh DeepSeek models").onClick(async () => {
          b.setDisabled(true);
          b.setButtonText("Refreshing...");
          await this.plugin.refreshDeepSeekCatalogQuietly(true);
          b.setDisabled(false);
          b.setButtonText("Refresh DeepSeek models");
          this.display();
        }));

    const deepSeekCatalog = normalizeDeepSeekCatalog(this.plugin.settings.deepSeekCatalog);
    const deepSeekValues = deepSeekCatalog.map((entry) => encodeDeepSeekModel(entry.provider, entry.model));
    new Setting(containerEl)
      .setName("Selected model")
      .setDesc("ChatGPT models come from the Codex CLI; DeepSeek models come from your signed-in DeepSeek account. 'Default' lets Codex choose.")
      .addDropdown((d) => {
        const chatGpt = document.createElement("optgroup");
        chatGpt.label = "ChatGPT";
        this.addOption(chatGpt, "", "Default");
        const catalog = this.plugin.settings.modelCatalog || [];
        if (catalog.length > 0) {
          for (const m of catalog) {
            this.addOption(chatGpt, m.slug, m.displayName);
          }
        } else {
          for (const m of this.plugin.settings.modelPresets) {
            this.addOption(chatGpt, m, m);
          }
        }
        d.selectEl.appendChild(chatGpt);

        const deepSeek = document.createElement("optgroup");
        deepSeek.label = DEEPSEEK_PROVIDER_LABEL;
        for (const entry of deepSeekCatalog) {
          this.addOption(
            deepSeek,
            encodeDeepSeekModel(entry.provider, entry.model),
            entry.inputModalities.includes("image") ? entry.displayName : `${entry.displayName} · text only`,
          );
        }
        d.selectEl.appendChild(deepSeek);

        const available = [""].concat(
          catalog.map((m: any) => m.slug),
          this.plugin.settings.modelPresets,
          deepSeekValues,
        );
        d.setValue(available.includes(this.plugin.settings.selectedModel) ? this.plugin.settings.selectedModel : "");
        d.onChange(async (v) => {
          this.plugin.settings.selectedModel = v;
          await this.plugin.saveSettings();
          this.display();
        });
      });

    const selectedDeepSeek = deepSeekValues.includes(this.plugin.settings.selectedModel);
    new Setting(containerEl)
      .setName("Reasoning effort")
      .setDesc(selectedDeepSeek
        ? "DeepSeek effort levels come from the DeepSeek client: Off, Low, High, Max. The default is High."
        : "Override model_reasoning_effort using the same labels as the ChatGPT Codex UI. 'Use Codex default' passes no override.")
      .addDropdown((d) => {
        if (selectedDeepSeek) {
          for (const effort of getDeepSeekEffortOptions()) {
            d.addOption(effort.id, effort.label);
          }
          const deepSeekEfforts = getDeepSeekEffortIds();
          d.setValue(deepSeekEfforts.includes(this.plugin.settings.deepSeekEffort)
            ? this.plugin.settings.deepSeekEffort
            : DEFAULT_DEEPSEEK_EFFORT);
        } else {
          d.addOption("default", "Use Codex default");
          for (const effort of ["low", "medium", "high", "xhigh", "ultra"]) {
            d.addOption(effort, getEffortDisplayLabel(effort));
          }
          d.setValue(this.plugin.settings.reasoningEffort);
        }
        d.onChange(async (v) => {
          if (selectedDeepSeek) this.plugin.settings.deepSeekEffort = v;
          else this.plugin.settings.reasoningEffort = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Web search")
      .setDesc("Enable Codex's built-in web search tool.")
      .addDropdown((d) => {
        d.addOption("off", "Off");
        d.addOption("search", "Search");
        d.setValue(this.plugin.settings.webSearchMode);
        d.onChange(async (v) => {
          this.plugin.settings.webSearchMode = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Sandbox mode")
      .setDesc("Codex sandbox mode for file access.")
      .addDropdown((d) => {
        d.addOption("workspace-write", "workspace-write");
        d.addOption("read-only", "read-only");
        d.addOption("danger-full-access", "danger-full-access");
        d.setValue(this.plugin.settings.sandboxMode);
        d.onChange(async (v) => {
          this.plugin.settings.sandboxMode = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Request timeout (minutes)")
      .setDesc("Max minutes to wait for Codex CLI to respond.")
      .addText((t) =>
        t
          .setPlaceholder("20")
          .setValue(String(this.plugin.settings.requestTimeoutMinutes))
          .onChange(async (v) => {
            const n = parseInt(v, 10);
            if (!isNaN(n) && n > 0) {
              this.plugin.settings.requestTimeoutMinutes = n;
              await this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("View placement")
      .setDesc("Where to open the Codex chat pane.")
      .addDropdown((d) => {
        d.addOption("right", "Right sidebar");
        d.addOption("left", "Left sidebar");
        d.addOption("tab", "Tab");
        d.setValue(this.plugin.settings.viewPlacement);
        d.onChange(async (v) => {
          this.plugin.settings.viewPlacement = v;
          await this.plugin.saveSettings();
        });
      });
  }
}

/* ================================================================== */
/*  History Modal                                                     */
/* ================================================================== */

class HistoryModal extends Modal {
  private conversations: Conversation[];
  private onSelect: (conv: Conversation) => void;
  private onDelete: (conv: Conversation) => void;

  constructor(
    app: App,
    conversations: Conversation[],
    onSelect: (conv: Conversation) => void,
    onDelete: (conv: Conversation) => void,
  ) {
    super(app);
    this.conversations = conversations;
    this.onSelect = onSelect;
    this.onDelete = onDelete;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Chat History" });

    if (this.conversations.length === 0) {
      contentEl.createEl("p", { text: "No conversations yet." });
      return;
    }

    const list = contentEl.createDiv({ cls: "cx-history-list" });

    for (const conv of this.conversations) {
      const row = list.createDiv({ cls: "cx-history-row" });

      const info = row.createDiv({ cls: "cx-history-info" });
      info.createEl("span", { text: conv.title, cls: "cx-history-title" });
      const meta = info.createDiv({ cls: "cx-history-meta" });
      meta.createEl("span", { text: formatRelativeDate(conv.updatedAt) });
      if (conv.deepSeek) {
        meta.createEl("span", { text: conversationModelLabel(conv), cls: "cx-history-model" });
      } else if (conv.lastModel) {
        meta.createEl("span", { text: conv.lastModel, cls: "cx-history-model" });
      }
      if (conv.rewindSourceId) meta.createEl("span", { text: "Rewind branch", cls: "cx-history-model" });

      const cmdRow = info.createDiv({ cls: "cx-history-cmd-row" });
      cmdRow.createEl("span", { text: `ID: ${conv.sessionId.slice(0, 8)}`, cls: "cx-history-session-id" });
      
      if (!conv.deepSeek) {
        const copyBtn = cmdRow.createEl("button", { text: "Copy Resume", cls: "cx-history-copy-btn" });
        copyBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          const cmd = `codex exec resume ${conv.sessionId} "prompt"`;
          navigator.clipboard.writeText(cmd);
          new Notice("Copied resume command!");
        });

        const copyBtn2 = cmdRow.createEl("button", { text: "Copy CLI Resume", cls: "cx-history-copy-btn" });
        copyBtn2.addEventListener("click", (evt) => {
          evt.stopPropagation();
          const cmd = `codex resume --include-non-interactive ${conv.sessionId}`;
          navigator.clipboard.writeText(cmd);
          new Notice("Copied CLI resume command!");
        });
      } else {
        const copyBtn = cmdRow.createEl("button", { text: "Copy Resume", cls: "cx-history-copy-btn" });
        copyBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          const cmd = `"${DEEPSEEK_HARNESS_PATH}" --profile headless --session-id ${conv.sessionId} "continue"`;
          navigator.clipboard.writeText(cmd);
          new Notice("Copied DeepSeek resume command!");
        });

        const copyIdBtn = cmdRow.createEl("button", { text: "Copy Session ID", cls: "cx-history-copy-btn" });
        copyIdBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          navigator.clipboard.writeText(conv.sessionId);
          new Notice("Copied DeepSeek session ID!");
        });
      }

      const trashBtn = row.createEl("button", {
        cls: "cx-history-trash",
      });
      trashBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.onDelete(conv);
        row.remove();
      });

      row.addEventListener("click", () => {
        this.close();
        this.onSelect(conv);
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/* ================================================================== */
/*  Image Preview Modal                                               */
/* ================================================================== */

class ImagePreviewModal extends Modal {
  private src: string;
  private absPath: string;
  private displayPath: string;

  constructor(app: App, src: string, absPath: string, displayPath: string) {
    super(app);
    this.src = src;
    this.absPath = absPath;
    this.displayPath = displayPath;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("cx-image-preview-modal");

    const img = contentEl.createEl("img", { cls: "cx-image-preview-full" });
    img.src = this.src;

    const pathRow = contentEl.createDiv({ cls: "cx-image-preview-path" });
    pathRow.createSpan({ text: this.displayPath });

    const btnRow = contentEl.createDiv({ cls: "cx-image-preview-actions" });
    const openBtn = btnRow.createEl("button", {
      text: "Open original",
      cls: "cx-image-preview-open-btn mod-cta",
    });
    openBtn.addEventListener("click", () => this.openOriginal());
  }

  onClose() {
    this.contentEl.empty();
  }

  private async openOriginal() {
    try {
      const adapter = (this.app as any).vault?.adapter;
      const base = adapter?.basePath;
      if (base) {
        const path = require("path");
        const rel = path.relative(base, this.absPath);
        if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
          const abstractFile = this.app.vault.getAbstractFileByPath(rel);
          if (abstractFile instanceof TFile) {
            await this.app.workspace.getLeaf("tab").openFile(abstractFile);
            this.close();
            return;
          }
        }
      }
      const { shell } = require("electron");
      if (shell) {
        shell.openPath(this.absPath);
      }
    } catch {}
    this.close();
  }
}

/* ================================================================== */
/*  CodexChatView                                                     */
/* ================================================================== */

class CodexChatView extends ItemView {
  private plugin: CodexRendererPlugin;

  // DOM elements
  private wrapperEl!: HTMLDivElement;
  private chatEl!: HTMLDivElement;
  private welcomeEl!: HTMLDivElement;
  private chipsEl!: HTMLDivElement;
  private statusEl!: HTMLDivElement;
  private inputEl!: HTMLTextAreaElement;
  private mentionDropdown!: HTMLDivElement;
  private modelSelect!: HTMLSelectElement;
  private effortSelect!: HTMLSelectElement;
  private modelMenuBtn!: HTMLButtonElement;
  private effortMenuBtn!: HTMLButtonElement;
  private modelMenuEl!: HTMLDivElement;
  private effortMenuEl!: HTMLDivElement;
  private sendBtn!: HTMLButtonElement;
  private cancelBtn!: HTMLButtonElement;
  private newChatBtn!: HTMLButtonElement;
  private historyBtn!: HTMLButtonElement;
  private quotePopoverEl!: HTMLButtonElement;

  // State
  private messages: ChatMessage[] = [];
  private chips: ContextChip[] = [];
  private preservedSelection: {
    text: string;
    path: string;
    lines?: string;
    view: MarkdownView;
    mode: ReturnType<MarkdownView["getMode"]>;
  } | null = null;
  private preservedPdfSelection: { text: string; path: string; page: string } | null = null;
  private isStreaming = false;
  private isRewinding = false;
  private rewindSourceId: string | undefined;
  private sessionId: string | null = null;
  private deepSeek = false;
  private fallbackSourceId?: string;
  private mentionQuery = "";
  private mentionIndex = 0;
  private mentionResults: Array<{ path: string; name: string; extension: string }> = [];
  private mentionActive = false;
  private messageVersion = 0;
  private selectionInterval: ReturnType<typeof setInterval> | null = null;
  private pendingQuote: ContextChip | null = null;
  private quoteSelectionTimer: number | null = null;
  private continuityCaptureProcess: any = null;
  private continuityCaptureOpen = false;
  private continuityCaptureCancelled = false;
  private continuityCaptureCancelPath: string | null = null;
  private skipInitialRestore: boolean;

  constructor(leaf: WorkspaceLeaf, plugin: CodexRendererPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.skipInitialRestore = plugin.consumeFreshChatLeaf(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Codex Chat";
  }

  getIcon(): string {
    return VIEW_ICON;
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("codex-renderer-view");

    const wrapper = container.createDiv({ cls: "cx-wrapper" });
    this.wrapperEl = wrapper;

    // Chat area
    const chatFrame = wrapper.createDiv({ cls: "cx-chat-frame" });
    this.chatEl = chatFrame.createDiv({ cls: "cx-chat" });
    this.welcomeEl = this.chatEl.createDiv({ cls: "cx-welcome" });
    this.welcomeEl.createEl("p", { text: "Welcome to Codex Renderer" });
    this.welcomeEl.createEl("p", {
      text: "Runs the official Codex CLI and DeepSeek Harness locally. Pick a ChatGPT or DeepSeek model below; no API keys needed.",
      cls: "cx-welcome-sub",
    });

    this.quotePopoverEl = document.createElement("button");
    this.quotePopoverEl.className = "cx-quote-popover";
    this.quotePopoverEl.textContent = "Quote";
    this.quotePopoverEl.type = "button";
    this.quotePopoverEl.style.display = "none";
    this.quotePopoverEl.addEventListener("mousedown", (evt) => evt.preventDefault());
    this.quotePopoverEl.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      this.acceptPendingQuote();
    });
    document.body.appendChild(this.quotePopoverEl);

    // Context chips
    this.chipsEl = wrapper.createDiv({ cls: "cx-chips" });
    this.chipsEl.style.display = "none";

    // Status line
    this.statusEl = wrapper.createDiv({ cls: "cx-status" });
    this.statusEl.style.display = "none";

    // Input area
    const inputArea = wrapper.createDiv({ cls: "cx-input-area" });

    this.inputEl = inputArea.createEl("textarea", {
      cls: "cx-input",
      placeholder: "Message Codex… (use @ to mention files)",
    });
    this.inputEl.rows = 1;

    // Mention dropdown
    this.mentionDropdown = inputArea.createDiv({ cls: "cx-mention-dropdown" });
    this.setMentionDropdownVisible(false);

    // Unified composer toolbar row
    const toolbar = inputArea.createDiv({ cls: "cx-composer-toolbar" });

    // Model + effort row. Native selects remain as backing state for send/history.
    const modelRow = toolbar.createDiv({ cls: "cx-model-row" });

    const modelControl = modelRow.createDiv({ cls: "cx-option-control" });
    this.modelSelect = modelControl.createEl("select", { cls: "cx-model-select cx-native-select" });
    this.modelMenuBtn = modelControl.createEl("button", { cls: "cx-option-btn cx-model-btn" });
    this.modelMenuBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2.5"></rect><path d="M9 1v3"></path><path d="M15 1v3"></path><path d="M9 20v3"></path><path d="M15 20v3"></path><path d="M20 9h3"></path><path d="M20 14h3"></path><path d="M1 9h3"></path><path d="M1 14h3"></path></svg>`;
    this.modelMenuBtn.addEventListener("click", (evt) => {
      evt.stopPropagation();
      this.toggleOptionMenu("model");
    });
    this.modelMenuEl = modelControl.createDiv({ cls: "cx-option-menu cx-model-menu" });
    this.modelMenuEl.style.display = "none";

    const effortControl = modelRow.createDiv({ cls: "cx-option-control" });
    this.effortSelect = effortControl.createEl("select", { cls: "cx-effort-select cx-native-select" });
    this.effortMenuBtn = effortControl.createEl("button", { cls: "cx-option-btn cx-effort-btn" });
    this.effortMenuBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14l3.5-3.5"></path><path d="M4.2 19a9 9 0 1 1 15.6 0"></path><path d="M12 4v2"></path><path d="M4.9 7.6l1.4 1.4"></path><path d="M19.1 7.6l-1.4 1.4"></path></svg>`;
    this.effortMenuBtn.addEventListener("click", (evt) => {
      evt.stopPropagation();
      this.toggleOptionMenu("effort");
    });
    this.effortMenuEl = effortControl.createDiv({ cls: "cx-option-menu cx-effort-menu" });
    this.effortMenuEl.style.display = "none";

    this.updateModelDropdownOptions();

    this.modelSelect.addEventListener("change", () => {
      this.plugin.settings.selectedModel = this.modelSelect.value;
      this.updateEffortDropdownOptions();
      const route = parseDeepSeekModelValue(this.modelSelect.value);
      if (route) {
        this.plugin.settings.deepSeekProvider = route.provider;
        this.plugin.settings.deepSeekModel = route.model;
        this.plugin.settings.deepSeekEffort = this.effortSelect.value;
      } else {
        this.plugin.settings.reasoningEffort = this.effortSelect.value;
      }
      this.plugin.saveSettings();
      this.closeOptionMenus();
    });

    this.effortSelect.addEventListener("change", () => {
      if (this.isDeepSeekSelected()) this.plugin.settings.deepSeekEffort = this.effortSelect.value;
      else this.plugin.settings.reasoningEffort = this.effortSelect.value;
      this.plugin.saveSettings();
      this.updateOptionButtonLabels();
      this.closeOptionMenus();
    });

    // Button row
    const btnRow = toolbar.createDiv({ cls: "cx-btn-row" });

    this.historyBtn = btnRow.createEl("button", { cls: "cx-history-btn" });
    this.historyBtn.title = "History";
    this.historyBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`;
    this.historyBtn.addEventListener("click", () => this.showHistory());

    this.newChatBtn = btnRow.createEl("button", { cls: "cx-new-chat-btn" });
    this.newChatBtn.title = "New Chat";
    this.newChatBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>`;
    this.newChatBtn.addEventListener("click", () => this.handleNewChat());

    this.sendBtn = btnRow.createEl("button", { cls: "cx-send-btn" });
    this.sendBtn.title = "Send message";
    this.sendBtn.setAttribute("aria-label", "Send message");
    this.sendBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>`;
    this.sendBtn.addEventListener("click", () => this.handleSend());

    this.cancelBtn = btnRow.createEl("button", { cls: "cx-cancel-btn" });
    this.cancelBtn.title = "Stop generation";
    this.cancelBtn.setAttribute("aria-label", "Stop generation");
    this.cancelBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect></svg>`;
    this.cancelBtn.style.display = "none";
    this.cancelBtn.addEventListener("click", () => this.handleCancel());

    // Event listeners
    this.inputEl.addEventListener("input", () => this.handleInputChange());
    this.inputEl.addEventListener("keydown", (e) => this.handleInputKeydown(e));
    this.inputEl.addEventListener("paste", (e) => this.handlePaste(e));
    this.inputEl.addEventListener("drop", (e) => this.handleDrop(e));
    this.inputEl.addEventListener("dragover", (e) => e.preventDefault());
    this.registerDomEvent(this.chatEl, "mouseup", () => this.deferChatQuoteSelection());
    this.registerDomEvent(this.chatEl, "keyup", () => this.deferChatQuoteSelection());
    this.registerDomEvent(this.chatEl, "scroll", () => this.hideQuotePopover());
    this.registerDomEvent(this.containerEl.ownerDocument, "selectionchange", () => {
      this.pollEditorSelection();
      this.deferChatQuoteSelection(80);
    });
    this.registerDomEvent(document, "click", () => this.closeOptionMenus());
    this.registerDomEvent(document, "mousedown", (evt) => {
      const target = evt.target as Node | null;
      if (target && this.quotePopoverEl?.contains(target)) return;
      this.hideQuotePopover();
    });

    // Auto-resize
    this.inputEl.addEventListener("input", () => this.autoResizeInput());
    this.registerDomEvent(this.inputEl, "contextmenu", (evt) => {
      if (!Platform.isMacOS) return;
      evt.preventDefault();
      this.showInputContextMenu(evt);
    });

    // Selection polling
    this.selectionInterval = setInterval(() => this.pollEditorSelection(), SELECTION_POLL_MS);

    // Restore latest conversation unless this leaf was explicitly opened as a fresh chat.
    if (!this.skipInitialRestore) {
      const conversations = this.plugin.historyStore.getConversations();
      if (conversations.length > 0) {
        this.restoreConversation(conversations[0]);
      }
    }
  }

  async onClose(): Promise<void> {
    if (this.isRewinding) this.messageVersion++;
    // Closing the pane stops its reply; the partial answer is still saved to history.
    if (this.isStreaming) killCodexProcess(this);
    if (this.selectionInterval) clearInterval(this.selectionInterval);
    if (this.quoteSelectionTimer) {
      window.clearTimeout(this.quoteSelectionTimer);
      this.quoteSelectionTimer = null;
    }
    if (this.continuityCaptureOpen && this.continuityCaptureCancelPath) {
      this.continuityCaptureCancelled = true;
      try {
        require("fs").writeFileSync(this.continuityCaptureCancelPath, "cancel");
      } catch {}
    }
    this.hideQuotePopover();
    this.quotePopoverEl?.remove();
    this.plugin.historyStore.flushNow();
  }

  private showInputContextMenu(evt: MouseEvent): void {
    const input = this.inputEl;
    const hasSelection = input.selectionStart !== input.selectionEnd;
    const menu = new Menu().setUseNativeMenu(true);

    menu.addItem((item) => {
      item
        .setTitle("Import from iPhone…")
        .setIcon("smartphone")
        .onClick(() => this.startContinuityCapture());
    });
    menu.addSeparator();
    menu.addItem((item) => {
      item
        .setTitle("Cut")
        .setDisabled(!hasSelection)
        .onClick(() => {
          input.focus();
          document.execCommand("cut");
        });
    });
    menu.addItem((item) => {
      item
        .setTitle("Copy")
        .setDisabled(!hasSelection)
        .onClick(() => {
          input.focus();
          document.execCommand("copy");
        });
    });
    menu.addItem((item) => {
      item
        .setTitle("Paste")
        .onClick(() => void this.pasteFromSystemClipboard(false));
    });
    menu.addItem((item) => {
      item
        .setTitle("Paste as Text")
        .onClick(() => void this.pasteFromSystemClipboard(true));
    });
    menu.addItem((item) => {
      item
        .setTitle("Select All")
        .onClick(() => {
          input.focus();
          input.select();
        });
    });
    menu.showAtMouseEvent(evt);
  }

  private async pasteFromSystemClipboard(plainTextOnly: boolean): Promise<void> {
    try {
      const clipboard = navigator.clipboard as any;
      if (!plainTextOnly && typeof clipboard.read === "function") {
        const items: any[] = await clipboard.read();
        for (const item of items) {
          const imageType = (item.types as string[]).find((type) => type.startsWith("image/"));
          if (!imageType) continue;
          const blob: Blob = await item.getType(imageType);
          const extension = imageType === "image/jpeg" ? ".jpg" : `.${imageType.split("/")[1] || "png"}`;
          const image = new File([blob], `clipboard${extension}`, { type: imageType });
          await this.saveImageBlobAsAttachment(image);
          this.inputEl.focus();
          return;
        }
      }

      const text = await clipboard.readText();
      const input = this.inputEl;
      const start = input.selectionStart;
      const end = input.selectionEnd;
      input.setRangeText(text, start, end, "end");
      input.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        inputType: "insertFromPaste",
        data: text,
      }));
      this.inputEl.focus();
    } catch (error) {
      new Notice(`Couldn't read the clipboard: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private startContinuityCapture(): void {
    if (!Platform.isMacOS) {
      new Notice("Import from iPhone is available on macOS.");
      return;
    }
    if (this.continuityCaptureOpen) return;

    const fs = require("fs");
    const path = require("path");
    const { spawn } = require("child_process");
    const vaultBase = (this.app.vault.adapter as any).basePath;
    if (!vaultBase) {
      new Notice("Could not locate the vault folder for iPhone import.");
      return;
    }

    const pluginDir = path.join(
      vaultBase,
      this.plugin.manifest.dir || `.obsidian/plugins/${this.plugin.manifest.id}`,
    );
    const helperBundlePath = path.join(
      pluginDir,
      "native",
      "build",
      "CodexRendererContinuity.app",
    );
    const helperExecutablePath = path.join(
      helperBundlePath,
      "Contents",
      "MacOS",
      "CodexRendererContinuity",
    );
    if (!fs.existsSync(helperExecutablePath)) {
      new Notice("The iPhone import helper isn't built yet. Run `npm run build` in the Codex Renderer plugin folder, then reload Obsidian.");
      return;
    }

    const attachmentsDir = this.getAttachmentsDir();
    try {
      fs.mkdirSync(attachmentsDir, { recursive: true });
    } catch (error) {
      new Notice(`Couldn't prepare the attachment folder: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    const { randomUUID } = require("crypto");
    const operationID = randomUUID();
    const resultPath = path.join(attachmentsDir, `.iphone-import-${operationID}.json`);
    const cancelPath = path.join(attachmentsDir, `.iphone-import-${operationID}.cancel`);
    let stderr = "";
    this.continuityCaptureOpen = true;
    this.continuityCaptureCancelled = false;
    this.continuityCaptureCancelPath = cancelPath;
    const cleanupResultFiles = () => {
      try { fs.rmSync(resultPath, { force: true }); } catch {}
      try { fs.rmSync(cancelPath, { force: true }); } catch {}
    };
    const child = spawn("/usr/bin/open", [
      "-nW",
      "-a",
      helperBundlePath,
      "--args",
      "--output-dir",
      attachmentsDir,
      "--result-file",
      resultPath,
      "--cancel-file",
      cancelPath,
    ], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.continuityCaptureProcess = child;
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => { stderr += chunk; });
    child.on("error", (error: Error) => {
      this.continuityCaptureOpen = false;
      this.continuityCaptureProcess = null;
      this.continuityCaptureCancelPath = null;
      cleanupResultFiles();
      if (!this.continuityCaptureCancelled) {
        new Notice(`Couldn't open the iPhone import window: ${error.message}`);
      }
    });
    child.on("close", (code: number | null) => {
      if (this.continuityCaptureProcess !== child) return;
      this.continuityCaptureOpen = false;
      this.continuityCaptureProcess = null;
      this.continuityCaptureCancelPath = null;
      try {
        if (code !== 0) {
          if (!this.continuityCaptureCancelled) {
            new Notice(`The iPhone import window couldn't be opened${stderr.trim() ? `: ${stderr.trim()}` : "."}`);
          }
          return;
        }

        if (!fs.existsSync(resultPath)) {
          if (!this.continuityCaptureCancelled) {
            new Notice("The iPhone import window closed without returning an image.");
          }
          return;
        }
        const result = JSON.parse(fs.readFileSync(resultPath, "utf8")) as {
          status?: string;
          message?: string;
          path?: string;
          paths?: string[];
        };
        if (result.status === "cancelled" || this.continuityCaptureCancelled) return;
        if (result.status === "error") {
          new Notice(`Couldn't import from iPhone: ${result.message || "Unknown error."}`);
          return;
        }
        const importedPaths = result.paths || (result.path ? [result.path] : []);
        if (result.status !== "success" || importedPaths.length === 0) {
          new Notice("The iPhone import finished without an image.");
          return;
        }
        void this.addContinuityImages(importedPaths);
      } catch (error) {
        new Notice(`Couldn't read the iPhone import result: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        cleanupResultFiles();
      }
    });
  }

  private async addContinuityImages(importedPaths: string[]): Promise<void> {
    const fs = require("fs");
    const path = require("path");
    const attachmentsDir = path.resolve(this.getAttachmentsDir());
    let added = 0;

    for (const importedPath of importedPaths) {
      const absolutePath = path.resolve(importedPath);
      const relativePath = path.relative(attachmentsDir, absolutePath);
      if (
        !relativePath ||
        relativePath === ".." ||
        relativePath.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativePath)
      ) {
        new Notice("The iPhone import helper returned a file outside the attachment folder.");
        continue;
      }
      if (!fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) continue;
      if (!isImageFilePath(absolutePath)) {
        new Notice(`This iPhone import isn't an image that Codex can attach: ${path.basename(absolutePath)}`);
        continue;
      }
      if (this.chips.some((chip) => chip.type === "image" && chip.sourcePath === absolutePath)) continue;

      const extension = path.extname(absolutePath).toLowerCase();
      const mime = extension === ".jpg" || extension === ".jpeg"
        ? "image/jpeg"
        : extension === ".png"
          ? "image/png"
          : `image/${extension.slice(1)}`;
      const thumbnail = await this.generateThumbnail(absolutePath, mime);
      let sizeBytes = 0;
      try {
        sizeBytes = fs.statSync(absolutePath).size;
      } catch {}
      this.addChip({
        type: "image",
        label: path.basename(absolutePath),
        data: "",
        sourcePath: absolutePath,
        mime,
        sizeBytes,
        thumbnail,
      });
      added++;
    }

    if (added > 0) {
      this.inputEl.focus();
      new Notice(added === 1 ? "iPhone image added to the message." : `${added} iPhone images added to the message.`);
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Input handling                                                    */
  /* ------------------------------------------------------------------ */

  private autoResizeInput(): void {
    this.inputEl.style.height = "auto";
    const h = Math.min(Math.max(this.inputEl.scrollHeight, 36), 220);
    this.inputEl.style.height = h + "px";
  }

  private handleInputChange(): void {
    const val = this.inputEl.value;
    const pos = this.inputEl.selectionStart;
    const before = val.slice(0, pos);
    const match = before.match(/(^|\s)@([^\s@]*)$/);

    if (match) {
      this.mentionQuery = match[2];
      this.mentionActive = true;
      this.mentionIndex = 0;
      this.updateMentionDropdown();
    } else {
      this.closeMentionDropdown();
    }
  }

  private updateMentionDropdown(): void {
    const vault = this.app.vault;
    const files = vault.getFiles().map((f) => ({
      path: f.path,
      name: f.name,
      extension: f.extension,
    }));

    this.mentionResults = getSupportedFiles(files, this.mentionQuery).slice(0, 15);

    if (this.mentionResults.length === 0) {
      this.closeMentionDropdown();
      return;
    }

    this.mentionDropdown.empty();
    this.setMentionDropdownVisible(true);

    for (let i = 0; i < this.mentionResults.length; i++) {
      const f = this.mentionResults[i];
      const item = this.mentionDropdown.createDiv({ cls: "cx-mention-item" });
      if (i === this.mentionIndex) item.addClass("is-selected");

      const badge = item.createEl("span", { cls: "cx-mention-badge", text: fileTypeBadge(f.extension) });
      item.createEl("span", { text: f.path, cls: "cx-mention-path" });

      item.addEventListener("click", () => this.selectMention(i));
    }
  }

  private closeMentionDropdown(): void {
    this.mentionActive = false;
    this.setMentionDropdownVisible(false);
    this.mentionDropdown.empty();
  }

  private setMentionDropdownVisible(visible: boolean): void {
    this.mentionDropdown.style.display = visible ? "block" : "none";
    this.wrapperEl.classList.toggle("is-mention-open", visible);
  }

  private selectMention(index: number): void {
    const file = this.mentionResults[index];
    if (!file) return;

    const val = this.inputEl.value;
    const pos = this.inputEl.selectionStart;
    const before = val.slice(0, pos);
    const after = val.slice(pos);
    const newBefore = before.replace(/@([^\s@]*)$/, file.path + " ");
    this.inputEl.value = newBefore + after;
    this.inputEl.selectionStart = this.inputEl.selectionEnd = newBefore.length;
    this.closeMentionDropdown();

    // Add chip
    if (isImageFilePath(file.path)) {
      this.addChip({
        type: "image",
        label: file.name,
        data: "",
        sourcePath: file.path,
        mime: `image/${file.extension}`,
      });
    } else {
      this.addChip({
        type: "file",
        label: file.name,
        data: "",
        sourcePath: file.path,
      });
    }
  }

  private handleInputKeydown(evt: KeyboardEvent): void {
    if (isImeCompositionEvent(evt)) return;
    if (this.mentionActive) {
      if (evt.key === "ArrowDown") {
        evt.preventDefault();
        this.mentionIndex = Math.min(this.mentionIndex + 1, this.mentionResults.length - 1);
        this.updateMentionDropdown();
        return;
      }
      if (evt.key === "ArrowUp") {
        evt.preventDefault();
        this.mentionIndex = Math.max(this.mentionIndex - 1, 0);
        this.updateMentionDropdown();
        return;
      }
      if (evt.key === "Enter" || evt.key === "Tab") {
        evt.preventDefault();
        this.selectMention(this.mentionIndex);
        return;
      }
      if (evt.key === "Escape") {
        this.closeMentionDropdown();
        return;
      }
    }

    // Send on Enter (without Shift)
    if (evt.key === "Enter" && !evt.shiftKey) {
      evt.preventDefault();
      if (this.isStreaming) return;
      this.handleSend();
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Selection polling                                                 */
  /* ------------------------------------------------------------------ */

  private discardSelectionFromChangedView(): void {
    const selection = this.preservedSelection;
    if (selection && (selection.view.getMode() !== selection.mode ||
        selection.view.file?.path !== selection.path)) {
      this.preservedSelection = null;
      this.renderChips();
    }
  }

  private pollEditorSelection(): void {
    this.discardSelectionFromChangedView();
    const leaf = this.app.workspace.activeLeaf;
    if (!leaf?.view) return;
    const view = leaf.view;

    if (view instanceof MarkdownView) {
      if (!view.file) return;
      const mode = view.getMode();
      let selection: string;
      let lines: string | undefined;
      if (mode === "preview") {
        const preview = view.previewMode.containerEl;
        const domSel = preview.ownerDocument.getSelection();
        if (!domSel || domSel.isCollapsed ||
            !isSelectionInsideContainer(preview, domSel.anchorNode, domSel.focusNode)) return;
        selection = domSel.toString();
      } else {
        selection = view.editor.getSelection();
        if (!selection.trim()) return;
        const from = view.editor.getCursor("from");
        const to = view.editor.getCursor("to");
        lines = `${from.line + 1}-${to.line + 1}`;
      }
      if (!selection.trim()) return;

      const previous = this.preservedSelection;
      if (previous?.view !== view || previous.mode !== mode ||
          previous.text !== selection || previous.path !== view.file.path || previous.lines !== lines) {
        this.preservedSelection = { text: selection, path: view.file.path, lines, view, mode };
        this.preservedPdfSelection = null;
        this.renderChips();
      }
      return;
    }

    // PDF viewer DOM selection
    const pdfView = view as typeof view & { file?: TFile; contentEl?: HTMLElement };
    if (pdfView.file?.extension === "pdf") {
      const domSel = window.getSelection();
      if (!domSel) return;
      const selText = domSel.toString().trim();
      if (selText.length > 0) {
        const leafContainer = pdfView.containerEl || pdfView.contentEl;
        if (!isSelectionInsideContainer(leafContainer, domSel.anchorNode, domSel.focusNode)) return;
        this.preservedSelection = null;

        if (!this.preservedPdfSelection ||
            this.preservedPdfSelection.text !== selText ||
            this.preservedPdfSelection.path !== pdfView.file.path) {
          this.preservedPdfSelection = {
            text: selText,
            path: pdfView.file.path,
            page: "unknown",
          };
          this.renderChips();
        }
        return;
      }
    }
  }

  private deferChatQuoteSelection(delayMs = 0): void {
    if (this.quoteSelectionTimer) {
      window.clearTimeout(this.quoteSelectionTimer);
      this.quoteSelectionTimer = null;
    }
    this.quoteSelectionTimer = window.setTimeout(() => {
      this.quoteSelectionTimer = null;
      this.updateChatQuoteSelection();
    }, delayMs);
  }

  private updateChatQuoteSelection(): void {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      this.hideQuotePopover();
      return;
    }

    const range = selection.getRangeAt(0);

    if (!isSelectionInsideContainer(this.chatEl, range.startContainer, range.endContainer)) {
      this.hideQuotePopover();
      return;
    }

    const content = this.selectedMessageContent(range);
    if (!content) {
      this.hideQuotePopover();
      return;
    }

    const mathElements = this.intersectedMathElements(range, content);
    const selectedText = this.selectedQuoteText(selection, range, mathElements);
    if (!selectedText) {
      this.hideQuotePopover();
      return;
    }

    const messageWrapper = content.closest(".cx-message-user, .cx-message-assistant") as HTMLElement | null;
    if (!messageWrapper) {
      this.hideQuotePopover();
      return;
    }

    const rect = this.selectionViewportRect(range, mathElements);
    if (!rect) {
      this.hideQuotePopover();
      return;
    }

    const role = messageWrapper.dataset.messageRole === "user" ? "user" : "assistant";
    const timestamp = messageWrapper.dataset.messageTimestamp || String(Date.now());
    const roleLabel = role === "user" ? "You" : "Codex";
    const wordCount = this.quoteWordCount(selectedText);

    this.pendingQuote = {
      type: "message-quote",
      label: `Quote from ${roleLabel} · ${wordCount} words`,
      data: selectedText,
      sourcePath: `chat://current-session/${role}/${timestamp}`,
    };

    this.showQuotePopover(rect);
  }

  private intersectedMathElements(range: Range, content: HTMLElement): HTMLElement[] {
    return Array.from(
      content.querySelectorAll<HTMLElement>(".math[data-cx-math-source]"),
    ).filter((math) => {
      try {
        return range.intersectsNode(math);
      } catch {
        return false;
      }
    });
  }

  private selectedQuoteText(
    selection: Selection,
    range: Range,
    mathElements: HTMLElement[],
  ): string {
    const nativeText = selection.toString().trim();
    if (mathElements.length === 0) return nativeText;

    const fragment = range.cloneContents();
    const clonedMath = Array.from(
      fragment.querySelectorAll<HTMLElement>(".math[data-cx-math-source]"),
    );
    for (const math of clonedMath) {
      math.replaceWith(document.createTextNode(math.dataset.cxMathSource || ""));
    }

    const reconstructed = (fragment.textContent || "").trim();
    if (clonedMath.length > 0 && reconstructed) return reconstructed;

    const mathSources = mathElements
      .map((math) => math.dataset.cxMathSource || "")
      .filter(Boolean);
    if (mathSources.length === 0) return nativeText;
    if (!nativeText) return mathSources.join("\n");
    return `${nativeText}\n${mathSources.join("\n")}`;
  }

  private selectedMessageContent(range: Range): HTMLElement | null {
    const intersectedContents = Array.from(
      this.chatEl.querySelectorAll<HTMLElement>(".cx-message-content"),
    ).filter((content) => {
      try {
        return range.intersectsNode(content);
      } catch {
        return false;
      }
    });

    if (intersectedContents.length === 1) return intersectedContents[0];
    if (intersectedContents.length > 1) return null;

    const directContents = [
      this.closestMessageContent(range.startContainer),
      this.closestMessageContent(range.endContainer),
      this.closestMessageContent(range.commonAncestorContainer),
    ].filter((el): el is HTMLElement => !!el);

    const uniqueDirectContents = Array.from(new Set(directContents));
    return uniqueDirectContents.length === 1 ? uniqueDirectContents[0] : null;
  }

  private closestMessageContent(node: Node | null): HTMLElement | null {
    if (!node) return null;
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return null;
    const content = el.closest(".cx-message-content") as HTMLElement | null;
    if (!content || !this.chatEl.contains(content)) return null;
    return content;
  }

  private selectionViewportRect(range: Range, mathElements: HTMLElement[] = []): DOMRect | null {
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return rect;

    const firstRect = Array.from(range.getClientRects()).find((r) => r.width > 0 || r.height > 0);
    if (firstRect) return firstRect;

    const mathRect = mathElements
      .map((math) => math.getBoundingClientRect())
      .find((candidate) => candidate.width > 0 || candidate.height > 0);
    return mathRect || null;
  }

  private showQuotePopover(selectionRect: DOMRect): void {
    if (!this.quotePopoverEl) return;
    this.quotePopoverEl.style.display = "inline-flex";

    const popoverRect = this.quotePopoverEl.getBoundingClientRect();
    const popoverWidth = popoverRect.width || 72;
    const popoverHeight = popoverRect.height || 32;
    const margin = 10;

    const preferredLeft = selectionRect.left + selectionRect.width / 2 - popoverWidth / 2;
    const left = Math.min(
      window.innerWidth - popoverWidth - margin,
      Math.max(margin, preferredLeft),
    );

    let top = selectionRect.top - popoverHeight - 8;
    if (top < margin) {
      top = Math.min(window.innerHeight - popoverHeight - margin, selectionRect.bottom + 8);
    }

    this.quotePopoverEl.style.left = `${left}px`;
    this.quotePopoverEl.style.top = `${Math.max(margin, top)}px`;
  }

  private hideQuotePopover(): void {
    this.pendingQuote = null;
    if (this.quotePopoverEl) {
      this.quotePopoverEl.style.display = "none";
    }
  }

  private acceptPendingQuote(): void {
    if (!this.pendingQuote) return;
    this.addChip(this.pendingQuote);
    this.hideQuotePopover();
    window.getSelection()?.removeAllRanges();
    this.inputEl.focus();
  }

  private quoteWordCount(text: string): number {
    const expandedCjk = text.replace(/[\u3400-\u9fff]/g, " $& ");
    return expandedCjk.trim().split(/\s+/).filter(Boolean).length;
  }

  private quoteRoleLabelFromSource(sourcePath: string): string {
    return sourcePath.includes("/user/") ? "You" : "Codex";
  }

  /* ------------------------------------------------------------------ */
  /*  Chip management                                                   */
  /* ------------------------------------------------------------------ */

  private addChip(chip: ContextChip): void {
    this.chips.push(chip);
    this.renderChips();
  }

  private removeChip(chip: ContextChip): void {
    if (chip.type === "selection") {
      this.preservedSelection = null;
    } else if (chip.type === "pdf-selection") {
      this.preservedPdfSelection = null;
    } else {
      const idx = this.chips.indexOf(chip);
      if (idx >= 0) this.chips.splice(idx, 1);
    }
    this.renderChips();
  }

  private renderChips(): void {
    this.chipsEl.empty();
    
    const allChips: ContextChip[] = [];
    if (this.preservedSelection) {
      const lineCount = this.preservedSelection.text.split("\n").length;
      allChips.push({
        type: "selection",
        label: `${lineCount} lines · ${this.preservedSelection.path}`,
        data: this.preservedSelection.text,
        sourcePath: this.preservedSelection.path,
        lines: this.preservedSelection.lines,
      });
    }
    if (this.preservedPdfSelection) {
      const ps = this.preservedPdfSelection;
      const wordCount = ps.text.split(/\s+/).length;
      allChips.push({
        type: "pdf-selection",
        label: `PDF ${wordCount} words · ${ps.path}`,
        data: ps.text,
        sourcePath: ps.path,
        lines: ps.page,
      });
    }
    allChips.push(...this.chips);

    if (allChips.length === 0) {
      this.chipsEl.style.display = "none";
      return;
    }
    this.chipsEl.style.display = "flex";

    for (let i = 0; i < allChips.length; i++) {
      const chip = allChips[i];
      const el = this.chipsEl.createDiv({ cls: "cx-chip" });

      if (chip.type === "image") {
        if (chip.thumbnail) {
          const thumb = el.createEl("img", { cls: "cx-chip-thumbnail" });
          thumb.src = chip.thumbnail;
        }
        el.createEl("span", { cls: "cx-chip-badge", text: "IMG" });
      } else if (chip.type === "file") {
        const ext = chip.sourcePath.split(".").pop() || "";
        el.createEl("span", { cls: "cx-chip-badge", text: fileTypeBadge(ext) });
      } else if (chip.type === "selection") {
        el.createEl("span", { cls: "cx-chip-badge", text: "SEL" });
      } else if (chip.type === "pdf-selection") {
        el.createEl("span", { cls: "cx-chip-badge", text: "PDF" });
      } else if (chip.type === "message-quote") {
        el.createEl("span", { cls: "cx-chip-badge", text: "QUOTE" });
      }

      el.createEl("span", { text: chip.label || chip.sourcePath, cls: "cx-chip-label" });

      const removeBtn = el.createEl("button", { cls: "cx-chip-remove" });
      removeBtn.addEventListener("click", () => this.removeChip(chip));
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Paste & drop                                                      */
  /* ------------------------------------------------------------------ */

  private async handlePaste(evt: ClipboardEvent): Promise<void> {
    if (this.isRewinding) return;
    const items = evt.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith("image/")) {
        evt.preventDefault();
        const file = item.getAsFile();
        if (file) {
          await this.saveImageBlobAsAttachment(file);
        }
      }
    }
  }

  private async handleDrop(evt: DragEvent): Promise<void> {
    if (this.isRewinding) return;
    const files = evt.dataTransfer?.files;
    if (!files) return;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith("image/")) {
        evt.preventDefault();
        await this.saveImageBlobAsAttachment(file);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Send / Cancel                                                     */
  /* ------------------------------------------------------------------ */

  private async handleSend(): Promise<void> {
    if (this.isStreaming || this.isRewinding) return;
    this.discardSelectionFromChangedView();
    this.hideQuotePopover();
    const rawText = this.inputEl.value.trim();
    const hasImages = this.chips.some(c => c.type === "image");
    if (!rawText && !hasImages) return;

    const selectedValue = this.modelSelect.value || this.plugin.settings.selectedModel;
    const deepSeekRoute = parseDeepSeekModelValue(selectedValue);
    const directDeepSeek = !this.deepSeek && deepSeekRoute !== null;
    const usesDeepSeek = this.deepSeek || directDeepSeek;
    const deepSeekCatalog = this.deepSeekCatalog();
    const deepSeekEntry = deepSeekRoute
      ? findDeepSeekModel(deepSeekCatalog, deepSeekRoute.provider, deepSeekRoute.model)
      : undefined;
    if (usesDeepSeek && hasImages && deepSeekEntry && !deepSeekEntry.inputModalities.includes("image")) {
      new Notice(`${deepSeekEntry.displayName} can only read text. Switch to an image-capable DeepSeek model or remove the image, then send again.`, 9000);
      return;
    }

    // Lock the conversation before asynchronous context reads begin.
    this.isStreaming = true;
    this.setStreamingUI(true);

    const { prompt: promptToSend, displayContent } = getImageOnlyPromptAndDisplay(hasImages, rawText);

    // Build context chips from selection
    const allChips: ContextChip[] = [];
    if (this.preservedSelection) {
      const lineCount = this.preservedSelection.text.split("\n").length;
      allChips.push({
        type: "selection",
        label: `${lineCount} lines · ${this.preservedSelection.path}`,
        data: this.preservedSelection.text,
        sourcePath: this.preservedSelection.path,
        lines: this.preservedSelection.lines,
      });
    }
    if (this.preservedPdfSelection) {
      const ps = this.preservedPdfSelection;
      const wordCount = ps.text.split(/\s+/).length;
      allChips.push({
        type: "pdf-selection",
        label: `PDF ${wordCount} words · ${ps.path}`,
        data: ps.text,
        sourcePath: ps.path,
        lines: ps.page,
      });
    }
    allChips.push(...this.chips);

    // Auto-detect @paths in text
    const mentionedPaths = extractMentionedPaths(rawText);
    for (const p of mentionedPaths) {
      const alreadyChip = allChips.some((c) => c.sourcePath === p);
      if (alreadyChip) continue;

      if (isImageFilePath(p)) {
        const ext = p.split(".").pop() || "";
        const absPath = this.resolveImagePath(p);
        let sizeBytes = 0;
        try {
          const fs = require("fs");
          if (fs.existsSync(absPath)) {
            sizeBytes = fs.statSync(absPath).size;
          }
        } catch {}
        allChips.push({
          type: "image",
          label: p.split("/").pop() || p,
          data: "",
          sourcePath: absPath,
          mime: `image/${ext}`,
          sizeBytes: sizeBytes,
        });
      } else {
        try {
          const file = this.app.vault.getAbstractFileByPath(p);
          if (file instanceof TFile) {
            const content = await this.app.vault.read(file);
            allChips.push({
              type: "file",
              label: file.name,
              data: content.slice(0, this.plugin.settings.maxFileContextChars),
              sourcePath: p,
            });
          }
        } catch {
          // skip unreadable files
        }
      }
    }

    // Load file content for file chips that don't have data yet
    for (const chip of allChips) {
      if ((chip.type === "file" || chip.type === "image") && !chip.data) {
        try {
          const file = this.app.vault.getAbstractFileByPath(chip.sourcePath);
          if (file instanceof TFile && !isImageFilePath(chip.sourcePath)) {
            const content = await this.app.vault.read(file);
            chip.data = content.slice(0, this.plugin.settings.maxFileContextChars);
          }
        } catch {
          // use empty data
        }
      }
    }

    // Build the prompt
    const contextXml = buildContextPrompt(allChips, this.plugin.settings.maxFileContextChars, this.plugin.settings.maxTotalContextChars);
    const fullPrompt = contextXml ? `${contextXml}\n\n${promptToSend}` : promptToSend;

    // Add user message to UI
    const userMsg: ChatMessage = {
      role: "user",
      content: fullPrompt,
      displayContent: displayContent,
      composerText: rawText,
      timestamp: Date.now(),
      sendStatus: "pending",
      contextAttachments: cloneMessage(allChips),
    };
    this.messages.push(userMsg);
    const userWrapper = this.appendMessageEl(userMsg, this.messages.length - 1);

    // Clear input and chips
    const originalChips = cloneMessage(this.chips);
    const originalSelection = this.preservedSelection;
    const originalPdfSelection = this.preservedPdfSelection;
    this.inputEl.value = "";
    this.autoResizeInput();
    this.chips = [];
    this.preservedSelection = null;
    this.preservedPdfSelection = null;
    this.renderChips();

    // Add placeholder assistant message
    const assistantMsg: ChatMessage = {
      role: "assistant",
      content: "",
      displayContent: "",
      timestamp: Date.now(),
      sendStatus: "pending",
      contextAttachments: [],
    };
    this.messages.push(assistantMsg);
    const assistantIdx = this.messages.length - 1;
    const assistantWrapper = this.appendMessageEl(assistantMsg, assistantIdx);
    const assistantContent = this.getMessageContentEl(assistantWrapper);
    this.scrollToBottom();

    // Prepare image paths for -i flag
    const imagePaths = allChips
      .filter((c) => c.type === "image" && c.sourcePath)
      .map((c) => this.resolveImagePath(c.sourcePath));
    let deepSeekImagePaths = imagePaths;
    let cleanupPreparedImages: () => void = () => {};
    if (imagePaths.length > 0 && (usesDeepSeek || this.plugin.settings.deepSeekFallback)) {
      this.showStatus("Preparing images…");
      const prepared = await this.prepareDeepSeekImagePaths(imagePaths);
      deepSeekImagePaths = prepared.paths;
      cleanupPreparedImages = prepared.cleanup;
    }

    // Start streaming
    this.isStreaming = true;
    this.setStreamingUI(true);
    this.showStatus("Thinking…");
    this.inputEl.focus();
    this.scrollToBottom();

    // Resolve vault root
    const vaultRoot = (this.app.vault.adapter as any).basePath || "";

    const deepSeekEffort = usesDeepSeek
      ? (this.effortSelect.value || this.plugin.settings.deepSeekEffort || DEFAULT_DEEPSEEK_EFFORT)
      : (this.plugin.settings.deepSeekEffort || DEFAULT_DEEPSEEK_EFFORT);
    const fallbackProvider = this.plugin.settings.deepSeekProvider || DEEPSEEK_ACCOUNT_PROVIDER;
    const fallbackModel = this.plugin.settings.deepSeekModel || DEFAULT_DEEPSEEK_MODEL;
    const fallbackEntry = findDeepSeekModel(deepSeekCatalog, fallbackProvider, fallbackModel);

    const bridgeSettings: CodexBridgeSettings = {
      codexCliPath: this.plugin.settings.codexCliPath,
      modelPresets: this.plugin.settings.modelPresets,
      selectedModel: usesDeepSeek ? "" : selectedValue,
      reasoningEffort: usesDeepSeek ? deepSeekEffort : this.effortSelect.value,
      webSearchMode: this.plugin.settings.webSearchMode,
      sandboxMode: this.plugin.settings.sandboxMode,
      approvalPolicy: this.plugin.settings.approvalPolicy,
      requestTimeoutMinutes: this.plugin.settings.requestTimeoutMinutes,
      deepSeekFallback: this.plugin.settings.deepSeekFallback,
      deepSeekHarnessPath: DEEPSEEK_HARNESS_PATH,
      deepSeekProvider: deepSeekRoute?.provider || fallbackProvider,
      deepSeekModel: deepSeekEntry?.model || deepSeekRoute?.model || fallbackModel,
      deepSeekModelLabel: deepSeekEntry?.displayName || fallbackEntry?.displayName || deepSeekRoute?.model || fallbackModel,
      deepSeekEffort,
    };

    let accumulatedText = "";
    let hadError = false;
    let busyMessage: string | null = null;
    const version = ++this.messageVersion;
    const originalSessionId = this.sessionId;

    try {
      const stream = sendPrompt(bridgeSettings, {
        prompt: fullPrompt,
        sessionId: originalSessionId || undefined,
        deepSeekSession: this.deepSeek,
        directDeepSeek,
        fallbackPrompt: () => buildHarnessHandoff(this.messages.slice(0, assistantIdx - 1), fullPrompt),
        imagePaths,
        deepSeekImagePaths,
        owner: this,
      }, vaultRoot);

      for await (const evt of stream) {
        if (this.messageVersion !== version) break; // new chat started

        switch (evt.type) {
          case "thread_started":
            if (evt.threadId) {
              this.sessionId = evt.threadId;
              if (evt.deepSeek) {
                const switched = !this.deepSeek;
                if (switched) {
                  this.fallbackSourceId = originalSessionId || undefined;
                  this.rewindSourceId = undefined;
                }
                this.deepSeek = true;
                assistantMsg.deepSeek = true;
                if (evt.deepSeekModel) {
                  const entry = findDeepSeekModel(
                    this.deepSeekCatalog(),
                    evt.deepSeekProvider || "",
                    evt.deepSeekModel,
                  );
                  assistantMsg.deepSeekModel = entry?.displayName || evt.deepSeekModel;
                }
                if (switched) {
                  this.updateModelDropdownOptions();
                  this.selectDeepSeekRoute(evt.deepSeekProvider, evt.deepSeekModel, evt.deepSeekEffort);
                }
                this.updateOptionButtonLabels();
              }
            }
            break;

          case "text":
            accumulatedText += evt.content;
            assistantMsg.content = accumulatedText;
            assistantMsg.displayContent = accumulatedText;
            this.renderAssistantMessage(assistantContent, accumulatedText, version);
            this.scrollToBottom();
            break;

          case "turn_completed":
            if (evt.usage) {
              assistantMsg.usage = {
                input_tokens: evt.usage.input_tokens,
                output_tokens: evt.usage.output_tokens,
              };
            }
            this.showStatus("");
            break;

          case "error":
            hadError = true;
            accumulatedText += `\n\n> ⚠️ ${evt.content}`;
            assistantMsg.content = accumulatedText;
            assistantMsg.displayContent = accumulatedText;
            this.renderAssistantMessage(assistantContent, accumulatedText, version);
            break;

          case "busy":
            busyMessage = evt.content;
            break;

          case "cancelled":
            assistantMsg.sendStatus = "cancelled";
            if (accumulatedText) {
              assistantMsg.displayContent = appendPartialWarning(accumulatedText);
              this.renderAssistantMessage(assistantContent, assistantMsg.displayContent, version);
            }
            break;

          case "status":
            this.showStatus(evt.content);
            break;

          case "done":
            break;
        }
      }

      // Classify final status
      if (busyMessage) {
        this.messages.splice(-2, 2);
        userWrapper.remove();
        assistantWrapper.remove();
        this.messageVersion++;
        const laterDraft = this.inputEl.value.trim();
        this.inputEl.value = laterDraft ? `${rawText}\n\n${laterDraft}` : rawText;
        this.autoResizeInput();
        this.chips = originalChips;
        this.preservedSelection = originalSelection;
        this.preservedPdfSelection = originalPdfSelection;
        this.renderChips();
        new Notice(busyMessage, 8000);
      } else if (assistantMsg.sendStatus === "cancelled") {
        // already handled
      } else if (hadError) {
        assistantMsg.sendStatus = "error";
        userMsg.sendStatus = "error";
      } else if (accumulatedText) {
        assistantMsg.sendStatus = "success";
      } else {
        assistantMsg.sendStatus = "no-result";
      }
      if (!busyMessage && !hadError) userMsg.sendStatus = "success";
    } catch (err) {
      assistantMsg.sendStatus = "process-error";
      userMsg.sendStatus = "process-error";
      const errMsg = err instanceof Error ? err.message : String(err);
      accumulatedText += `\n\n> ⚠️ Error: ${errMsg}`;
      assistantMsg.content = accumulatedText;
      assistantMsg.displayContent = accumulatedText;
      this.renderAssistantMessage(assistantContent, accumulatedText, version);
    } finally {
      cleanupPreparedImages();
      this.isStreaming = false;
      this.setStreamingUI(false);
      this.showStatus("");
      this.saveCurrentConversation();
      this.plugin.historyStore.flushNow();
    }
  }

  private handleCancel(): void {
    killCodexProcess(this);
    this.showStatus("Cancelling…");
  }

  private async handleRewind(index: number): Promise<void> {
    if (this.deepSeek) return;
    if (this.isStreaming || this.isRewinding || isCodexRunning(this)) {
      new Notice("Wait for Codex to finish before rewinding.");
      return;
    }
    const selected = this.messages[index];
    if (selected?.role !== "user") return;
    if (this.inputEl.value.trim() || this.chips.length || this.continuityCaptureOpen) {
      new Notice("Save, send, or clear your current draft before rewinding.");
      return;
    }
    const sourceId = this.sessionId;
    const version = this.messageVersion;
    const draft = getRewindDraft(selected);
    this.isRewinding = true;
    this.setStreamingUI(false);
    this.showStatus("Rewinding…");
    try {
      let forkId: string | null = null;
      if (sourceId) {
        forkId = await rewindConversation(
          this.plugin.settings.codexCliPath,
          (this.app.vault.adapter as any).basePath || "",
          sourceId, this.messages, index, this,
        );
      } else if (index !== 0) {
        throw new Error("This conversation has no saved Codex session to rewind.");
      }
      if (version !== this.messageVersion || sourceId !== this.sessionId) return;
      // Context-menu and native import callbacks may have added a draft while awaiting Codex.
      if (this.inputEl.value.trim() || this.chips.length) {
        new Notice("Your draft changed while rewinding. It has been kept; retry after clearing it.");
        return;
      }
      this.messageVersion++;
      this.messages = cloneMessage(this.messages.slice(0, index));
      this.sessionId = forkId;
      this.rewindSourceId = sourceId || undefined;
      this.chips = draft.chips;
      this.preservedSelection = null;
      this.preservedPdfSelection = null;
      this.hideQuotePopover();
      this.chatEl.empty();
      this.welcomeEl = this.chatEl.createDiv({ cls: "cx-welcome" });
      this.welcomeEl.style.display = "none";
      for (let i = 0; i < this.messages.length; i++) this.appendMessageEl(this.messages[i], i);
      this.inputEl.value = draft.text;
      this.autoResizeInput();
      this.renderChips();
      this.scrollToBottom();
      this.saveCurrentConversation();
      this.plugin.historyStore.flushNow();
      new Notice("Rewound. Edit your message and send again. The original conversation remains in History. File changes are kept.", 7000);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 8000);
    } finally {
      this.isRewinding = false;
      this.setStreamingUI(this.isStreaming);
      this.showStatus("");
      this.inputEl.focus();
    }
  }

  /* ------------------------------------------------------------------ */
  /*  New Chat                                                          */
  /* ------------------------------------------------------------------ */

  private handleNewChat(): void {
    if (this.isRewinding) return;
    if (this.isStreaming) {
      killCodexProcess(this);
    }
    this.messageVersion++;
    this.messages = [];
    this.chips = [];
    this.sessionId = null;
    this.deepSeek = false;
    this.fallbackSourceId = undefined;
    // Drop the previous chat's provider-bound value so New Chat follows the
    // composer's global choice again (Codex after an automatic fallback).
    this.modelSelect.value = "";
    this.updateModelDropdownOptions();
    this.updateOptionButtonLabels();
    this.rewindSourceId = undefined;
    this.preservedSelection = null;
    this.preservedPdfSelection = null;
    this.hideQuotePopover();
    this.chatEl.empty();
    this.welcomeEl = this.chatEl.createDiv({ cls: "cx-welcome" });
    this.welcomeEl.createEl("p", { text: "Welcome to Codex Renderer" });
    this.welcomeEl.createEl("p", {
      text: "Runs the official Codex CLI and DeepSeek Harness locally. Pick a ChatGPT or DeepSeek model below; no API keys needed.",
      cls: "cx-welcome-sub",
    });
    this.renderChips();
    this.showStatus("");
    this.isStreaming = false;
    this.setStreamingUI(false);
  }

  /* ------------------------------------------------------------------ */
  /*  History                                                           */
  /* ------------------------------------------------------------------ */

  private showHistory(): void {
    if (this.isRewinding) return;
    const conversations = this.plugin.historyStore.getConversations();
    const modal = new HistoryModal(
      this.app,
      conversations,
      (conv) => this.restoreConversation(conv),
      (conv) => this.deleteConversation(conv),
    );
    modal.open();
  }

  private restoreConversation(conv: Conversation): void {
    if (this.isRewinding) return;
    if (this.isStreaming) killCodexProcess(this);
    this.messageVersion++;
    this.messages = cloneMessage(conv.messages);
    this.sessionId = conv.sessionId;
    this.deepSeek = conv.deepSeek === true;
    this.fallbackSourceId = conv.fallbackSourceId;
    this.rewindSourceId = conv.rewindSourceId;
    this.chips = [];
    this.preservedSelection = null;
    this.preservedPdfSelection = null;
    this.hideQuotePopover();
    this.chatEl.empty();
    this.welcomeEl = this.chatEl.createDiv({ cls: "cx-welcome" });
    this.welcomeEl.style.display = "none";

    for (let i = 0; i < this.messages.length; i++) {
      this.appendMessageEl(this.messages[i], i);
    }
    this.renderChips();
    this.scrollToBottom();

    // Restore model and effort. DeepSeek conversations only offer DeepSeek
    // models; older saved chats may still carry a ChatGPT slug.
    this.updateModelDropdownOptions();
    const availableModels = Array.from(this.modelSelect.options).map((option) => option.value);
    const fallbackOrigin = this.deepSeek && Boolean(conv.fallbackSourceId);
    if (conv.lastModel && availableModels.includes(conv.lastModel)) {
      this.modelSelect.value = conv.lastModel;
      // A fallback chat keeps the user's ChatGPT choice for the next New Chat.
      if (!fallbackOrigin) this.plugin.settings.selectedModel = conv.lastModel;
    } else if (this.deepSeek) {
      this.modelSelect.value = this.defaultDeepSeekValue();
    }
    const restoredRoute = parseDeepSeekModelValue(this.modelSelect.value);
    if (restoredRoute) {
      this.plugin.settings.deepSeekProvider = restoredRoute.provider;
      this.plugin.settings.deepSeekModel = restoredRoute.model;
    }
    this.updateEffortDropdownOptions();
    const availableEfforts = Array.from(this.effortSelect.options).map((option) => option.value);
    if (conv.lastEffort && availableEfforts.includes(conv.lastEffort)) {
      this.effortSelect.value = conv.lastEffort;
    }
    if (this.isDeepSeekSelected()) this.plugin.settings.deepSeekEffort = this.effortSelect.value;
    else this.plugin.settings.reasoningEffort = this.effortSelect.value;
    this.plugin.saveSettings();
    this.renderModelMenu();
    this.renderEffortMenu();
    this.updateOptionButtonLabels();
    this.setStreamingUI(this.isStreaming);
  }

  private deleteConversation(conv: Conversation): void {
    const all = this.plugin.historyStore.getConversations();
    const filtered = all.filter((c) => c.sessionId !== conv.sessionId);
    this.plugin.historyStore.save(filtered);
    if (this.sessionId === conv.sessionId) {
      this.handleNewChat();
    }
  }

  private saveCurrentConversation(): void {
    if (this.messages.length === 0) return;
    if (!this.sessionId) return;

    const all = this.plugin.historyStore.getConversations();
    const existing = all.findIndex((c) => c.sessionId === this.sessionId);

    const conv: Conversation = {
      sessionId: this.sessionId,
      deepSeek: this.deepSeek || undefined,
      fallbackSourceId: this.fallbackSourceId,
      title: generateTitle(this.messages[0]?.displayContent || ""),
      createdAt: this.messages[0]?.timestamp || Date.now(),
      updatedAt: Date.now(),
      lastModel: this.modelSelect.value,
      lastModelLabel: this.modelSelect.selectedOptions[0]?.text.replace(/\s+·\s+text only$/, ""),
      lastEffort: this.effortSelect.value,
      rewindSourceId: this.rewindSourceId,
      messages: cloneMessage(this.messages),
    };

    if (existing >= 0) {
      all[existing] = conv;
    } else {
      all.unshift(conv);
      // Keep the original next to its new branch, including at the cache size limit.
      const sourceIndex = all.findIndex((entry) => entry.sessionId === (this.fallbackSourceId || this.rewindSourceId));
      if (sourceIndex > 1) all.splice(1, 0, all.splice(sourceIndex, 1)[0]);
    }

    // Trim to max
    while (all.length > MAX_CONVERSATIONS) all.pop();

    this.plugin.historyStore.save(all);
  }

  /* ------------------------------------------------------------------ */
  /*  DOM helpers                                                       */
  /* ------------------------------------------------------------------ */

  private appendMessageEl(msg: ChatMessage, index: number): HTMLDivElement {
    if (this.welcomeEl) this.welcomeEl.style.display = "none";

    const wrapper = this.chatEl.createDiv({
      cls: msg.role === "user" ? "cx-message-user" : "cx-message-assistant",
    });
    wrapper.dataset.messageRole = msg.role;
    wrapper.dataset.messageTimestamp = String(msg.timestamp || Date.now());

    if (msg.role === "user") {
      if (msg.contextAttachments && msg.contextAttachments.length > 0) {
        this.renderContextCards(wrapper, msg.contextAttachments);
      }
      const content = wrapper.createDiv({ cls: "cx-message-content" });
      content.setText(msg.displayContent);
      const rewindBtn = wrapper.createEl("button", { cls: "cx-rewind-btn", text: "Rewind & edit" });
      rewindBtn.title = "Return to before this message and edit it. The original chat and file changes are kept.";
      rewindBtn.setAttribute("aria-label", "Rewind to this message and edit");
      rewindBtn.disabled = this.isStreaming || this.isRewinding;
      if (this.deepSeek) rewindBtn.style.display = "none";
      rewindBtn.addEventListener("click", () => { void this.handleRewind(index); });
    } else {
      const content = wrapper.createDiv({ cls: "cx-message-content" });
      if (msg.displayContent) {
        this.renderAssistantMessage(content, msg.displayContent, this.messageVersion);
      }
    }

    return wrapper;
  }

  /** Point the composer at the exact DeepSeek route a fallback or switch used. */
  private selectDeepSeekRoute(provider?: string, model?: string, effort?: string): void {
    if (!this.modelSelect || !provider || !model) return;
    const value = encodeDeepSeekModel(provider, model);
    const available = Array.from(this.modelSelect.options).map((option) => option.value);
    if (available.includes(value)) this.modelSelect.value = value;
    this.plugin.settings.deepSeekProvider = provider;
    this.plugin.settings.deepSeekModel = model;
    this.updateEffortDropdownOptions();
    if (effort && Array.from(this.effortSelect.options).some((option) => option.value === effort)) {
      this.effortSelect.value = effort;
    }
    this.plugin.settings.deepSeekEffort = this.effortSelect.value;
    this.plugin.saveSettings();
  }

  private getMessageContentEl(wrapper: HTMLDivElement): HTMLDivElement {
    const existing = Array.from(wrapper.children).find((child): child is HTMLDivElement => {
      return child instanceof HTMLDivElement && child.classList.contains("cx-message-content");
    });
    if (existing) return existing;
    return wrapper.createDiv({ cls: "cx-message-content" });
  }

  private renderAssistantMessage(el: HTMLDivElement, md: string, version: number): void {
    const sourcePath = this.app.workspace.getActiveFile()?.path || "";
    enqueueRender(md, el, sourcePath, this.app, version);
  }

  private scrollToBottom(): void {
    requestAnimationFrame(() => {
      this.chatEl.scrollTop = this.chatEl.scrollHeight;
    });
  }

  private showStatus(text: string): void {
    if (text) {
      this.statusEl.setText(text);
      this.statusEl.style.display = "inline-flex";
    } else {
      this.statusEl.style.display = "none";
    }
  }

  private setStreamingUI(streaming: boolean): void {
    this.sendBtn.style.display = streaming ? "none" : "";
    this.cancelBtn.style.display = streaming ? "" : "none";
    const busy = streaming || this.isRewinding;
    this.inputEl.disabled = this.isRewinding;
    this.sendBtn.disabled = this.isRewinding;
    this.newChatBtn.disabled = busy;
    this.historyBtn.disabled = busy;
    this.modelMenuBtn.disabled = busy;
    this.effortMenuBtn.disabled = busy;
    this.chatEl.querySelectorAll<HTMLButtonElement>(".cx-rewind-btn").forEach((button) => {
      button.disabled = busy;
      button.style.display = this.deepSeek ? "none" : "";
    });
    if (busy) this.closeOptionMenus();
  }

  private toggleOptionMenu(kind: "model" | "effort"): void {
    const menu = kind === "model" ? this.modelMenuEl : this.effortMenuEl;
    const btn = kind === "model" ? this.modelMenuBtn : this.effortMenuBtn;
    const shouldOpen = menu.style.display === "none";
    this.closeOptionMenus();
    if (!shouldOpen) return;

    if (kind === "model") {
      // The listing may have rolled out new models since the last check.
      void this.plugin.refreshDeepSeekCatalogQuietly();
      this.renderModelMenu();
    } else {
      this.renderEffortMenu();
    }
    menu.style.display = "block";
    btn.addClass("is-open");
  }

  private closeOptionMenus(): void {
    if (this.modelMenuEl) this.modelMenuEl.style.display = "none";
    if (this.effortMenuEl) this.effortMenuEl.style.display = "none";
    this.modelMenuBtn?.removeClass("is-open");
    this.effortMenuBtn?.removeClass("is-open");
  }

  private renderModelMenu(): void {
    this.modelMenuEl.empty();
    const groups = Array.from(this.modelSelect.querySelectorAll("optgroup"));
    if (groups.length === 0) {
      this.renderModelMenuOptions(Array.from(this.modelSelect.options));
      return;
    }
    for (const group of groups) {
      const options = Array.from(group.querySelectorAll("option"));
      if (options.length === 0) continue;
      this.modelMenuEl.createDiv({ cls: "cx-option-menu-group", text: group.label });
      this.renderModelMenuOptions(options);
    }
  }

  private renderModelMenuOptions(options: HTMLOptionElement[]): void {
    for (const option of options) {
      const row = this.modelMenuEl.createEl("button", {
        cls: `cx-option-menu-item${option.value === this.modelSelect.value ? " is-selected" : ""}`,
      });
      row.createSpan({ cls: "cx-option-menu-label", text: option.text });
      if (option.value === this.modelSelect.value) {
        row.createSpan({ cls: "cx-option-menu-check", text: "Selected" });
      }
      row.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.modelSelect.value = option.value;
        this.modelSelect.dispatchEvent(new Event("change"));
      });
    }
  }

  private renderEffortMenu(): void {
    this.effortMenuEl.empty();
    const options = Array.from(this.effortSelect.options);
    for (const option of options) {
      const row = this.effortMenuEl.createEl("button", {
        cls: `cx-option-menu-item${option.value === this.effortSelect.value ? " is-selected" : ""}`,
      });
      row.createSpan({ cls: "cx-option-menu-label", text: option.text.replace(/^Effort: /, "") });
      if (option.value === this.effortSelect.value) {
        row.createSpan({ cls: "cx-option-menu-check", text: "Selected" });
      }
      row.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.effortSelect.value = option.value;
        this.effortSelect.dispatchEvent(new Event("change"));
      });
    }
  }

  private isDeepSeekSelected(): boolean {
    return this.deepSeek || isDeepSeekModelValue(this.modelSelect?.value);
  }

  private deepSeekCatalog(): DeepSeekModelEntry[] {
    return normalizeDeepSeekCatalog(this.plugin.settings.deepSeekCatalog);
  }

  private defaultDeepSeekValue(): string {
    const catalog = this.deepSeekCatalog();
    const stored = parseDeepSeekModelValue(this.plugin.settings.selectedModel);
    if (stored && findDeepSeekModel(catalog, stored.provider, stored.model)) {
      return this.plugin.settings.selectedModel;
    }
    const first = catalog[0];
    return first ? encodeDeepSeekModel(first.provider, first.model) : "";
  }

  private updateOptionButtonLabels(): void {
    const modelLabel = this.modelSelect.selectedOptions[0]?.text
      || (this.isDeepSeekSelected() ? DEEPSEEK_PROVIDER_LABEL : "Default");
    const effortLabel = this.effortSelect.selectedOptions[0]?.text
      || (this.isDeepSeekSelected() ? `Effort: ${getDeepSeekEffortLabel(DEFAULT_DEEPSEEK_EFFORT)}` : "Effort: Default");
    this.modelMenuBtn.title = `Model: ${modelLabel}`;
    this.modelMenuBtn.setAttribute("aria-label", `Model: ${modelLabel}`);
    this.effortMenuBtn.title = effortLabel;
    this.effortMenuBtn.setAttribute("aria-label", effortLabel);
  }

  updateModelDropdownOptions(): void {
    if (!this.modelSelect) return;
    const currentVal = this.modelSelect.value || this.plugin.settings.selectedModel;
    this.modelSelect.empty();
    const catalog = this.plugin.settings.modelCatalog || [];
    const deepSeekCatalog = this.deepSeekCatalog();

    if (this.deepSeek) {
      // A DeepSeek conversation stays on the DeepSeek route; switching back to
      // ChatGPT would require a new Codex session.
      const group = this.createModelGroup(DEEPSEEK_PROVIDER_LABEL);
      for (const entry of deepSeekCatalog) {
        group.createEl("option", {
          value: encodeDeepSeekModel(entry.provider, entry.model),
          text: entry.inputModalities.includes("image") ? entry.displayName : `${entry.displayName} · text only`,
        });
      }
    } else {
      const chatGpt = this.createModelGroup("ChatGPT");
      chatGpt.createEl("option", { value: "", text: "Model: Default" });
      if (catalog.length > 0) {
        for (const m of catalog) {
          chatGpt.createEl("option", { value: m.slug, text: m.displayName });
        }
      } else {
        for (const m of this.plugin.settings.modelPresets) {
          chatGpt.createEl("option", { value: m, text: m });
        }
      }
      const deepSeek = this.createModelGroup(DEEPSEEK_PROVIDER_LABEL);
      for (const entry of deepSeekCatalog) {
        deepSeek.createEl("option", {
          value: encodeDeepSeekModel(entry.provider, entry.model),
          text: entry.inputModalities.includes("image") ? entry.displayName : `${entry.displayName} · text only`,
        });
      }
    }

    const available = Array.from(this.modelSelect.options).map((option) => option.value);
    if (currentVal && available.includes(currentVal)) {
      this.modelSelect.value = currentVal;
    } else if (this.deepSeek) {
      this.modelSelect.value = this.defaultDeepSeekValue();
    } else {
      this.modelSelect.value = "";
    }
    this.updateEffortDropdownOptions();
    this.renderModelMenu();
    this.updateOptionButtonLabels();
  }

  private createModelGroup(label: string): HTMLOptGroupElement {
    const group = this.modelSelect.ownerDocument.createElement("optgroup");
    group.label = label;
    this.modelSelect.appendChild(group);
    return group;
  }

  updateEffortDropdownOptions(): void {
    if (!this.effortSelect) return;
    const deepSeek = this.isDeepSeekSelected();
    const currentVal = this.effortSelect.value
      || (deepSeek ? this.plugin.settings.deepSeekEffort : this.plugin.settings.reasoningEffort);
    this.effortSelect.empty();

    if (deepSeek) {
      for (const effort of getDeepSeekEffortOptions()) {
        this.effortSelect.createEl("option", { value: effort.id, text: `Effort: ${effort.label}` });
      }
      const available = getDeepSeekEffortIds();
      this.effortSelect.value = available.includes(currentVal) ? currentVal : DEFAULT_DEEPSEEK_EFFORT;
    } else {
      const currentModel = this.modelSelect.value;
      const catalog = this.plugin.settings.modelCatalog || [];
      const effortOptions = getEffortOptionsForModel(currentModel, catalog);
      for (const e of effortOptions) {
        this.effortSelect.createEl("option", { value: e, text: `Effort: ${getEffortDisplayLabel(e)}` });
      }
      if (effortOptions.includes(currentVal)) {
        this.effortSelect.value = currentVal;
      } else {
        const model = catalog.find((entry: any) => entry.slug === currentModel);
        const fallback = model?.defaultReasoningLevel;
        this.effortSelect.value = effortOptions.includes(fallback) ? fallback : effortOptions[0] || "default";
      }
    }
    this.renderEffortMenu();
    this.updateOptionButtonLabels();
  }

  /**
   * Re-encode large images for DeepSeek so the inline ACP payload stays small
   * enough for the Harness to admit it. Small images pass through untouched.
   */
  private async prepareDeepSeekImagePaths(paths: string[]): Promise<{ paths: string[]; cleanup: () => void }> {
    const fs = require("fs");
    const os = require("os");
    const path = require("path");
    let directory: string | null = null;
    const cleanup = () => {
      if (!directory) return;
      try { fs.rmSync(directory, { recursive: true, force: true }); } catch {}
    };
    const prepared: string[] = [];
    for (let index = 0; index < paths.length; index++) {
      const original = paths[index];
      let size = 0;
      try { size = fs.statSync(original).size; } catch {}
      if (!size || size <= ACP_IMAGE_SAFE_BYTES) {
        prepared.push(original);
        continue;
      }
      try {
        const jpeg = await this.downscaleImageForAcp(original);
        if (!jpeg) {
          console.warn("Codex Renderer: could not downscale an image for DeepSeek", original);
          prepared.push(original);
          continue;
        }
        if (!directory) directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-renderer-deepseek-images-"));
        const target = path.join(directory, `image-${index + 1}.jpg`);
        fs.writeFileSync(target, jpeg);
        prepared.push(target);
      } catch {
        prepared.push(original);
      }
    }
    return { paths: prepared, cleanup };
  }

  private async downscaleImageForAcp(absPath: string): Promise<Buffer | null> {
    let best: Buffer | null = null;
    const attempts = [
      { edge: ACP_IMAGE_MAX_EDGE, quality: 82 },
      { edge: 1280, quality: 78 },
      { edge: 1024, quality: 72 },
    ];
    for (const attempt of attempts) {
      const bytes = await this.runSipsResize(absPath, attempt.edge, attempt.quality);
      if (!bytes) continue;
      best = bytes;
      if (bytes.byteLength <= ACP_IMAGE_SAFE_BYTES) break;
    }
    return best;
  }

  /**
   * macOS sips re-encodes any image Obsidian can display, including WebP, and
   * avoids the tainted-canvas problem that breaks canvas.toDataURL on app://
   * resources.
   */
  private runSipsResize(absPath: string, edge: number, quality: number): Promise<Buffer | null> {
    return new Promise((resolve) => {
      const fs = require("fs");
      const os = require("os");
      const path = require("path");
      const { execFile } = require("child_process");
      let directory: string | null = null;
      const cleanup = () => {
        if (!directory) return;
        try { fs.rmSync(directory, { recursive: true, force: true }); } catch {}
      };
      try {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-renderer-resize-"));
        const target = path.join(directory, "image.jpg");
        execFile(
          "/usr/bin/sips",
          ["-Z", String(edge), "-s", "format", "jpeg", "-s", "formatOptions", String(quality), absPath, "--out", target],
          { timeout: 30_000 },
          (error: Error | null) => {
            try {
              if (error || !fs.existsSync(target)) {
                resolve(null);
                return;
              }
              resolve(fs.readFileSync(target));
            } catch {
              resolve(null);
            } finally {
              cleanup();
            }
          },
        );
      } catch {
        cleanup();
        resolve(null);
      }
    });
  }

  private resolveImagePath(filePath: string): string {
    if (require("path").isAbsolute(filePath)) return filePath;
    const adapter = (this.app as any).vault?.adapter;
    const base = adapter?.basePath || process.cwd();
    return require("path").join(base, filePath);
  }

  private imageSrcForApp(absPath: string): string {
    try {
      const path = require("path");
      const adapter = (this.app as any).vault?.adapter;
      const base = adapter?.basePath;
      if (base && typeof adapter?.getResourcePath === "function") {
        const rel = path.relative(base, absPath);
        if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
          return adapter.getResourcePath(rel);
        }
      }
    } catch {}
    return imageSrcForPath(absPath);
  }

  private vaultRelativePathForAbs(absPath: string): string | null {
    try {
      const path = require("path");
      const adapter = (this.app as any).vault?.adapter;
      const base = adapter?.basePath;
      if (!base) return null;
      const rel = path.relative(base, absPath);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        return rel;
      }
    } catch {}
    return null;
  }

  private getAttachmentsDir(): string {
    const adapter = (this.app as any).vault?.adapter;
    const base = adapter?.basePath || process.cwd();
    return require("path").join(base, ".obsidian", "plugins", "codex-renderer", "attachments");
  }

  private generateThumbnail(absPath: string, mime: string): Promise<string | undefined> {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          const maxDim = 48;
          const scale = Math.min(maxDim / img.width, maxDim / img.height, 1);
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(undefined);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL(mime));
        } catch {
          resolve(undefined);
        }
      };
      img.onerror = () => resolve(undefined);
      img.src = this.imageSrcForApp(absPath);
    });
  }

  async saveImageBlobAsAttachment(file: File): Promise<void> {
    const attachDir = this.getAttachmentsDir();
    const fs = require("fs");
    const path = require("path");
    if (!fs.existsSync(attachDir)) {
      fs.mkdirSync(attachDir, { recursive: true });
    }
    const ext = this.mimeToExtension(file.type);
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}${ext}`;
    const filePath = path.join(attachDir, filename);
    const arrayBuf = await file.arrayBuffer();
    fs.writeFileSync(filePath, Buffer.from(arrayBuf));

    const thumbnail = await this.generateThumbnail(filePath, file.type);
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(filePath).size;
    } catch {}

    this.addChip({
      type: "image",
      label: file.name,
      data: "",
      sourcePath: filePath,
      mime: file.type,
      sizeBytes: sizeBytes,
      thumbnail: thumbnail,
    });
  }

  private mimeToExtension(mime: string): string {
    switch (mime) {
      case "image/png": return ".png";
      case "image/jpeg": return ".jpg";
      case "image/webp": return ".webp";
      default: return ".png";
    }
  }

  private renderContextCards(bubble: HTMLDivElement, attachments: ContextChip[]): void {
    for (const att of attachments) {
      if (att.type === "image") {
        const card = bubble.createDiv({ cls: "cx-context-card cx-context-image-card" });
        const summary = card.createDiv({ cls: "cx-context-summary" });
        const sizeStr = att.sizeBytes ? ` · ${Math.round(att.sizeBytes / 1024)} KB` : "";
        const filename = att.label || att.sourcePath.split("/").pop() || "";
        summary.createSpan({ text: `🖼 IMG ${filename}${sizeStr}` });

        try {
          const fs = require("fs");
          const absPath = this.resolveImagePath(att.sourcePath);
          if (fs.existsSync(absPath)) {
            const img = card.createEl("img", { cls: "cx-context-image-preview" });
            img.src = this.imageSrcForApp(absPath);
            img.addEventListener("click", (e) => {
              e.stopPropagation();
              const src = this.imageSrcForApp(absPath);
              const rel = this.vaultRelativePathForAbs(absPath);
              const displayPath = rel || absPath;
              new ImagePreviewModal(this.app, src, absPath, displayPath).open();
            });
          }
        } catch {}
        continue;
      }

      const detailsCls = att.type === "message-quote"
        ? "cx-context-card cx-context-quote-card"
        : "cx-context-card";
      const details = bubble.createEl("details", { cls: detailsCls });
      const summary = details.createEl("summary", { cls: "cx-context-summary" });

      let summaryText = "";
      if (att.type === "selection") {
        const lineCount = (att.data || "").split("\n").length;
        summaryText = `📄 SEL ${lineCount} lines · ${att.sourcePath}`;
      } else if (att.type === "pdf-selection") {
        const wordCount = (att.data || "").trim().split(/\s+/).filter(Boolean).length;
        summaryText = `📑 PDF ${wordCount} words · ${att.sourcePath}`;
      } else if (att.type === "message-quote") {
        const wordCount = this.quoteWordCount(att.data || "");
        summaryText = `💬 QUOTE ${wordCount} words · ${this.quoteRoleLabelFromSource(att.sourcePath)}`;
      } else {
        const charCount = (att.data || "").length;
        summaryText = `📑 FILE ${charCount} chars · ${att.sourcePath}`;
      }

      summary.createSpan({ text: summaryText });
      const body = details.createDiv({ cls: "cx-context-body" });
      body.setText(att.data || "");
    }
  }
}
