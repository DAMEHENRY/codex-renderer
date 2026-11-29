/**
 * Smoke test: verify the built main.js can be loaded without a real Obsidian
 * runtime. Catches ESM->CJS bundling issues like createRequire(undefined)
 * caused by import.meta.url being stripped from the CJS bundle.
 */
const assert = require("node:assert/strict");
const Module = require("module");
const oldLoad = Module._load;

const obsidianStub = {
  Plugin: class Plugin {},
  PluginSettingTab: class PluginSettingTab {},
  ItemView: class ItemView {
    constructor(leaf) { this.app = leaf.app; }
  },
  MarkdownView: class MarkdownView {
    getMode() { return this.mode; }
  },
  Modal: class Modal {},
  Setting: class Setting {},
  Notice: class Notice {},
  TFile: class TFile {},
  MarkdownRenderer: { render: async () => {} },
  WorkspaceLeaf: class WorkspaceLeaf {},
  addIcon() {},
};

Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return obsidianStub;
  return oldLoad.apply(this, arguments);
};

async function run() {
  const mod = require("../main.js");
  assert.equal(typeof mod.default, "function");
  console.log("PASS: main.js loaded successfully with obsidian stub");

  const plugin = new mod.default();
  plugin.app = { vault: { adapter: {} }, workspace: {} };
  plugin.loadData = async () => ({ modelCatalog: [{ slug: "test" }] });
  plugin.refreshModelCatalogQuietly = () => {};
  plugin.refreshDeepSeekCatalogQuietly = () => {};
  plugin.registerView = (_type, createView) => { plugin.createTestView = createView; };
  plugin.addRibbonIcon = () => ({ setAttribute() {} });
  plugin.addCommand = () => {};
  plugin.addSettingTab = () => {};
  await plugin.onload();

  const renderer = plugin.createTestView({ app: plugin.app });
  renderer.renderChips = () => {};
  const note = new obsidianStub.MarkdownView();
  note.file = { path: "example.md" };
  note.mode = "source";
  note.editor = {
    getSelection: () => "Old editor selection",
    getCursor: () => ({ line: 7 }),
  };
  plugin.app.workspace.activeLeaf = { view: note };
  renderer.pollEditorSelection();
  assert.equal(renderer.preservedSelection.text, "Old editor selection");
  assert.equal(renderer.preservedSelection.lines, "8-8");

  const bodyText = {};
  let domSelection = null;
  note.previewMode = {
    containerEl: {
      ownerDocument: { getSelection: () => domSelection },
      contains: (node) => node === bodyText,
    },
  };
  note.mode = "preview";
  note.editor.getSelection = () => assert.fail("Reading view must not query the editor");
  renderer.pollEditorSelection();
  assert.equal(renderer.preservedSelection, null);

  domSelection = { anchorNode: bodyText, focusNode: {}, toString: () => "Outside the note" };
  renderer.pollEditorSelection();
  assert.equal(renderer.preservedSelection, null);

  domSelection.focusNode = bodyText;
  domSelection.toString = () => "First reading selection";
  renderer.pollEditorSelection();
  assert.equal(renderer.preservedSelection.text, "First reading selection");
  domSelection.toString = () => "Second reading selection";
  renderer.pollEditorSelection();

  // Moving to the composer clears the browser selection. Capture the actual
  // outgoing message before the view can launch a model process.
  plugin.app.workspace.activeLeaf = { view: renderer };
  domSelection = null;
  renderer.pollEditorSelection();
  renderer.inputEl = { value: "Explain this" };
  renderer.modelSelect = { value: "test" };
  renderer.setStreamingUI = () => {};
  const stopBeforeLaunch = new Error("Captured outgoing message");
  renderer.appendMessageEl = () => { throw stopBeforeLaunch; };
  await assert.rejects(renderer.handleSend(), (err) => err === stopBeforeLaunch);
  assert.equal(renderer.messages[0].content,
    '<context>\n<selected_text path="example.md">\nSecond reading selection\n</selected_text>\n</context>\n\nExplain this');

  // Recheck the originating view even when the composer is already active
  // and the next polling tick has yet to run.
  renderer.isStreaming = false;
  note.mode = "source";
  await assert.rejects(renderer.handleSend(), (err) => err === stopBeforeLaunch);
  assert.equal(renderer.messages[1].content, "Explain this");
  console.log("PASS: editor and reading selections stay scoped to their source view and mode");
}

run().catch((err) => {
  console.error("FAIL: main.js smoke test");
  console.error(err && err.stack ? err.stack : err);
  process.exitCode = 1;
}).finally(() => { Module._load = oldLoad; });
