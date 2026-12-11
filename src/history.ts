import { CanvasCard, CanvasEntry, CanvasSnapshot, isCanvasColor, isRecord, parseCanvas } from "./canvas";

const HISTORY_SUFFIX = "-history.md";
const MARKER = "<!-- canvas-card-history:v1\n";

export interface CardDeletion {
  detectedAt: string;
  restoredAt: string | null;
}

export interface HistoryCard {
  id: string;
  color?: string;
  line: string;
  text: string;
  number: number | null;
  originalNumber: number | null;
  firstSeen: string;
  lastSeen: string;
  deletedAt: string | null;
  deletions: CardDeletion[];
}

export interface CanvasHistory {
  version: 1;
  canvasPath: string;
  cards: HistoryCard[];
}

export interface HistoryStorage {
  readCanvas(path: string): Promise<string>;
  readNote(path: string): Promise<string | null>;
  updateNote(path: string, transform: (content: string | null) => string): Promise<string>;
  renameNote(oldPath: string, newPath: string): Promise<void>;
}

export interface TrackedCanvas {
  entries: CanvasEntry[];
  cards: CanvasCard[];
  deleted: HistoryCard[];
}

export function historyPath(canvasPath: string): string {
  return `${canvasPath}${HISTORY_SUFFIX}`;
}

export function canvasPathFromHistory(path: string): string | null {
  return path.endsWith(`.canvas${HISTORY_SUFFIX}`) ? path.slice(0, -HISTORY_SUFFIX.length) : null;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function isNumberEmoji(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10;
}

function isHistoryCard(value: unknown): value is HistoryCard {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id ||
      typeof value.line !== "string" || typeof value.text !== "string" ||
      !(value.color === undefined || isCanvasColor(value.color)) ||
      !(value.number === null || isNumberEmoji(value.number)) ||
      !(value.originalNumber === null || isNumberEmoji(value.originalNumber)) ||
      ((value.number === null) !== (value.originalNumber === null)) ||
      !isTimestamp(value.firstSeen) || !isTimestamp(value.lastSeen) ||
      !(value.deletedAt === null || isTimestamp(value.deletedAt)) ||
      !Array.isArray(value.deletions)) return false;
  if (!value.deletions.every((event: unknown) => isRecord(event) &&
      isTimestamp(event.detectedAt) &&
      (event.restoredAt === null || isTimestamp(event.restoredAt)))) return false;
  const events: CardDeletion[] = value.deletions;
  return events.every((event, index) => event.restoredAt !== null ||
    (index === events.length - 1 && event.detectedAt === value.deletedAt)) &&
    (value.deletedAt === null || events.at(-1)?.detectedAt === value.deletedAt &&
      events.at(-1)?.restoredAt === null);
}

export function parseHistory(content: string): CanvasHistory {
  if (!content.startsWith(MARKER)) {
    throw new Error("History note is not plugin-managed; refusing to overwrite it.");
  }
  const end = content.indexOf("\n-->", MARKER.length);
  if (end < 0) throw new Error("History note metadata is incomplete.");
  const data: unknown = JSON.parse(content.slice(MARKER.length, end));
  if (!isRecord(data) || data.version !== 1 || typeof data.canvasPath !== "string" ||
      !data.canvasPath.endsWith(".canvas") || !Array.isArray(data.cards) ||
      !data.cards.every(isHistoryCard)) {
    throw new Error("History note metadata is invalid.");
  }
  const cards: HistoryCard[] = data.cards;
  if (new Set(cards.map((card) => card.id)).size !== cards.length) {
    throw new Error("History note contains duplicate card IDs.");
  }
  return { version: 1, canvasPath: data.canvasPath, cards };
}

export function reconcileHistory(
  history: CanvasHistory, snapshot: CanvasSnapshot, timestamp: string
): CanvasHistory {
  const numbered = new Map(snapshot.entries.map((entry) => [entry.id, entry]));
  const present = new Map(snapshot.cards.map((card) => [card.id, card]));
  const cards = history.cards.map((previous): HistoryCard => {
    const card = { ...previous, deletions: previous.deletions.map((event) => ({ ...event })) };
    const current = present.get(card.id);
    if (!current) {
      if (card.deletedAt === null) {
        card.deletedAt = timestamp;
        card.deletions.push({ detectedAt: timestamp, restoredAt: null });
      }
      return card;
    }
    if (card.deletedAt !== null) {
      card.deletions[card.deletions.length - 1].restoredAt = timestamp;
      card.deletedAt = null;
    }
    card.lastSeen = timestamp;
    if (current.color === undefined) delete card.color;
    else card.color = current.color;
    const text = snapshot.nodes.get(card.id)?.text;
    if (text !== undefined) card.text = text;
    const entry = numbered.get(card.id);
    if (entry) {
      card.line = entry.line;
      card.number = entry.number;
      card.originalNumber ??= entry.number;
    } else if (card.number === null) {
      card.line = current.line;
      card.text = text ?? current.line;
    }
    present.delete(card.id);
    return card;
  });
  for (const current of present.values()) {
    const number = numbered.get(current.id)?.number ?? null;
    cards.push({
      id: current.id, line: current.line, text: snapshot.nodes.get(current.id)?.text ?? current.line,
      ...(current.color === undefined ? {} : { color: current.color }),
      number, originalNumber: number,
      firstSeen: timestamp, lastSeen: timestamp, deletedAt: null, deletions: []
    });
  }
  return { ...history, cards };
}

export function deletedCards(history: CanvasHistory): HistoryCard[] {
  return history.cards.filter((card): card is HistoryCard & { deletedAt: string } =>
    card.deletedAt !== null)
    .sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt) ||
      (a.number ?? 11) - (b.number ?? 11) || a.id.localeCompare(b.id));
}

function fencedText(text: string): string {
  let longest = 2;
  for (const match of text.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

export function renderHistory(history: CanvasHistory): string {
  const metadata = JSON.stringify(history).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  const link = encodeURI(history.canvasPath.slice(history.canvasPath.lastIndexOf("/") + 1))
    .replace(/[!'()*[\]]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const lines = [
    `${MARKER}${metadata}\n-->`,
    "# Canvas card history", "",
    `Canvas: [Open Canvas](<${link}>)`, "",
    "Managed by Canvas Card List. Do not edit this note; manual edits may be replaced.", "",
    "Deletion timestamps record detection, not necessarily the actual time of deletion.", "",
    "## Deleted cards", ""
  ];
  const append = (cards: HistoryCard[]) => {
    if (cards.length === 0) lines.push("None.", "");
    for (const card of cards) {
      lines.push(fencedText(card.line), "",
        `Node ID: ${card.id}`, "",
        `Original number: ${card.originalNumber ?? "Non-numbered"}; last numbered prefix: ${card.number ?? "Non-numbered"}`, "",
        `First seen: ${card.firstSeen}; last seen: ${card.lastSeen}`, "",
        `Deletion detected: ${card.deletedAt ?? "Not currently deleted"}`, "",
        "### Full card text", "", fencedText(card.text), "");
      if (card.deletions.length > 0) {
        lines.push("### Deletion / restoration history", "");
        for (const event of card.deletions) {
          lines.push(`Deleted: ${event.detectedAt}; restored: ${event.restoredAt ?? "Not restored"}`, "");
        }
      }
      lines.push("---", "");
    }
  };
  append(deletedCards(history));
  lines.push("## Present tracked cards", "");
  append(history.cards.filter((card) => card.deletedAt === null));
  return lines.join("\n");
}

export class HistoryTracker {
  private pending: Promise<void> = Promise.resolve();
  private tracked = new Set<string>();

  constructor(
    private readonly storage: HistoryStorage,
    private readonly now: () => string = () => new Date().toISOString()
  ) {}

  isTracked(path: string): boolean {
    return this.tracked.has(path);
  }

  refresh(path: string): Promise<TrackedCanvas> {
    this.tracked.add(path);
    return this.enqueue(async () => {
      const snapshot = parseCanvas(await this.storage.readCanvas(path));
      return this.saveSnapshot(path, snapshot);
    });
  }

  deleteCanvas(path: string): Promise<void> {
    return this.enqueue(async () => {
      await this.saveSnapshot(path, { entries: [], cards: [], nodes: new Map() });
    });
  }

  relocate(oldPath: string, newPath: string): Promise<void> {
    return this.enqueue(async () => {
      const oldNote = historyPath(oldPath);
      const newNote = historyPath(newPath);
      const content = await this.storage.readNote(oldNote);
      if (content !== null) {
        const history = parseHistory(content);
        if (history.canvasPath !== oldPath) throw new Error("History belongs to another Canvas.");
        await this.storage.renameNote(oldNote, newNote);
      }
      // A folder move may already have moved the companion note alongside the Canvas.
      if (content !== null || await this.storage.readNote(newNote) !== null) {
        await this.storage.updateNote(newNote, (current) => {
          if (current === null) throw new Error("History note disappeared during rename.");
          const history = parseHistory(current);
          if (history.canvasPath !== oldPath && history.canvasPath !== newPath) {
            throw new Error("History belongs to another Canvas.");
          }
          return renderHistory({ ...history, canvasPath: newPath });
        });
        this.tracked.add(newPath);
      } else if (this.tracked.has(oldPath)) {
        this.tracked.add(newPath);
      }
      this.tracked.delete(oldPath);
    });
  }

  private async saveSnapshot(path: string, snapshot: CanvasSnapshot): Promise<TrackedCanvas> {
    const timestamp = this.now();
    const content = await this.storage.updateNote(historyPath(path), (previous) => {
      const history: CanvasHistory = previous === null ?
        { version: 1, canvasPath: path, cards: [] } : parseHistory(previous);
      if (history.canvasPath !== path) throw new Error("History belongs to another Canvas.");
      return renderHistory(reconcileHistory(history, snapshot, timestamp));
    });
    return { entries: snapshot.entries, cards: snapshot.cards, deleted: deletedCards(parseHistory(content)) };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    // Keep the queue usable after failure; the returned promise still rejects for the caller.
    this.pending = result.then(() => {}, () => {});
    return result;
  }
}
