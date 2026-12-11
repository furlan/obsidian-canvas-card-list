import { FileView, ItemView, Notice, Plugin, TFile, WorkspaceLeaf, setTooltip } from "obsidian";
import { CanvasController, CanvasState } from "./canvas-controller";
import { HistoryCard, HistoryTracker, canvasPathFromHistory, historyPath } from "./history";

const VIEW_TYPE = "canvas-worktree-list";

function renderCard(container: HTMLElement, card: { line: string; color?: string }): HTMLElement {
  const row = container.createEl("div", { text: card.line, cls: "canvas-card-list-card" });
  if (card.color !== undefined) {
    const presets: Record<string, string> = {
      "1": "red", "2": "orange", "3": "yellow", "4": "green", "5": "cyan", "6": "purple"
    };
    const color = presets[card.color];
    row.style.setProperty("--canvas-card-list-color", color ?
      `var(--canvas-color-${card.color}, rgb(var(--color-${color}-rgb)))` : card.color);
  }
  return row;
}

function relativeDeletionTime(timestamp: string | null): string {
  const difference = timestamp === null ? NaN : Date.parse(timestamp) - Date.now();
  if (!Number.isFinite(difference)) {
    throw new Error("Deleted card has an invalid deletion timestamp.");
  }
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 365 * 24 * 60 * 60 * 1000],
    ["month", 30 * 24 * 60 * 60 * 1000],
    ["day", 24 * 60 * 60 * 1000],
    ["hour", 60 * 60 * 1000],
    ["minute", 60 * 1000],
    ["second", 1000]
  ];
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "always" });
  for (const [unit, duration] of units) {
    if (Math.abs(difference) >= duration) {
      return formatter.format(Math.trunc(difference / duration), unit);
    }
  }
  return "just now";
}

class CanvasListView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private readonly plugin: CanvasWorktreePlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Canvas Card List";
  }

  getIcon(): string {
    return "list-ordered";
  }

  async onOpen(): Promise<void> {
    this.render(this.plugin.controller.state);
  }

  render(state: CanvasState): void {
    const container = this.contentEl;
    container.empty();
    container.createEl("h4", { text: "Canvas Card List" });

    if (state.kind === "no-canvas") {
      container.createEl("p", { text: "Open a Canvas to list its cards." });
      return;
    }

    container.createEl("p", { text: state.file.name });
    if (state.kind === "loading") {
      container.createEl("p", { text: "Loading Canvas…" });
    } else if (state.kind === "error") {
      container.createEl("p", { text: `Could not load Canvas or history: ${state.message}` });
    } else {
      if (state.entries.length === 0) {
        container.createEl("p", { text: "No numbered text cards found." });
      }
      for (const entry of state.entries) {
        renderCard(container, entry);
      }
      const allCards = container.createEl("section");
      allCards.createEl("h5", { text: "All cards" });
      if (state.cards.length === 0) {
        allCards.createEl("p", { text: "No cards found." });
      }
      for (const card of state.cards) {
        renderCard(allCards, card);
      }
      container.createEl("h5", { text: "Deleted cards" });
      if (state.deleted.length === 0) {
        container.createEl("p", { text: "No deleted numbered cards." });
      }
      const groups = new Map<number, HistoryCard[]>();
      for (const card of state.deleted) {
        const cards = groups.get(card.number) ?? [];
        cards.push(card);
        groups.set(card.number, cards);
      }
      for (const [number, cards] of Array.from(groups).sort(([a], [b]) => a - b)) {
        const group = container.createEl("details");
        const emoji = number === 10 ? "🔟" : `${number}\uFE0F\u20E3`;
        group.createEl("summary", { text: `${emoji} (${cards.length})` });
        for (const card of cards) {
          const row = renderCard(group, card);
          setTooltip(row, relativeDeletionTime(card.deletedAt));
        }
      }
    }
  }
}

export default class CanvasWorktreePlugin extends Plugin {
  private history!: HistoryTracker;
  controller = new CanvasController<TFile>(
    (file) => this.app.vault.cachedRead(file),
    (state) => {
      this.renderViews(state);
      if (state.kind === "error") this.reportHistoryError(state.file.path, state.message);
    },
    (file) => this.history.refresh(file.path)
  );

  onload(): void {
    this.history = new HistoryTracker({
      readCanvas: async (path) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(`Canvas not found: ${path}`);
        return this.app.vault.read(file);
      },
      readNote: async (path) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file === null) return null;
        if (!(file instanceof TFile)) throw new Error(`History path is not a file: ${path}`);
        return this.app.vault.read(file);
      },
      updateNote: async (path, transform) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file === null) {
          const content = transform(null);
          await this.app.vault.create(path, content);
          return content;
        }
        if (!(file instanceof TFile)) throw new Error(`History path is not a file: ${path}`);
        return this.app.vault.process(file, transform);
      },
      renameNote: async (oldPath, newPath) => {
        if (this.app.vault.getAbstractFileByPath(newPath) !== null) {
          throw new Error(`History destination already exists: ${newPath}`);
        }
        const file = this.app.vault.getAbstractFileByPath(oldPath);
        if (!(file instanceof TFile)) throw new Error(`History note not found: ${oldPath}`);
        await this.app.vault.rename(file, newPath);
      }
    });
    this.registerView(VIEW_TYPE, (leaf) => new CanvasListView(leaf, this));
    this.addCommand({
      id: "open-canvas-worktree-list",
      name: "Open Canvas Card List",
      callback: async () => {
        try {
          await this.openView();
        } catch (error: unknown) {
          console.error("Could not open the Canvas Card List sidebar:", error);
          new Notice("Could not open the Canvas Card List sidebar. See the console for details.");
        }
      }
    });

    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      if (leaf?.view.getViewType() === VIEW_TYPE) return;
      const view = leaf?.view;
      const file = view instanceof FileView && view.getViewType() === "canvas" ? view.file : null;
      if (file !== this.controller.getFile()) this.controller.setFile(file);
    }));
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      const file = this.controller.getFile();
      if (file && !this.app.workspace.getLeavesOfType("canvas").some(
        (leaf) => leaf.view instanceof FileView && leaf.view.file === file
      )) {
        this.controller.setFile(null);
      }
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof TFile && file.extension === "canvas" && this.isTracked(file.path)) {
        void this.refreshTracked(file);
      }
    }));
    this.registerEvent(this.app.vault.on("create", (file) => {
      if (file instanceof TFile && file.extension === "canvas" && this.isTracked(file.path)) {
        void this.refreshTracked(file);
      }
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFile) {
        if (file.extension === "canvas" &&
            (file === this.controller.getFile() || this.isTracked(oldPath) ||
              this.isTracked(file.path))) {
          void this.relocateHistory(file, oldPath);
        }
      } else {
        for (const canvas of this.app.vault.getFiles()) {
          if (canvas.extension !== "canvas" || !canvas.path.startsWith(`${file.path}/`)) continue;
          const previous = oldPath + canvas.path.slice(file.path.length);
          if (this.isTracked(previous) || this.isTracked(canvas.path)) {
            void this.relocateHistory(canvas, previous);
          }
        }
      }
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (file === this.controller.getFile()) this.controller.setFile(null);
      if (file instanceof TFile && file.extension === "canvas" && this.isTracked(file.path)) {
        void this.history.deleteCanvas(file.path).catch((error: unknown) =>
          this.reportHistoryError(file.path, error));
      }
    }));

    this.app.workspace.onLayoutReady(() => {
      const view = this.app.workspace.getActiveViewOfType(FileView);
      if (view?.getViewType() === "canvas" && view.file) this.controller.setFile(view.file);
      for (const note of this.app.vault.getFiles()) {
        const path = canvasPathFromHistory(note.path);
        if (path === null) continue;
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
          if (file !== this.controller.getFile()) void this.refreshTracked(file);
        } else if (file === null) {
          void this.history.deleteCanvas(path).catch((error: unknown) =>
            this.reportHistoryError(path, error));
        }
      }
    });
  }

  onunload(): void {
    this.controller.dispose();
  }

  private renderViews(state: CanvasState): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof CanvasListView) leaf.view.render(state);
    }
  }

  private isTracked(path: string): boolean {
    return this.history.isTracked(path) ||
      this.app.vault.getAbstractFileByPath(historyPath(path)) !== null;
  }

  private async refreshTracked(file: TFile): Promise<void> {
    if (file === this.controller.getFile()) {
      await this.controller.refresh();
    } else {
      try {
        await this.history.refresh(file.path);
      } catch (error: unknown) {
        this.reportHistoryError(file.path, error);
      }
    }
  }

  private async relocateHistory(file: TFile, oldPath: string): Promise<void> {
    try {
      await this.history.relocate(oldPath, file.path);
      await this.refreshTracked(file);
    } catch (error: unknown) {
      this.reportHistoryError(file.path, error);
    }
  }

  private reportHistoryError(path: string, error: unknown): void {
    console.error(`Could not track Canvas card history for ${path}:`, error);
    new Notice(`Could not track Canvas card history for ${path}. See the console for details.`);
  }

  private async openView(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      const rightLeaf = this.app.workspace.getRightLeaf(false);
      if (!rightLeaf) {
        new Notice("Could not open the Canvas Card List sidebar.");
        return;
      }
      leaf = rightLeaf;
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }
}
