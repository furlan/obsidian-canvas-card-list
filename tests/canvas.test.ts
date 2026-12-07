import assert from "node:assert/strict";
import { test } from "node:test";
import { extractEntries } from "../src/canvas";
import { CanvasController, CanvasState } from "../src/canvas-controller";

test("extracts first lines of numbered text cards and sorts by number and position", () => {
  const entries = extractEntries(JSON.stringify({ nodes: [
    { type: "text", text: "2️⃣ Second\nextra", x: 0, y: 0 },
    { type: "text", text: "1️⃣ Lower\r\nextra", x: 1, y: 20 },
    { type: "text", text: "1\u20e3 Upper right", x: 20, y: 10 },
    { type: "text", text: "1️⃣ Upper left", x: 10, y: 10 },
    { type: "text", text: "🔟 Ten", x: 0, y: 0 },
    { type: "text", text: "0️⃣ Zero", x: 0, y: 0 },
    { type: "text", text: " 1️⃣ Indented", x: 0, y: 0 },
    { type: "text", text: "One\n1️⃣ Later", x: 0, y: 0 },
    { type: "file", file: "1️⃣ Note.md", x: 0, y: 0 },
    { type: "group", label: "1️⃣ Group", x: 0, y: 0 }
  ] }));
  assert.deepEqual(entries.map((entry) => entry.line), [
    "0️⃣ Zero", "1️⃣ Upper left", "1\u20e3 Upper right", "1️⃣ Lower", "2️⃣ Second", "🔟 Ten"
  ]);
});

test("handles empty canvases and reports invalid data", () => {
  assert.deepEqual(extractEntries("{}"), []);
  assert.throws(() => extractEntries("{"), SyntaxError);
  assert.throws(() => extractEntries('{"nodes":{}}'), /nodes must be an array/);
  assert.throws(() => extractEntries('{"nodes":[{"type":"text","text":"1️⃣ Missing position"}]}'), /position/);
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
  pending[1].resolve('{"nodes":[{"type":"text","text":"2️⃣ New","x":0,"y":0}]}');
  await Promise.resolve();
  pending[0].resolve('{"nodes":[{"type":"text","text":"1️⃣ Old","x":0,"y":0}]}');
  await Promise.resolve();
  assert.equal(controller.state.kind, "ready");
  if (controller.state.kind === "ready") {
    assert.equal(controller.state.file.path, second.path);
    assert.equal(controller.state.entries[0].line, "2️⃣ New");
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
  pending[1]('{"nodes":[{"type":"text","text":"1️⃣ Updated","x":0,"y":0}]}');
  await refresh;
  pending[0]("{}");
  await Promise.resolve();
  assert.equal(controller.state.kind, "ready");
  if (controller.state.kind === "ready") {
    assert.equal(controller.state.entries[0].line, "1️⃣ Updated");
  }
});
