import assert from "node:assert/strict";
import { test } from "node:test";
import { extractEntries, parseCanvas } from "../src/canvas";
import { CanvasController, CanvasState } from "../src/canvas-controller";
import {
  CanvasHistory, HistoryStorage, HistoryTracker, canvasPathFromHistory,
  deletedCards, historyPath, parseHistory, reconcileHistory, renderHistory
} from "../src/history";

test("extracts first lines of numbered text cards and sorts by number and position", () => {
  const entries = extractEntries(JSON.stringify({ nodes: [
    { id: "second", type: "text", text: "2️⃣ Second\nextra", x: 0, y: 0 },
    { id: "lower", type: "text", text: "1️⃣ Lower\r\nextra", x: 1, y: 20 },
    { id: "right", type: "text", text: "1\u20e3 Upper right", x: 20, y: 10 },
    { id: "left", type: "text", text: "1️⃣ Upper left", x: 10, y: 10 },
    { id: "ten", type: "text", text: "🔟 Ten", x: 0, y: 0 },
    { id: "zero", type: "text", text: "0️⃣ Zero", x: 0, y: 0 },
    { id: "indented", type: "text", text: " 1️⃣ Indented", x: 0, y: 0 },
    { id: "later", type: "text", text: "One\n1️⃣ Later", x: 0, y: 0 },
    { id: "file", type: "file", file: "1️⃣ Note.md", x: 0, y: 0 },
    { id: "group", type: "group", label: "1️⃣ Group", x: 0, y: 0 }
  ] }));
  assert.deepEqual(entries.map((entry) => entry.line), [
    "0️⃣ Zero", "1️⃣ Upper left", "1\u20e3 Upper right", "1️⃣ Lower", "2️⃣ Second", "🔟 Ten"
  ]);
});

test("handles empty canvases and reports invalid data", () => {
  assert.deepEqual(extractEntries("{}"), []);
  assert.throws(() => extractEntries("{"), SyntaxError);
  assert.throws(() => extractEntries('{"nodes":{}}'), /nodes must be an array/);
  assert.throws(() => extractEntries('{"nodes":[{"id":"a","type":"text","text":"1️⃣ Missing position"}]}'), /position/);
  assert.throws(() => parseCanvas('{"nodes":[{"type":"text","text":"1️⃣ Missing ID","x":0,"y":0}]}'), /IDs/);
  assert.throws(() => parseCanvas('{"nodes":[{"id":"a","type":"group","x":0,"y":0},{"id":"a","type":"group","x":0,"y":0}]}'), /IDs/);
});

test("lists every card type bottom-to-top with left-to-right ties and untitled labels", () => {
  const snapshot = parseCanvas(JSON.stringify({ nodes: [
    { id: "numbered", type: "text", text: "1️⃣ Top\nBody", x: 0, y: -100 },
    { id: "file", type: "file", file: "Folder/Note.md", x: 20, y: 200 },
    { id: "plain", type: "text", text: "<b>Bottom</b>\r\nBody", x: 0, y: 300 },
    { id: "link", type: "link", url: "https://example.com", x: 10, y: 200 },
    { id: "group", type: "group", label: "Group", x: 0, y: 100 },
    { id: "empty", type: "text", text: "", x: 0, y: 0 },
    { id: "unlabeled", type: "group", x: 10, y: 0 }
  ] }));
  assert.deepEqual(snapshot.cards.map((card) => card.line), [
    "<b>Bottom</b>", "https://example.com", "Folder/Note.md", "Group",
    "Untitled text card", "Untitled group", "1️⃣ Top"
  ]);
  assert.deepEqual(snapshot.entries.map((entry) => entry.id), ["numbered"]);
  assert.deepEqual(parseCanvas("{}").cards, []);
  assert.throws(() => parseCanvas('{"nodes":[{"id":"a","type":"file","file":"Note.md"}]}'), /position/);
  assert.throws(() => parseCanvas('{"nodes":[{"id":"a","type":"link","x":0,"y":0}]}'), /URL/);
});

test("carries preset and custom colors across card types and rejects invalid colors", () => {
  const nodes = [
    { id: "text", type: "text", text: "1️⃣ Color", color: "1", x: 0, y: 0 },
    { id: "file", type: "file", file: "Note.md", color: "#aBc123", x: 0, y: 1 },
    { id: "link", type: "link", url: "https://example.com", color: "5", x: 0, y: 2 },
    { id: "group", type: "group", color: "6", x: 0, y: 3 }
  ];
  const snapshot = parseCanvas(JSON.stringify({ nodes }));
  assert.deepEqual(snapshot.cards.map((card) => card.color), ["6", "5", "#aBc123", "1"]);
  assert.equal(snapshot.entries[0].color, "1");
  for (const color of ["0", "7", "#abc", "#gg1234", "red", "", null, 1]) {
    assert.throws(() => parseCanvas(JSON.stringify({ nodes: [{ ...nodes[0], color }] })), /invalid color/);
  }
});

test("refreshes the selected file and rejects stale reads after switching or clearing", async () => {
  type File = { path: string; name: string };
  const pending: Array<{ file: File; resolve: (content: string) => void }> = [];
  const states: CanvasState[] = [];
  const controller = new CanvasController<File>(
    (file) => new Promise((resolve) => pending.push({ file, resolve })),
    (state) => states.push(state)
  );
  const first = { path: "first.canvas", name: "first.canvas" };
  const second = { path: "second.canvas", name: "second.canvas" };
  controller.setFile(first);
  controller.setFile(second);
  pending[1].resolve('{"nodes":[{"id":"new","type":"text","text":"2️⃣ New","x":0,"y":0}]}');
  await Promise.resolve();
  pending[0].resolve('{"nodes":[{"id":"old","type":"text","text":"1️⃣ Old","x":0,"y":0}]}');
  await Promise.resolve();
  assert.equal(controller.state.kind, "ready");
  if (controller.state.kind === "ready") {
    assert.equal(controller.state.file.path, second.path);
    assert.equal(controller.state.entries[0].line, "2️⃣ New");
    assert.deepEqual(controller.state.cards.map((card) => card.line), ["2️⃣ New"]);
  }
  const refresh = controller.refresh();
  controller.setFile(null);
  pending[2].resolve("{}");
  await refresh;
  assert.equal(controller.state.kind, "no-canvas");
  assert.equal(states.at(-1)?.kind, "no-canvas");
});

test("surfaces read and parse errors and allows a later refresh", async () => {
  let content = "{";
  const controller = new CanvasController(
    async () => content,
    () => {}
  );
  controller.setFile({ path: "a.canvas", name: "a.canvas" });
  await Promise.resolve();
  assert.equal(controller.state.kind, "error");
  content = "{}";
  await controller.refresh();
  assert.equal(controller.state.kind, "ready");

  const failing = new CanvasController(
    async () => { throw new Error("Read failed"); },
    () => {}
  );
  failing.setFile({ path: "a.canvas", name: "a.canvas" });
  await Promise.resolve();
  assert.equal(failing.state.kind, "error");
  if (failing.state.kind === "error") assert.equal(failing.state.message, "Read failed");
});

test("a newer refresh wins when reads complete out of order", async () => {
  const pending: Array<(content: string) => void> = [];
  const controller = new CanvasController(
    () => new Promise<string>((resolve) => pending.push(resolve)),
    () => {}
  );
  controller.setFile({ path: "a.canvas", name: "a.canvas" });
  const refresh = controller.refresh();
  pending[1]('{"nodes":[{"id":"updated","type":"text","text":"1️⃣ Updated","x":0,"y":0}]}');
  await refresh;
  pending[0]("{}");
  await Promise.resolve();
  assert.equal(controller.state.kind, "ready");
  if (controller.state.kind === "ready") {
    assert.equal(controller.state.entries[0].line, "1️⃣ Updated");
  }
});

const firstSeen = "2026-12-08T10:00:00.000Z";
const later = "2026-12-08T11:00:00.000Z";
const latest = "2026-12-08T12:00:00.000Z";

function canvas(...cards: Array<[string, string]>): string {
  return JSON.stringify({ nodes: cards.map(([id, text]) => ({
    id, type: "text", text, x: 0, y: 0
  })) });
}

function emptyHistory(path = "Test.canvas"): CanvasHistory {
  return { version: 1, canvasPath: path, cards: [] };
}

class MemoryHistoryStorage implements HistoryStorage {
  canvases = new Map<string, string>();
  notes = new Map<string, string>();
  failWrites = false;

  async readCanvas(path: string): Promise<string> {
    const content = this.canvases.get(path);
    if (content === undefined) throw new Error("Canvas not found");
    return content;
  }

  async readNote(path: string): Promise<string | null> {
    return this.notes.get(path) ?? null;
  }

  async updateNote(path: string, transform: (content: string | null) => string): Promise<string> {
    if (this.failWrites) throw new Error("Write failed");
    const content = transform(await this.readNote(path));
    this.notes.set(path, content);
    return content;
  }

  async renameNote(oldPath: string, newPath: string): Promise<void> {
    if (this.notes.has(newPath)) throw new Error("Destination already exists");
    const content = await this.readNote(oldPath);
    if (content === null) throw new Error("Note not found");
    this.notes.set(newPath, content);
    this.notes.delete(oldPath);
  }
}

test("history tracks IDs, full text, prefix removal, renumbering, deletion and undo", () => {
  let history = reconcileHistory(emptyHistory(), parseCanvas(canvas(
    ["a", "1️⃣ First\nFull text"], ["b", "1️⃣ Another card"]
  )), firstSeen);
  history = reconcileHistory(history, parseCanvas(canvas(["a", "No prefix\nStill tracked"])), later);
  assert.equal(history.cards[0].deletedAt, null);
  assert.equal(history.cards[0].text, "No prefix\nStill tracked");
  assert.equal(history.cards[0].line, "1️⃣ First");
  assert.equal(history.cards[1].deletedAt, later);
  assert.equal(history.cards[1].text, "1️⃣ Another card");

  history = reconcileHistory(history, parseCanvas(canvas(["b", "2️⃣ Restored\nBody"])), latest);
  assert.deepEqual(deletedCards(history).map((card) => card.id), ["a"]);
  assert.equal(history.cards[1].number, 2);
  assert.equal(history.cards[1].originalNumber, 1);
  assert.equal(history.cards[1].firstSeen, firstSeen);
  assert.equal(history.cards[1].lastSeen, latest);
  assert.deepEqual(history.cards[1].deletions, [{ detectedAt: later, restoredAt: latest }]);
  history = reconcileHistory(history, parseCanvas("{}"), latest);
  history = reconcileHistory(history, parseCanvas("{}"), latest);
  assert.equal(history.cards[1].deletions.length, 2);
});

test("history remains present when a tracked ID becomes a non-text node", () => {
  const history = reconcileHistory(emptyHistory(), parseCanvas(canvas(["a", "0️⃣ Card"])), firstSeen);
  const updated = reconcileHistory(history,
    parseCanvas('{"nodes":[{"id":"a","type":"file","file":"Note.md","x":0,"y":0}]}'), later);
  assert.equal(updated.cards[0].deletedAt, null);
  assert.equal(updated.cards[0].text, "0️⃣ Card");
});

test("non-numbered history tracks all card types through edits, offline deletion and undo", async () => {
  const storage = new MemoryHistoryStorage();
  const nodes = [
    { id: "text", type: "text", text: "Plain <b>card</b>\nFull text", color: "2", x: 0, y: 0 },
    { id: "file", type: "file", file: "Folder/Note.md", x: 0, y: 0 },
    { id: "link", type: "link", url: "https://example.com", x: 0, y: 0 },
    { id: "group", type: "group", label: "Group", x: 0, y: 0 },
    { id: "empty", type: "text", text: "", x: 0, y: 0 }
  ];
  storage.canvases.set("Test.canvas", JSON.stringify({ nodes }));
  const tracker = new HistoryTracker(storage, () => firstSeen);
  await tracker.refresh("Test.canvas");
  const edited = { ...nodes[0], text: "Edited card\nUpdated full text", color: "#abcdef" };
  storage.canvases.set("Test.canvas", JSON.stringify({ nodes: [edited, ...nodes.slice(1)] }));
  await tracker.refresh("Test.canvas");
  storage.canvases.set("Test.canvas", "{}");
  const restarted = new HistoryTracker(storage, () => later);
  const { deleted } = await restarted.refresh("Test.canvas");
  assert.equal(deleted.length, 5);
  assert.ok(deleted.every((card) => card.number === null && card.originalNumber === null));
  assert.deepEqual(deleted.map((card) => card.id), ["empty", "file", "group", "link", "text"]);
  const text = deleted.find((card) => card.id === "text");
  assert.equal(text?.line, "Edited card");
  assert.equal(text?.text, "Edited card\nUpdated full text");
  assert.equal(text?.color, "#abcdef");
  assert.equal(deleted.find((card) => card.id === "file")?.line, "Folder/Note.md");
  assert.equal(deleted.find((card) => card.id === "link")?.line, "https://example.com");
  assert.equal(deleted.find((card) => card.id === "group")?.line, "Group");
  assert.equal(deleted.find((card) => card.id === "empty")?.text, "");
  const note = await storage.readNote(historyPath("Test.canvas"));
  assert.ok(note);
  assert.equal(parseHistory(note).cards.length, 5);
  assert.ok(note.includes("Original number: Non-numbered; last numbered prefix: Non-numbered"));
  assert.throws(() => parseHistory(note.replace('"number":null', '"number":"unknown"')), /invalid/);
  storage.canvases.set("Test.canvas", JSON.stringify({ nodes }));
  assert.equal((await restarted.refresh("Test.canvas")).deleted.length, 0);
  const restored = await storage.readNote(historyPath("Test.canvas"));
  assert.ok(restored);
  assert.ok(parseHistory(restored).cards.every((card) => card.deletions[0].restoredAt === later));
});

test("a non-numbered card keeps its ID and first number after becoming numbered", () => {
  let history = reconcileHistory(emptyHistory(), parseCanvas(canvas(["a", "Plain card"])), firstSeen);
  history = reconcileHistory(history, parseCanvas(canvas(["a", "3️⃣ Now numbered"])), later);
  history = reconcileHistory(history, parseCanvas(canvas(["a", "No prefix"])), latest);
  history = parseHistory(renderHistory(reconcileHistory(history, parseCanvas("{}"), latest)));
  assert.equal(history.cards.length, 1);
  assert.equal(history.cards[0].number, 3);
  assert.equal(history.cards[0].originalNumber, 3);
  assert.equal(history.cards[0].line, "3️⃣ Now numbered");
  assert.equal(history.cards[0].text, "No prefix");
  assert.equal(history.cards[0].firstSeen, firstSeen);
});

test("history retains the last observed color through prefix removal, deletion and restart", () => {
  const snapshot = (color?: string, text = "1️⃣ Card") => parseCanvas(JSON.stringify({ nodes: [
    { id: "a", type: "text", text, color, x: 0, y: 0 }
  ] }));
  let history = reconcileHistory(emptyHistory(), snapshot("2"), firstSeen);
  history = reconcileHistory(history, snapshot("#Ab12cD", "No prefix"), later);
  history = parseHistory(renderHistory(reconcileHistory(history, parseCanvas("{}"), latest)));
  assert.equal(deletedCards(history)[0].color, "#Ab12cD");
  assert.throws(() => parseHistory(renderHistory(history).replace('"color":"#Ab12cD"', '"color":"bad"')),
    /metadata is invalid/);
  history = reconcileHistory(history, snapshot(), latest);
  assert.equal(history.cards[0].color, undefined);
  assert.deepEqual(parseHistory(renderHistory(history)), history);
});

test("deleted cards sort by most recent detection rather than emoji number", () => {
  let history = reconcileHistory(emptyHistory(), parseCanvas(canvas(
    ["a", "1️⃣ First"], ["b", "2️⃣ Second"]
  )), firstSeen);
  history = reconcileHistory(history, parseCanvas(canvas(["b", "2️⃣ Second"])), later);
  history = reconcileHistory(history, parseCanvas("{}"), latest);
  assert.deepEqual(deletedCards(history).map((card) => card.id), ["b", "a"]);
});

test("Markdown history round-trips arbitrary text and rejects unrelated or corrupt notes", () => {
  const text = "🔟 Card\n<!-- -->\n`````\n# Heading\n<script>";
  const history = reconcileHistory(emptyHistory("Folder/Test.canvas"),
    parseCanvas(canvas(["a", text])), firstSeen);
  const note = renderHistory(history);
  assert.deepEqual(parseHistory(note), history);
  assert.ok(note.includes("[Open Canvas](<Test.canvas>)"));
  assert.ok(note.includes("``````text\n" + text + "\n``````"));
  assert.throws(() => parseHistory("# My own note"), /refusing to overwrite/);
  assert.throws(() => parseHistory("<!-- canvas-card-history:v1\n{"), /incomplete/);
  assert.throws(() => parseHistory(note.replace('"version":1', '"version":2')), /invalid/);
  assert.throws(() => parseHistory(note.replace('"number":10', '"number":20')), /invalid/);
  assert.throws(() => parseHistory(note.replace('"deletedAt":null', '"deletedAt":"2026-12-08T11:00:00.000Z"')), /invalid/);
  assert.equal(canvasPathFromHistory(historyPath("Folder/Test.canvas")), "Folder/Test.canvas");
});

test("persistent history survives restart and malformed Canvas reads never delete cards", async () => {
  const storage = new MemoryHistoryStorage();
  storage.canvases.set("Test.canvas", canvas(["a", "1️⃣ Kept\nOriginal text"]));
  const tracker = new HistoryTracker(storage, () => firstSeen);
  await tracker.refresh("Test.canvas");
  const original = storage.notes.get(historyPath("Test.canvas"));
  storage.canvases.set("Test.canvas", "{");
  await assert.rejects(tracker.refresh("Test.canvas"), SyntaxError);
  assert.equal(storage.notes.get(historyPath("Test.canvas")), original);
  storage.canvases.set("Test.canvas", "{}");
  const restarted = new HistoryTracker(storage, () => later);
  const result = await restarted.refresh("Test.canvas");
  assert.equal(result.deleted[0].text, "1️⃣ Kept\nOriginal text");
  assert.equal(result.deleted[0].deletedAt, later);
});

test("history protects unrelated notes, reports write failures and recovers its queue", async () => {
  const storage = new MemoryHistoryStorage();
  storage.canvases.set("Test.canvas", canvas(["a", "1️⃣ Card"]));
  storage.notes.set(historyPath("Test.canvas"), "# Existing user note");
  const tracker = new HistoryTracker(storage, () => firstSeen);
  await assert.rejects(tracker.refresh("Test.canvas"), /refusing to overwrite/);
  assert.equal(storage.notes.get(historyPath("Test.canvas")), "# Existing user note");
  storage.notes.delete(historyPath("Test.canvas"));
  storage.failWrites = true;
  await assert.rejects(tracker.refresh("Test.canvas"), /Write failed/);
  storage.failWrites = false;
  const result = await tracker.refresh("Test.canvas");
  assert.equal(result.entries[0].id, "a");
  assert.deepEqual(result.deleted, []);
});

test("history serializes snapshots so a slow write cannot overwrite a newer deletion", async () => {
  const storage = new MemoryHistoryStorage();
  storage.canvases.set("Test.canvas", canvas(["a", "1️⃣ Card"]));
  const update = storage.updateNote.bind(storage);
  let release: () => void = () => { throw new Error("Write not started"); };
  let started: () => void = () => {};
  const writing = new Promise<void>((resolve) => { started = resolve; });
  storage.updateNote = async (path, transform) => {
    storage.updateNote = update;
    started();
    await new Promise<void>((resolve) => { release = resolve; });
    return update(path, transform);
  };
  const tracker = new HistoryTracker(storage, () => firstSeen);
  const first = tracker.refresh("Test.canvas");
  await writing;
  storage.canvases.set("Test.canvas", "{}");
  const second = tracker.refresh("Test.canvas");
  release();
  await first;
  const result = await second;
  assert.equal(result.deleted[0].id, "a");
});

test("Canvas rename moves history, rejects collisions, and supports an already moved folder", async () => {
  const storage = new MemoryHistoryStorage();
  storage.canvases.set("Test.canvas", canvas(["a", "1️⃣ Card"]));
  const tracker = new HistoryTracker(storage, () => firstSeen);
  await tracker.refresh("Test.canvas");
  storage.notes.set(historyPath("Taken.canvas"), "# User note");
  await assert.rejects(tracker.relocate("Test.canvas", "Taken.canvas"), /already exists/);
  assert.equal(storage.notes.get(historyPath("Taken.canvas")), "# User note");
  assert.ok(storage.notes.has(historyPath("Test.canvas")));
  await tracker.relocate("Test.canvas", "Renamed.canvas");
  assert.equal(storage.notes.has(historyPath("Test.canvas")), false);
  const renamed = await storage.readNote(historyPath("Renamed.canvas"));
  assert.ok(renamed);
  assert.equal(parseHistory(renamed).canvasPath, "Renamed.canvas");
  assert.equal(tracker.isTracked("Renamed.canvas"), true);

  storage.notes.set(historyPath("Folder/Renamed.canvas"), renamed);
  storage.notes.delete(historyPath("Renamed.canvas"));
  await tracker.relocate("Renamed.canvas", "Folder/Renamed.canvas");
  const moved = await storage.readNote(historyPath("Folder/Renamed.canvas"));
  assert.ok(moved);
  assert.equal(parseHistory(moved).canvasPath, "Folder/Renamed.canvas");
});

test("deleting an entire Canvas keeps its history and archives all tracked cards", async () => {
  const storage = new MemoryHistoryStorage();
  storage.canvases.set("Test.canvas", canvas(["a", "1️⃣ Card"], ["b", "2️⃣ Card"]));
  const tracker = new HistoryTracker(storage, () => firstSeen);
  await tracker.refresh("Test.canvas");
  storage.canvases.delete("Test.canvas");
  await tracker.deleteCanvas("Test.canvas");
  const note = await storage.readNote(historyPath("Test.canvas"));
  assert.ok(note);
  assert.deepEqual(deletedCards(parseHistory(note)).map((card) => card.id), ["a", "b"]);
});

test("controller exposes deleted history and surfaces persistence errors without stale state", async () => {
  let fail = false;
  const states: CanvasState[] = [];
  const card = reconcileHistory(emptyHistory(),
    parseCanvas(canvas(["a", "1️⃣ Deleted"])), firstSeen).cards[0];
  const controller = new CanvasController(async () => "{}",
    (state) => states.push(state), async () => {
      if (fail) throw new Error("History write failed");
      return { entries: [], cards: [], deleted: [{ ...card, deletedAt: later }] };
    });
  controller.setFile({ path: "Test.canvas", name: "Test.canvas" });
  await controller.refresh();
  assert.equal(controller.state.kind, "ready");
  if (controller.state.kind === "ready") assert.equal(controller.state.deleted[0].id, "a");
  fail = true;
  await controller.refresh();
  const failedState = states.at(-1);
  assert.ok(failedState);
  assert.equal(failedState.kind, "error");
  if (failedState.kind === "error") assert.match(failedState.message, /History write failed/);
});
