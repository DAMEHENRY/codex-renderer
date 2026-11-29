import { type ChildProcessWithoutNullStreams } from "child_process";
import { promises as fs } from "fs";
import { basename, extname } from "path";
import { createInterface } from "readline";

/** Above this the Harness base64 validation can overflow instead of returning a clean error. */
const MAX_ACP_IMAGE_BYTES = 2_000_000;

const IMAGE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

interface AcpSelectOption {
  value: string;
  options?: AcpSelectOption[];
}

interface AcpConfigOption {
  id: string;
  currentValue?: string | null;
  options?: AcpSelectOption[];
}

interface AcpSessionState {
  sessionId: string;
  configOptions: AcpConfigOption[];
}

export interface HarnessTurnSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

async function imageBlock(file: string) {
  const mimeType = IMAGE_MIME_TYPES[extname(file).toLowerCase()];
  if (!mimeType) {
    throw new Error(`Unsupported DeepSeek attachment: ${basename(file)}. Use PNG, JPEG, WebP or GIF.`);
  }
  const bytes = await fs.readFile(file);
  if (bytes.byteLength > MAX_ACP_IMAGE_BYTES) {
    throw new Error(`Image is too large for DeepSeek (${Math.round(bytes.byteLength / 1024)} KB). Crop or resize it and try again.`);
  }
  return { type: "image", mimeType, data: bytes.toString("base64") };
}

/** The opaque ACP model value carries the full provider/model route. */
function modelValue(selection: { provider: string; model: string }): string {
  return JSON.stringify([selection.provider, selection.model]);
}

function selectOptionValues(option: AcpConfigOption | undefined): string[] {
  const values: string[] = [];
  for (const entry of option?.options || []) {
    if (typeof entry.value === "string") values.push(entry.value);
    for (const child of entry.options || []) {
      if (typeof child.value === "string") values.push(child.value);
    }
  }
  return values;
}

/**
 * Submit one turn over the Harness ACP profile: create or resume the session,
 * apply the selected model and reasoning effort, send text plus supported
 * images, and return the committed reply. The ACP process owns a full agent,
 * so it is stopped after the turn.
 */
export async function runHarnessTurn(
  child: ChildProcessWithoutNullStreams,
  cwd: string,
  sessionId: string | undefined,
  text: string,
  images: string[],
  selection: HarnessTurnSelection,
): Promise<{ sessionId: string; text: string; stopReason: string }> {
  let nextId = 0;
  let pending: { id: number; resolve: (result: any) => void; reject: (error: Error) => void } | undefined;
  let closed = false;
  let reply = "";
  let activeSessionId: string | undefined;
  const lines = createInterface({ input: child.stdout });
  const fail = (error: Error) => {
    closed = true;
    pending?.reject(error);
    pending = undefined;
  };
  lines.once("close", () => fail(new Error("Harness connection closed.")));
  child.once("error", fail);
  child.stdin.on("error", fail);

  function write(frame: object) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  }

  lines.on("line", (line) => {
    let event: any;
    try { event = JSON.parse(line); } catch { return; }
    if (!event || typeof event !== "object") return;
    if (event.method === "session/update" && event.params?.sessionId === activeSessionId) {
      const update = event.params.update;
      if (update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text") {
        reply += update.content.text;
      }
    } else if (event.method && event.id !== undefined) {
      const response = event.method === "session/request_permission"
        ? { result: { outcome: { outcome: "cancelled" } } }
        : { error: { code: -32601, message: "Unsupported client request" } };
      write({ id: event.id, ...response });
    } else if (pending && pending.id === event.id) {
      const { resolve, reject } = pending;
      pending = undefined;
      if (event.error) reject(new Error(event.error.data?.message || event.error.message || "Harness request failed."));
      else resolve(event.result);
    }
  });

  function request(method: string, params: object): Promise<any> {
    if (closed) return Promise.reject(new Error("Harness connection closed."));
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending = { id, resolve, reject };
      write({ id, method, params });
    });
  }

  async function applySelection(session: AcpSessionState): Promise<AcpConfigOption[]> {
    let options = session.configOptions || [];
    const wantedModel = modelValue(selection);
    const modelOption = options.find((option) => option.id === "model");
    if (modelOption && modelOption.currentValue !== wantedModel) {
      if (!selectOptionValues(modelOption).includes(wantedModel)) {
        throw new Error(`DeepSeek model "${selection.model}" is no longer offered. Refresh models and pick another one.`);
      }
      const updated = await request("session/set_config_option", {
        sessionId: session.sessionId,
        configId: "model",
        value: wantedModel,
      });
      options = updated?.configOptions || options;
    }

    const effortOption = options.find((option) => option.id === "reasoning_effort");
    const effort = selection.reasoningEffort;
    if (effort && effortOption && effortOption.currentValue !== effort && selectOptionValues(effortOption).includes(effort)) {
      const updated = await request("session/set_config_option", {
        sessionId: session.sessionId,
        configId: "reasoning_effort",
        value: effort,
      });
      options = updated?.configOptions || options;
    }
    return options;
  }

  try {
    const initialized = await request("initialize", { protocolVersion: 1, clientCapabilities: {} });
    if (images.length > 0 && !initialized?.agentCapabilities?.promptCapabilities?.image) {
      throw new Error(`The selected DeepSeek model (${selection.model}) does not accept image attachments.`);
    }
    // Read every image before opening the session, so invalid inputs never submit a partial turn.
    const blocks = await Promise.all(images.map(imageBlock));
    const workspace = { cwd: await fs.realpath(cwd), mcpServers: [] };
    let session: AcpSessionState;
    if (sessionId) {
      const resumed = await request("session/resume", { sessionId, ...workspace });
      session = { sessionId, configOptions: resumed?.configOptions || [] };
    } else {
      const created = await request("session/new", workspace);
      if (!created?.sessionId) throw new Error("Harness did not return a session ID.");
      session = { sessionId: created.sessionId, configOptions: created.configOptions || [] };
    }
    activeSessionId = session.sessionId;
    await applySelection(session);
    const result = await request("session/prompt", {
      sessionId: session.sessionId,
      prompt: [{ type: "text", text }, ...blocks],
    });
    const stopReason = typeof result?.stopReason === "string" ? result.stopReason : "";
    if (!reply.trim()) {
      if (stopReason === "cancelled") throw new Error("DeepSeek cancelled the turn.");
      throw new Error(`Harness did not finish the turn (${stopReason || "no reply"}).`);
    }
    try {
      await request("session/close", { sessionId: session.sessionId });
    } catch {
      // The reply is already committed; teardown happens when the child exits.
    }
    return { sessionId: session.sessionId, text: reply, stopReason };
  } finally {
    child.stdin.end();
  }
}
