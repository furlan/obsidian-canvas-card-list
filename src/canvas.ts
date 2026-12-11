export interface CanvasCard {
  id: string;
  line: string;
  x: number;
  y: number;
  color?: string;
}

export interface CanvasEntry extends CanvasCard {
  text: string;
  number: number;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isCanvasColor(value: unknown): value is string {
  return typeof value === "string" && /^(?:[1-6]|#[0-9a-f]{6})$/i.test(value);
}

export interface CanvasSnapshot {
  entries: CanvasEntry[];
  cards: CanvasCard[];
  nodes: Map<string, { text?: string; color?: string }>;
}

export function parseCanvas(content: string): CanvasSnapshot {
  const canvas: unknown = JSON.parse(content);
  if (!isRecord(canvas) || (canvas.nodes !== undefined && !Array.isArray(canvas.nodes))) {
    throw new Error("Invalid Canvas: nodes must be an array.");
  }

  const entries: CanvasEntry[] = [];
  const cards: CanvasCard[] = [];
  const nodes: CanvasSnapshot["nodes"] = new Map();
  for (const node of canvas.nodes ?? []) {
    if (!isRecord(node)) {
      throw new Error("Invalid Canvas: a node is not an object.");
    }
    if (typeof node.id !== "string" || !node.id || nodes.has(node.id)) {
      throw new Error("Invalid Canvas: node IDs must be nonempty and unique.");
    }
    if (node.color !== undefined && !isCanvasColor(node.color)) {
      throw new Error("Invalid Canvas: a node has an invalid color.");
    }
    const color = node.color;
    nodes.set(node.id, { color });
    if (typeof node.x !== "number" || !Number.isFinite(node.x) ||
        typeof node.y !== "number" || !Number.isFinite(node.y)) {
      throw new Error("Invalid Canvas: a node is missing position.");
    }
    let title: unknown;
    switch (node.type) {
      case "text": title = node.text; break;
      case "file": title = node.file; break;
      case "link": title = node.url; break;
      case "group": title = node.label === undefined ? "Untitled group" : node.label; break;
      default: throw new Error("Invalid Canvas: unsupported node type.");
    }
    if (typeof title !== "string") {
      throw new Error("Invalid Canvas: a node is missing its text, file, URL or label.");
    }
    const line = title.split(/\r\n|\n|\r/, 1)[0];
    cards.push({
      id: node.id, line: line || `Untitled ${node.type} card`, x: node.x, y: node.y, color
    });
    if (node.type !== "text") continue;
    if (typeof node.text !== "string") {
      throw new Error("Invalid Canvas: a text node is missing text or position.");
    }
    nodes.set(node.id, { text: node.text, color });

    const match = /^(?:([0-9])\uFE0F?\u20E3|(🔟))/u.exec(line);
    if (match) {
      entries.push({
        id: node.id,
        text: node.text,
        line,
        number: match[2] ? 10 : Number(match[1]),
        x: node.x,
        y: node.y,
        color
      });
    }
  }
  return {
    entries: entries.sort((a, b) => a.number - b.number || a.y - b.y || a.x - b.x),
    cards: cards.sort((a, b) => b.y - a.y || a.x - b.x),
    nodes
  };
}

export function extractEntries(content: string): CanvasEntry[] {
  return parseCanvas(content).entries;
}
