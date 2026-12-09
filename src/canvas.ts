export interface CanvasEntry {
  id: string;
  text: string;
  line: string;
  number: number;
  x: number;
  y: number;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface CanvasSnapshot {
  entries: CanvasEntry[];
  nodes: Map<string, { text?: string }>;
}

export function parseCanvas(content: string): CanvasSnapshot {
  const canvas: unknown = JSON.parse(content);
  if (!isRecord(canvas) || (canvas.nodes !== undefined && !Array.isArray(canvas.nodes))) {
    throw new Error("Invalid Canvas: nodes must be an array.");
  }

  const entries: CanvasEntry[] = [];
  const nodes: CanvasSnapshot["nodes"] = new Map();
  for (const node of canvas.nodes ?? []) {
    if (!isRecord(node)) {
      throw new Error("Invalid Canvas: a node is not an object.");
    }
    if (typeof node.id !== "string" || !node.id || nodes.has(node.id)) {
      throw new Error("Invalid Canvas: node IDs must be nonempty and unique.");
    }
    nodes.set(node.id, {});
    if (node.type !== "text") continue;
    if (typeof node.text !== "string" ||
        typeof node.x !== "number" || !Number.isFinite(node.x) ||
        typeof node.y !== "number" || !Number.isFinite(node.y)) {
      throw new Error("Invalid Canvas: a text node is missing text or position.");
    }
    nodes.set(node.id, { text: node.text });

    const line = node.text.split(/\r\n|\n|\r/, 1)[0];
    const match = /^(?:([0-9])\uFE0F?\u20E3|(🔟))/u.exec(line);
    if (match) {
      entries.push({
        id: node.id,
        text: node.text,
        line,
        number: match[2] ? 10 : Number(match[1]),
        x: node.x,
        y: node.y
      });
    }
  }
  return {
    entries: entries.sort((a, b) => a.number - b.number || a.y - b.y || a.x - b.x),
    nodes
  };
}

export function extractEntries(content: string): CanvasEntry[] {
  return parseCanvas(content).entries;
}
