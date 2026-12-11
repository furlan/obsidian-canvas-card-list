import { CanvasCard, CanvasEntry, parseCanvas } from "./canvas";
import { HistoryCard, TrackedCanvas } from "./history";

export interface CanvasFile {
  path: string;
  name: string;
}

export type CanvasState =
  | { kind: "no-canvas" }
  | { kind: "loading"; file: CanvasFile }
  | { kind: "ready"; file: CanvasFile; entries: CanvasEntry[]; cards: CanvasCard[]; deleted: HistoryCard[] }
  | { kind: "error"; file: CanvasFile; message: string };

export class CanvasController<T extends CanvasFile> {
  private file: T | null = null;
  private generation = 0;
  state: CanvasState = { kind: "no-canvas" };

  constructor(
    private readonly read: (file: T) => Promise<string>,
    private readonly changed: (state: CanvasState) => void,
    private readonly loadHistory?: (file: T) => Promise<TrackedCanvas>
  ) {}

  getFile(): T | null {
    return this.file;
  }

  setFile(file: T | null): void {
    this.file = file;
    if (file) {
      void this.refresh();
    } else {
      this.generation++;
      this.publish({ kind: "no-canvas" });
    }
  }

  async refresh(): Promise<void> {
    const file = this.file;
    if (!file) return;
    const generation = ++this.generation;
    this.publish({ kind: "loading", file });
    let entries: CanvasEntry[];
    let cards: CanvasCard[];
    let deleted: HistoryCard[] = [];
    try {
      if (this.loadHistory) {
        ({ entries, cards, deleted } = await this.loadHistory(file));
      } else {
        ({ entries, cards } = parseCanvas(await this.read(file)));
      }
    } catch (error: unknown) {
      if (generation === this.generation) {
        const message = error instanceof Error ? error.message : String(error);
        this.publish({ kind: "error", file, message });
      }
      return;
    }
    if (generation === this.generation) {
      this.publish({ kind: "ready", file, entries, cards, deleted });
    }
  }

  dispose(): void {
    this.generation++;
    this.file = null;
  }

  private publish(state: CanvasState): void {
    this.state = state;
    this.changed(state);
  }
}
