import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { CanvasState } from "../src/canvas-controller";
import { HistoryCard, historyPath, parseHistory } from "../src/history";

class Element {
  children: Element[] = [];
  properties = new Map<string, string>();
  style = {
    setProperty: (name: string, value: string): void => { this.properties.set(name, value); }
  };
  tooltip?: string;
  cls?: string;
  attributes = new Map<string, string>();
  handlers = new Map<string, () => void>();

  constructor(readonly tag = "div", readonly text?: string) {}

  empty(): void {
    this.children = [];
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  addEventListener(event: string, handler: () => void): void {
    this.handlers.set(event, handler);
  }

  click(): void { this.handlers.get("click")?.(); }
  focus(): void {}

  createEl(tag: string, options?: { text?: string; cls?: string }): Element {
    const element = new Element(tag, options?.text);
    element.cls = options?.cls;
    this.children.push(element);
    return element;
  }
}

class File {
  path: string;
  name = "";
  extension = "";

  constructor(path: string) {
    this.path = path;
    this.move(path);
  }

  move(path: string): void {
    this.path = path;
    this.name = path.slice(path.lastIndexOf("/") + 1);
    this.extension = path.slice(path.lastIndexOf(".") + 1);
  }
}

class FileView {
  constructor(private readonly type: string, readonly file: File | null) {}
  getViewType(): string { return this.type; }
}

class ItemView {
  contentEl = new Element();
  getViewType(): string { return ""; }
  render(_state: CanvasState): void { throw new Error("View not implemented"); }
}

interface Leaf {
  view: ItemView | FileView;
}

class Vault {
  files = new Map<string, File>();
  contents = new Map<string, string>();
  handlers = new Map<string, Array<(file: File, oldPath: string) => void>>();

  on(event: string, handler: (file: File, oldPath: string) => void): void {
    const handlers = this.handlers.get(event) ?? [];
    handlers.push(handler);
    this.handlers.set(event, handlers);
  }

  emit(event: string, file: File, oldPath = ""): void {
    for (const handler of this.handlers.get(event) ?? []) handler(file, oldPath);
  }

  getAbstractFileByPath(path: string): File | null {
    return this.files.get(path) ?? null;
  }

  getFiles(): File[] { return [...this.files.values()]; }

  async read(file: File): Promise<string> {
    const content = this.contents.get(file.path);
    if (content === undefined) throw new Error("File not found");
    return content;
  }

  async cachedRead(file: File): Promise<string> { return this.read(file); }

  async create(path: string, content: string): Promise<File> {
    if (this.files.has(path)) throw new Error("File already exists");
    const file = new File(path);
    this.files.set(path, file);
    this.contents.set(path, content);
    this.emit("create", file);
    return file;
  }

  async process(file: File, transform: (content: string) => string): Promise<string> {
    const content = transform(await this.read(file));
    this.contents.set(file.path, content);
    this.emit("modify", file);
    return content;
  }

  async rename(file: File, path: string): Promise<void> {
    if (this.files.has(path)) throw new Error("File already exists");
    const oldPath = file.path;
    const content = await this.read(file);
    this.files.delete(oldPath);
    this.contents.delete(oldPath);
    file.move(path);
    this.files.set(path, file);
    this.contents.set(path, content);
    this.emit("rename", file, oldPath);
  }
}

class Workspace {
  leaves: Leaf[] = [];
  active: FileView | null = null;
  ready: () => void = () => {};
  handlers = new Map<string, (leaf?: Leaf) => void>();

  on(event: string, handler: (leaf?: Leaf) => void): void { this.handlers.set(event, handler); }
  onLayoutReady(callback: () => void): void { this.ready = callback; }
  getActiveViewOfType(): FileView | null { return this.active; }
  getLeavesOfType(type: string): Leaf[] {
    return this.leaves.filter((leaf) => leaf.view.getViewType() === type);
  }
}

interface App {
  vault: Vault;
  workspace: Workspace;
  errors: unknown[];
}

class Plugin {
  factory?: (leaf: Leaf) => ItemView;
  constructor(readonly app: App) {}
  registerView(_type: string, factory: (leaf: Leaf) => ItemView): void { this.factory = factory; }
  registerEvent(): void {}
  addCommand(): void {}
}

interface BuiltPlugin extends Plugin {
  controller: { state: CanvasState };
  onload(): void;
  onunload(): void;
}

const bundle = buildSync({
  entryPoints: ["src/main.ts"], bundle: true, platform: "node",
  format: "cjs", external: ["obsidian"], write: false
}).outputFiles[0].text;

function startPlugin(app: App, now = () => Date.now()): { plugin: BuiltPlugin; view: ItemView } {
  class Clock extends Date {
    static now(): number { return now(); }
  }
  const module: { exports: { default?: new (app: App) => BuiltPlugin } } = { exports: {} };
  runInNewContext(bundle, {
    module, exports: module.exports,
    Date: Clock,
    console: { error: (...args: unknown[]) => app.errors.push(args) },
    require: (name: string) => {
      assert.equal(name, "obsidian");
      return {
        Plugin, FileView, ItemView, TFile: File,
        setTooltip: (element: Element, tooltip: string) => { element.tooltip = tooltip; },
        Notice: class { constructor(message: string) { app.errors.push(message); } }
      };
    }
  });
  assert.ok(module.exports.default);
  const plugin = new module.exports.default(app);
  plugin.onload();
  assert.ok(plugin.factory);
  const leaf = { view: new ItemView() };
  const view = plugin.factory(leaf);
  leaf.view = view;
  app.workspace.leaves.push(leaf);
  app.workspace.ready();
  return { plugin, view };
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

function numberedCanvas(extra: Array<{ id: string; text: string }> = []): string {
  return JSON.stringify({ nodes: [
    { id: "a", type: "text", text: "1️⃣ First\nFull <b>text</b>", x: 0, y: 0 },
    { id: "b", type: "text", text: "2️⃣ Second", x: 0, y: 1 },
    ...extra.map((card) => ({ ...card, type: "text", x: 0, y: 2 }))
  ] });
}

function flatten(element: Element): Element[] {
  return [element, ...element.children.flatMap(flatten)];
}

async function readHistory(vault: Vault, canvasPath: string): Promise<string> {
  const file = vault.files.get(historyPath(canvasPath));
  assert.ok(file);
  return vault.read(file);
}

test("sidebar displays the canvas name without its extension using the deleted-cards heading style", () => {
  const app = { vault: new Vault(), workspace: new Workspace(), errors: [] };
  const { view } = startPlugin(app);
  for (const [name, expected] of [["Test.canvas", "Test"], ["Notes.canvas.canvas", "Notes.canvas"]]) {
    view.render({
      kind: "ready", file: { path: name, name }, entries: [], cards: [], deleted: []
    });
    const headings = view.contentEl.children.filter((element) => element.tag === "h5");
    assert.deepEqual(headings.map((element) => element.text), [expected, "Deleted cards"]);
    assert.equal(view.contentEl.children.some((element) => element.text === name), false);
  }
});

test("sidebar groups deleted cards by number with disclosure arrows and keeps card history on hover", async () => {
  const vault = new Vault();
  const file = await vault.create("Test.canvas", numberedCanvas([
    { id: "ten", text: "🔟 Ten" },
    { id: "zero", text: "0️⃣ Zero" },
    { id: "c", text: "1\u20E3 Another" }
  ]));
  const workspace = new Workspace();
  workspace.active = new FileView("canvas", file);
  workspace.leaves.push({ view: workspace.active });
  const app = { vault, workspace, errors: [] };
  const { plugin, view } = startPlugin(app);
  await settle();
  assert.equal(plugin.controller.state.kind, "ready");
  const currentRows = flatten(view.contentEl).filter((element) =>
    element.tag === "div" && element.text?.startsWith("1"));
  assert.equal(currentRows.length, 2);
  assert.equal(flatten(view.contentEl).some((element) => element.tag === "details"), false);
  vault.contents.set(file.path, '{"nodes":[]}');
  vault.emit("modify", file);
  await settle();
  const elements = flatten(view.contentEl);
  const empty = elements.findIndex((element) => element.text === "No numbered text cards found.");
  const deleted = elements.findIndex((element) => element.tag === "h5" && element.text === "Deleted cards");
  assert.ok(empty >= 0 && deleted > empty);
  const rows = elements.filter((element) => element.tooltip !== undefined);
  assert.deepEqual(rows.map((element) => element.text),
    ["0️⃣ Zero", "1️⃣ First", "1\u20E3 Another", "2️⃣ Second", "🔟 Ten"]);
  assert.ok(rows.every((element) => element.tag === "div"));
  assert.equal(plugin.controller.state.kind, "ready");
  assert.ok(rows.every((element) =>
    /^(?:just now|\d+ (?:seconds?|minutes?|hours?|days?|months?|years?) ago)$/.test(element.tooltip ?? "")));
  assert.ok(rows.every((element) => !element.tooltip?.includes(element.text ?? "") &&
    !element.tooltip?.includes("Full <b>text</b>")));
  assert.equal(elements.some((element) => element.text === "1️⃣ First\nFull <b>text</b>"), false);
  const groups = view.contentEl.children.filter((element) => element.tag === "details");
  assert.deepEqual(groups.map((group) => group.children[0].text),
    ["0️⃣ (1)", "1️⃣ (2)", "2️⃣ (1)", "🔟 (1)"]);
  assert.ok(groups.every((group) => group.children[0].tag === "summary"));
  assert.deepEqual(groups[1].children.slice(1).map((element) => element.text),
    ["1️⃣ First", "1\u20E3 Another"]);
  assert.ok(groups.every((group) => group.children.slice(1).every((element) => element.tag === "div")));
  assert.equal(elements.some((element) => element.tag === "ul" || element.tag === "li"), false);
  assert.deepEqual(app.errors, []);
});

test("deleted card hover shows only relative dates at unit boundaries", () => {
  const now = Date.parse("2026-12-08T20:00:00.000Z");
  const app = { vault: new Vault(), workspace: new Workspace(), errors: [] };
  const { view } = startPlugin(app, () => now);
  const card: HistoryCard = {
    id: "a", line: "4️⃣ Card name", text: "4️⃣ Card name\nFull text",
    number: 4, originalNumber: 4, firstSeen: new Date(now).toISOString(),
    lastSeen: new Date(now).toISOString(), deletedAt: null, deletions: []
  };
  const day = 24 * 60 * 60 * 1000;
  const cases: Array<[number, string]> = [
    [999, "just now"],
    [1000, "1 second ago"],
    [59 * 1000, "59 seconds ago"],
    [60 * 1000, "1 minute ago"],
    [60 * 60 * 1000, "1 hour ago"],
    [day - 1000, "23 hours ago"],
    [day, "1 day ago"],
    [2 * day, "2 days ago"],
    [30 * day, "1 month ago"],
    [365 * day, "1 year ago"],
    [-day, "in 1 day"]
  ];
  for (const [age, expected] of cases) {
    view.render({
      kind: "ready", file: { path: "Test.canvas", name: "Test.canvas" }, entries: [], cards: [],
      deleted: [{ ...card, deletedAt: new Date(now - age).toISOString() }]
    });
    const rows = flatten(view.contentEl).filter((element) => element.tooltip !== undefined);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].tooltip, expected);
    assert.equal(rows[0].text, "4️⃣ Card name");
  }
});

test("deleted non-numbered cards appear in their own group in both list modes", async () => {
  const vault = new Vault();
  const file = await vault.create("Test.canvas", numberedCanvas([
    { id: "plain-a", text: "Plain <b>card</b>\nBody" },
    { id: "plain-b", text: "Other card" }
  ]));
  const workspace = new Workspace();
  workspace.active = new FileView("canvas", file);
  workspace.leaves.push({ view: workspace.active });
  const app = { vault, workspace, errors: [] };
  const { view } = startPlugin(app);
  await settle();
  vault.contents.set(file.path, "{}");
  vault.emit("modify", file);
  await settle();
  const groups = () => view.contentEl.children.filter((element) => element.tag === "details");
  assert.deepEqual(groups().map((group) => group.children[0].text),
    ["1️⃣ (1)", "2️⃣ (1)", "Non-numbered (2)"]);
  const nonNumbered = groups()[2];
  assert.equal(nonNumbered.children[0].tag, "summary");
  assert.deepEqual(nonNumbered.children.slice(1).map((element) => element.text),
    ["Plain <b>card</b>", "Other card"]);
  assert.ok(nonNumbered.children.slice(1).every((element) =>
    element.cls === "canvas-card-list-card" && element.tooltip !== undefined && element.children.length === 0));
  const toggle = flatten(view.contentEl).find((element) => element.tag === "button" && element.text === "All cards");
  assert.ok(toggle);
  toggle.click();
  assert.equal(groups()[2].children[0].text, "Non-numbered (2)");
  vault.contents.set(file.path, numberedCanvas([
    { id: "plain-a", text: "Plain <b>card</b>\nBody" },
    { id: "plain-b", text: "Other card" }
  ]));
  vault.emit("modify", file);
  await settle();
  assert.equal(groups().length, 0);
  assert.ok(flatten(view.contentEl).some((element) => element.text === "No deleted cards."));
  assert.deepEqual(app.errors, []);
});

test("sidebar toggles between numbered and all cards and keeps the selected list on refresh", async () => {
  const vault = new Vault();
  const top = { id: "top", type: "text", text: "1️⃣ Top\nFull text", x: 0, y: -100 };
  const bottom = { id: "bottom", type: "text", text: "Plain <b>bottom</b>\nBody", x: 0, y: 100 };
  const file = await vault.create("Test.canvas", JSON.stringify({ nodes: [
    top, bottom,
    { id: "file", type: "file", file: "Note.md", x: 0, y: 0 }
  ] }));
  const workspace = new Workspace();
  workspace.active = new FileView("canvas", file);
  workspace.leaves.push({ view: workspace.active });
  const app = { vault, workspace, errors: [] };
  const { view } = startPlugin(app);
  await settle();
  const select = (label: string) => {
    const button = flatten(view.contentEl).find((element) => element.tag === "button" && element.text === label);
    assert.ok(button);
    button.click();
  };
  const list = () => {
    const section = view.contentEl.children.find((element) => element.tag === "section");
    assert.ok(section);
    return section;
  };
  assert.deepEqual(list().children.map((element) => element.text), ["1️⃣ Top"]);
  assert.deepEqual(flatten(view.contentEl).filter((element) => element.tag === "button")
    .map((button) => [button.text, button.attributes.get("aria-pressed")]),
  [["Numbered cards", "true"], ["All cards", "false"]]);
  select("All cards");
  const section = list();
  assert.ok(section);
  assert.equal(section.attributes.get("aria-label"), "All cards");
  assert.deepEqual(section.children.map((element) => element.text),
    ["Plain <b>bottom</b>", "Note.md", "1️⃣ Top"]);
  assert.equal(flatten(view.contentEl).filter((element) => element.text === "1️⃣ Top").length, 1);
  assert.deepEqual(flatten(view.contentEl).filter((element) => element.tag === "button")
    .map((button) => button.attributes.get("aria-pressed")), ["false", "true"]);
  const index = view.contentEl.children.indexOf(section);
  assert.equal(view.contentEl.children[index + 1].text, "Deleted cards");

  vault.contents.set(file.path, JSON.stringify({ nodes: [
    { ...top, y: 200 }, bottom
  ] }));
  vault.emit("modify", file);
  await settle();
  assert.deepEqual(list().children.map((element) => element.text),
    ["1️⃣ Top", "Plain <b>bottom</b>"]);
  select("Numbered cards");
  assert.deepEqual(list().children.map((element) => element.text), ["1️⃣ Top"]);
  select("All cards");

  vault.contents.set(file.path, '{"nodes":[]}');
  vault.emit("modify", file);
  await settle();
  assert.equal(list().children[0].text, "No cards found.");
  assert.equal(flatten(view.contentEl).filter((element) => element.tooltip !== undefined).length, 3);
  select("Numbered cards");
  assert.equal(list().children[0].text, "No numbered text cards found.");
  assert.equal(flatten(view.contentEl).filter((element) => element.tooltip !== undefined).length, 3);
  assert.deepEqual(app.errors, []);
});

test("sidebar renders plain-text card boxes with current colors and preserves deleted colors", async () => {
  const vault = new Vault();
  const nodes = [
    ...["1", "2", "3", "4", "5", "6", "#12aBcF"].map((color, index) => ({
      id: `color-${index}`, type: "text", text: `1️⃣ **${color}** <b>literal</b>\nBody`,
      color, x: 0, y: index
    })),
    { id: "neutral", type: "file", file: "Folder/Note.md", x: 0, y: 8 }
  ];
  const file = await vault.create("Colors.canvas", JSON.stringify({ nodes }));
  const workspace = new Workspace();
  workspace.active = new FileView("canvas", file);
  workspace.leaves.push({ view: workspace.active });
  const app = { vault, workspace, errors: [] };
  const { view } = startPlugin(app);
  await settle();
  const boxes = () => flatten(view.contentEl).filter((element) => element.cls === "canvas-card-list-card");
  assert.equal(boxes().length, 7);
  const colors = boxes().slice(0, 7).map((element) => element.properties.get("--canvas-card-list-color"));
  assert.deepEqual(colors, [
    ...["red", "orange", "yellow", "green", "cyan", "purple"].map((color, index) =>
      `var(--canvas-color-${index + 1}, rgb(var(--color-${color}-rgb)))`),
    "#12aBcF"
  ]);
  assert.equal(boxes()[0].text, "1️⃣ **1** <b>literal</b>");
  assert.ok(boxes().every((element) => element.children.length === 0));
  const allButton = flatten(view.contentEl).find((element) => element.tag === "button" && element.text === "All cards");
  assert.ok(allButton);
  allButton.click();
  assert.equal(boxes().length, 8);
  assert.equal(boxes().find((element) => element.text === "Folder/Note.md")?.properties.size, 0);
  const numberedButton = flatten(view.contentEl).find((element) => element.tag === "button" &&
    element.text === "Numbered cards");
  assert.ok(numberedButton);
  numberedButton.click();

  vault.contents.set(file.path, JSON.stringify({ nodes: [
    { ...nodes[0], color: "#abcdef" },
    { ...nodes[1], color: undefined }
  ] }));
  vault.emit("modify", file);
  await settle();
  assert.equal(boxes()[0].properties.get("--canvas-card-list-color"), "#abcdef");
  assert.equal(boxes()[1].properties.size, 0);
  assert.equal(boxes().filter((element) => element.tooltip !== undefined).length, 6);
  const deletedCustom = boxes().find((element) => element.tooltip !== undefined &&
    element.text?.includes("#12aBcF"));
  assert.equal(deletedCustom?.properties.get("--canvas-card-list-color"), "#12aBcF");
  assert.deepEqual(app.errors, []);
});

test("plugin tracks background changes, undo, rename and offline deletion after restart", async () => {
  const vault = new Vault();
  const file = await vault.create("Test.canvas", numberedCanvas());
  const workspace = new Workspace();
  workspace.active = new FileView("canvas", file);
  workspace.leaves.push({ view: workspace.active });
  const app = { vault, workspace, errors: [] };
  const { plugin } = startPlugin(app);
  await settle();

  workspace.active = new FileView("markdown", null);
  workspace.handlers.get("active-leaf-change")?.({ view: workspace.active });
  assert.equal(plugin.controller.state.kind, "no-canvas");
  vault.contents.set(file.path, "{}");
  vault.emit("modify", file);
  await settle();
  let note = await readHistory(vault, file.path);
  assert.equal(parseHistory(note).cards.filter((card) => card.deletedAt !== null).length, 2);

  vault.contents.set(file.path, numberedCanvas());
  vault.emit("modify", file);
  await settle();
  note = await readHistory(vault, file.path);
  assert.ok(parseHistory(note).cards.every((card) => card.deletedAt === null &&
    card.deletions[0].restoredAt !== null));

  await vault.rename(file, "Renamed.canvas");
  await settle();
  assert.equal(vault.files.has(historyPath("Test.canvas")), false);
  note = await readHistory(vault, file.path);
  assert.equal(parseHistory(note).canvasPath, "Renamed.canvas");
  plugin.onunload();
  vault.handlers.clear();

  vault.contents.set(file.path, "{}");
  const restartedApp = { vault, workspace: new Workspace(), errors: [] };
  startPlugin(restartedApp);
  await settle();
  note = await readHistory(vault, file.path);
  assert.ok(parseHistory(note).cards.every((card) => card.deletedAt !== null &&
    card.deletions.length === 2));
  assert.deepEqual(app.errors, []);
  assert.deepEqual(restartedApp.errors, []);
});
