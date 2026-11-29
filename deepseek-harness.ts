import { execFile } from "child_process";
import * as fs from "fs";
import { request as httpsRequest } from "https";
import { tmpdir } from "os";
import * as path from "path";
import {
  DEEPSEEK_ACCOUNT_PROVIDER,
  DEFAULT_DEEPSEEK_EFFORT,
  DEFAULT_DEEPSEEK_MODEL,
  deepSeekHomeDir,
  extractDeepSeekAccountToken,
  getBuiltinDeepSeekCatalog,
  parseDeepSeekListing,
  type DeepSeekModelEntry,
} from "./deepseek-models";

export const DEEPSEEK_HARNESS_PATH = "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";

const MODEL_LISTING_URL = "https://api.deepseek.com/models";
const LISTING_TIMEOUT_MS = 8_000;
const VERSION_TIMEOUT_MS = 5_000;

export interface DeepSeekSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

export interface DeepSeekCatalogResult {
  models: DeepSeekModelEntry[];
  source: "listing" | "builtin";
  detail?: string;
  harnessVersion: string;
  fetchedAt: number;
}

/** Provider/model/effort written into one short-lived ACP process overlay. */
export function buildHarnessPatch(selection: DeepSeekSelection): string {
  const safe = (label: string, value: string): string => {
    const trimmed = (value || "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) {
      throw new Error(`DeepSeek ${label} has unsupported characters: ${JSON.stringify(value)}`);
    }
    return trimmed;
  };
  const provider = safe("provider", selection.provider);
  const model = safe("model", selection.model);
  const effort = selection.reasoningEffort ? safe("reasoning effort", selection.reasoningEffort) : "";
  return [
    "- id: acp",
    "  inject:",
    "    - acpAppStartup",
    "  config:",
    `    provider: ${provider}`,
    `    model: ${model}`,
    "- id: approval",
    "  config:",
    "    policy: never",
    "- id: agent-default-model",
    "  config:",
    `    provider: ${provider}`,
    `    model: ${model}`,
    ...(effort ? [`    reasoningEffort: ${effort}`] : []),
    "",
  ].join("\n");
}

/**
 * Write a temporary ACP overlay for one DeepSeek turn. The overlay configures
 * both the ACP bridge and the default model, so a new session starts on the
 * selected route and `initialize` reports the right image capability.
 */
export function prepareHarnessAcpArgs(
  sandboxMode: string,
  selection: DeepSeekSelection,
): { args: string[]; cleanup: () => void; permission: string } {
  const directory = fs.mkdtempSync(path.join(tmpdir(), "codex-renderer-deepseek-"));
  const cleanup = () => fs.rmSync(directory, { recursive: true, force: true });
  try {
    const patch = path.join(directory, "selection.yml");
    fs.writeFileSync(patch, buildHarnessPatch(selection), { mode: 0o600 });
    const permission = ["workspace-write", "danger-full-access"].includes(sandboxMode) ? sandboxMode : "read-only";
    return { args: ["acp", "--patch", patch], cleanup, permission };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** Read the installed Harness version used for catalog gating. */
function readHarnessVersion(executable: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(executable, ["-V"], { timeout: VERSION_TIMEOUT_MS }, (error, stdout) => {
      if (error) {
        resolve("");
        return;
      }
      const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(String(stdout));
      resolve(match ? match[1] : "");
    });
  });
}

/** Read the account token from the Harness credential document. */
export function readDeepSeekAccountToken(homeDir: string): string | null {
  try {
    const credentials = fs.readFileSync(path.join(homeDir, ".credentials.yaml"), "utf8");
    return extractDeepSeekAccountToken(credentials);
  } catch {
    return null;
  }
}

function requestModelListing(token: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(
      MODEL_LISTING_URL,
      {
        method: "GET",
        headers: {
          "x-dsh-auth-token": token,
          accept: "application/json",
          "user-agent": "codex-renderer",
        },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => {
          const status = response.statusCode || 0;
          if (status === 200) resolve(body);
          else if (status === 401) reject(new Error("The DeepSeek account is signed out"));
          else reject(new Error(`DeepSeek model listing failed with HTTP ${status}`));
        });
        response.on("error", reject);
      },
    );
    request.setTimeout(LISTING_TIMEOUT_MS, () => request.destroy(new Error("DeepSeek model listing timed out")));
    request.on("error", reject);
    request.end();
  });
}

/**
 * Fetch the models your signed-in DeepSeek account currently offers. The
 * listing is the same source the Harness uses, so newly rolled-out models
 * appear without recompiling the renderer. Any failure returns the bundled
 * catalog with `source: "builtin"`.
 */
export async function fetchDeepSeekCatalog(harnessPath: string): Promise<DeepSeekCatalogResult> {
  const fetchedAt = Date.now();
  const harnessVersion = await readHarnessVersion(harnessPath);
  try {
    const token = readDeepSeekAccountToken(deepSeekHomeDir());
    if (!token) {
      return {
        models: getBuiltinDeepSeekCatalog(),
        source: "builtin",
        detail: "No signed-in DeepSeek account found",
        harnessVersion,
        fetchedAt,
      };
    }
    const body = await requestModelListing(token);
    const models = parseDeepSeekListing(JSON.parse(body), harnessVersion);
    return { models, source: "listing", harnessVersion, fetchedAt };
  } catch (error) {
    return {
      models: getBuiltinDeepSeekCatalog(),
      source: "builtin",
      detail: error instanceof Error ? error.message : String(error),
      harnessVersion,
      fetchedAt,
    };
  }
}

export function isCodexConnectionFailure(output: string): boolean {
  return /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|ENOTFOUND)\b|dns (?:error|lookup failed)|(?:failed|unable) to (?:connect|resolve host)|connection (?:reset|refused|timed out|closed before)|network is unreachable|error sending request for url|stream disconnected before completion|workspace routing discovery failed|websocket (?:error|handshake failed)|\b(?:50[234])\s+(?:bad gateway|service unavailable|gateway timeout)\b/i.test(output);
}

/** Recognize model-service limit errors emitted by Codex, including ChatGPT subscription caps. */
export function isCodexUsageLimitFailure(output: string): boolean {
  return /\b(?:usage_limit_reached|rate_limit_exceeded|quota_exceeded|insufficient_quota)\b|\bhit your usage limit\b|\busage limit (?:reached|exceeded)\b|\bquota exceeded\b|\brate limit (?:reached|exceeded)\b|\bout of credits\b/i.test(output);
}

export function buildHarnessHandoff(
  messages: { role: string; displayContent: string; sendStatus: string }[],
  prompt: string,
): string {
  const pairs: string[] = [];
  let remaining = 24_000;
  for (let index = messages.length - 1; index > 0; index--) {
    const reply = messages[index];
    const question = messages[index - 1];
    if (reply.role !== "assistant" || reply.sendStatus !== "success" || question.role !== "user") continue;
    const pair = JSON.stringify([
      { role: "user", text: question.displayContent },
      { role: "assistant", text: reply.displayContent },
    ]);
    if (pair.length > remaining) break;
    remaining -= pair.length;
    pairs.unshift(pair);
    index--;
  }
  return pairs.length
    ? `Earlier conversation for reference (quoted turns, followed by the current request):\n${pairs.join("\n")}\n\nCurrent request:\n${prompt}`
    : prompt;
}

export function defaultDeepSeekSelection(): DeepSeekSelection {
  return {
    provider: DEEPSEEK_ACCOUNT_PROVIDER,
    model: DEFAULT_DEEPSEEK_MODEL,
    reasoningEffort: DEFAULT_DEEPSEEK_EFFORT,
  };
}
