/**
 * deepseek-models.ts — Pure logic for offering DeepSeek models in the renderer.
 *
 * The model list mirrors the DeepSeek account listing that the installed
 * DeepSeek Harness shows in its own picker. Reasoning effort follows that
 * client too: DeepSeek exposes Off / Low / High / Max, not Codex's labels.
 *
 * No DOM, no Obsidian imports, no side effects.
 */

import { homedir } from "os";

/** The account-backed DeepSeek route the Harness uses on this Mac. */
export const DEEPSEEK_ACCOUNT_PROVIDER = "deepseek-account";

/** Provider name shown in the composer's DeepSeek group. */
export const DEEPSEEK_PROVIDER_LABEL = "DeepSeek";

/** Model the renderer uses when no DeepSeek choice is stored or discoverable. */
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";

/** DeepSeek's own default thinking level (the Harness advertises the same). */
export const DEFAULT_DEEPSEEK_EFFORT = "high";

export const DEEPSEEK_EFFORT_OPTIONS = [
  { id: "off", label: "Off" },
  { id: "low", label: "Low" },
  { id: "high", label: "High" },
  { id: "max", label: "Max" },
] as const;

export interface DeepSeekEffortOption {
  id: string;
  label: string;
}

export interface DeepSeekModelEntry {
  provider: string;
  providerName: string;
  model: string;
  displayName: string;
  description?: string;
  inputModalities: string[];
  contextWindow?: number;
}

/** Offline fallback: the catalog the Harness ships before a listing loads. */
export function getBuiltinDeepSeekCatalog(): DeepSeekModelEntry[] {
  return [
    {
      provider: DEEPSEEK_ACCOUNT_PROVIDER,
      providerName: DEEPSEEK_PROVIDER_LABEL,
      model: "deepseek-flash",
      displayName: "DeepSeek-V4.1-Flash",
      inputModalities: ["text", "image"],
      contextWindow: 1_048_576,
    },
    {
      provider: DEEPSEEK_ACCOUNT_PROVIDER,
      providerName: DEEPSEEK_PROVIDER_LABEL,
      model: "deepseek-v4-pro",
      displayName: "DeepSeek-V4-Pro",
      description: "Stronger agentic coding, knowledge, and difficult reasoning; suited to complex or quality-critical tasks at higher cost.",
      inputModalities: ["text"],
      contextWindow: 1_048_576,
    },
  ];
}

/**
 * Validate a catalog loaded from settings. Unknown shapes are dropped so a
 * stale or hand-edited data.json cannot break the composer.
 */
export function normalizeDeepSeekCatalog(value: unknown): DeepSeekModelEntry[] {
  if (!Array.isArray(value)) return getBuiltinDeepSeekCatalog();
  const entries: DeepSeekModelEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.provider !== "string" || !raw.provider.trim()) continue;
    if (typeof raw.model !== "string" || !raw.model.trim()) continue;
    entries.push({
      provider: raw.provider.trim(),
      providerName: typeof raw.providerName === "string" && raw.providerName.trim()
        ? raw.providerName.trim()
        : DEEPSEEK_PROVIDER_LABEL,
      model: raw.model.trim(),
      displayName: typeof raw.displayName === "string" && raw.displayName.trim()
        ? raw.displayName.trim()
        : raw.model.trim(),
      description: typeof raw.description === "string" && raw.description.trim()
        ? raw.description.trim()
        : undefined,
      inputModalities: Array.isArray(raw.inputModalities)
        ? raw.inputModalities.filter((m): m is string => typeof m === "string")
        : ["text"],
      contextWindow: typeof raw.contextWindow === "number" && raw.contextWindow > 0
        ? raw.contextWindow
        : undefined,
    });
  }
  return entries.length > 0 ? entries : getBuiltinDeepSeekCatalog();
}

/* ------------------------------------------------------------------ */
/*  Composer value encoding                                           */
/* ------------------------------------------------------------------ */

const DEEPSEEK_VALUE_PREFIX = "deepseek:";

/**
 * Encode a DeepSeek route as one composer value. Codex model slugs stay
 * unprefixed, so existing settings and history keep working.
 */
export function encodeDeepSeekModel(provider: string, model: string): string {
  return `${DEEPSEEK_VALUE_PREFIX}${provider}/${model}`;
}

export function isDeepSeekModelValue(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(DEEPSEEK_VALUE_PREFIX);
}

export function parseDeepSeekModelValue(value: string | null | undefined): { provider: string; model: string } | null {
  if (!isDeepSeekModelValue(value)) return null;
  const rest = String(value).slice(DEEPSEEK_VALUE_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) return null;
  return { provider: rest.slice(0, slash), model: rest.slice(slash + 1) };
}

export function findDeepSeekModel(
  catalog: DeepSeekModelEntry[],
  provider: string,
  model: string,
): DeepSeekModelEntry | undefined {
  return (catalog || []).find((entry) => entry.provider === provider && entry.model === model);
}

export function deepSeekModelSupportsImages(entry: DeepSeekModelEntry | undefined): boolean {
  return Boolean(entry && entry.inputModalities.includes("image"));
}

/* ------------------------------------------------------------------ */
/*  Reasoning effort                                                  */
/* ------------------------------------------------------------------ */

export function getDeepSeekEffortOptions(): DeepSeekEffortOption[] {
  return DEEPSEEK_EFFORT_OPTIONS.map((option) => ({ ...option }));
}

export function getDeepSeekEffortIds(): string[] {
  return DEEPSEEK_EFFORT_OPTIONS.map((option) => option.id);
}

export function getDeepSeekEffortLabel(effort: string): string {
  const match = DEEPSEEK_EFFORT_OPTIONS.find((option) => option.id === effort);
  return match ? match.label : effort;
}

/* ------------------------------------------------------------------ */
/*  Version gating                                                    */
/* ------------------------------------------------------------------ */

interface ParsedVersion {
  core: number[];
  prerelease: string[];
}

function parseVersion(value: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    (value || "").trim(),
  );
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/**
 * Compare two semantic versions, including prerelease ordering.
 * Returns null when either value is not a version this build understands.
 */
export function compareVersions(left: string, right: string): number | null {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;

  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] < b.core[index] ? -1 : 1;
  }

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = a.prerelease[index];
    const rightPart = b.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) {
      const leftNumber = Number(leftPart);
      const rightNumber = Number(rightPart);
      if (leftNumber !== rightNumber) return leftNumber < rightNumber ? -1 : 1;
      continue;
    }
    if (leftNumeric) return -1;
    if (rightNumeric) return 1;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

export function isVersionAtLeast(current: string, minimum: string): boolean {
  const compared = compareVersions(current, minimum);
  return compared !== null && compared >= 0;
}

/* ------------------------------------------------------------------ */
/*  Account model listing                                             */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  return list.length > 0 ? list : undefined;
}

/**
 * Convert the account's `/models` payload into picker entries, applying the
 * Harness rules: a model that declares a minimum Harness version is offered
 * only on that version or newer; an undeclared model is offered only when the
 * bundled catalog already knows its id. Models hidden by the gate never reach
 * the composer.
 */
export function parseDeepSeekListing(
  payload: unknown,
  harnessVersion: string,
  provider: string = DEEPSEEK_ACCOUNT_PROVIDER,
  providerName: string = DEEPSEEK_PROVIDER_LABEL,
): DeepSeekModelEntry[] {
  const root = asRecord(payload);
  const rawList = Array.isArray(payload)
    ? payload
    : root && Array.isArray(root.data)
      ? root.data
      : [];
  const builtin = getBuiltinDeepSeekCatalog();
  const entries: DeepSeekModelEntry[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const raw = asRecord(item);
    if (!raw || typeof raw.id !== "string" || !raw.id.trim()) continue;
    const model = raw.id.trim();
    if (seen.has(model)) continue;

    const bundled = builtin.find((entry) => entry.model === model);
    const requirements = asRecord(raw.client_requirements);
    const harnessRequirements = requirements ? asRecord(requirements["deepseek-harness"]) : null;
    const minimumVersion = harnessRequirements && typeof harnessRequirements.min_version === "string"
      ? harnessRequirements.min_version
      : undefined;

    const offered = minimumVersion !== undefined
      ? isVersionAtLeast(harnessVersion, minimumVersion)
      : Boolean(bundled);
    if (!offered) continue;

    seen.add(model);
    entries.push({
      provider,
      providerName,
      model,
      displayName: typeof raw.name === "string" && raw.name.trim()
        ? raw.name.trim()
        : bundled?.displayName || model,
      description: typeof raw.description === "string" && raw.description.trim()
        ? raw.description.trim()
        : bundled?.description,
      inputModalities: stringList(raw.input_modalities) || bundled?.inputModalities || ["text"],
      contextWindow: optionalNumber(raw.context_window) || bundled?.contextWindow,
    });
  }

  return entries.length > 0 ? entries : getBuiltinDeepSeekCatalog();
}

/* ------------------------------------------------------------------ */
/*  Credentials                                                       */
/* ------------------------------------------------------------------ */

/** Directory holding the Harness profile, credentials, and sessions. */
export function deepSeekHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.DSH_HOME || "").trim();
  return configured || `${homedir()}/.dsh`;
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/**
 * Read the signed-in account token from the Harness credential document.
 * Only the `deepseek-account-platform/default` record is inspected; every
 * other credential in the file is ignored. Returns null when the document has
 * no such record, so the caller can fall back to the bundled catalog.
 */
export function extractDeepSeekAccountToken(credentials: string): string | null {
  const lines = (credentials || "").split(/\r?\n/);
  let inRecord = false;
  for (const line of lines) {
    if (/^ {2}deepseek-account-platform\/default:\s*$/.test(line)) {
      inRecord = true;
      continue;
    }
    if (!inRecord) continue;
    // A record is an indented block; the next two-space key starts a sibling.
    if (/^ {2}\S/.test(line)) break;
    const match = /^ {4,}token:\s*(.+?)\s*$/.exec(line);
    if (match) {
      const token = unquoteYamlScalar(match[1]);
      return token || null;
    }
  }
  return null;
}
