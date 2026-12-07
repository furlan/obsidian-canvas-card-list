import { FileView, ItemView, Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { CanvasController, CanvasState } from "./canvas-controller";

const VIEW_TYPE = "canvas-worktree-list";

class CanvasListView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private readonly plugin: CanvasWorktreePlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Canvas worktree list";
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
    container.createEl("h4", { text: "Canvas worktree list" });

    if (state.kind === "no-canvas") {
      container.createEl("p", { text: "Open a Canvas to list its numbered text cards." });
      return;
    }

    container.createEl("p", { text: state.file.name });
    if (state.kind === "loading") {
      container.createEl("p", { text: "Loading Canvas…" });
    } else if (state.kind === "error") {
      container.createEl("p", { text: `Could not read Canvas: ${state.message}` });
    } else if (state.entries.length === 0) {
      container.createEl("p", { text: "No numbered text cards found." });
    } else {
      const list = container.createEl("ul");
      for (const entry of state.entries) {
        list.createEl("li", { text: entry.line });
      }
    }
  }
}

export default class CanvasWorktreePlugin extends Plugin {
  controller = new CanvasController<TFile>(
    (file) => this.app.vault.cachedRead(file),
    (state) => this.renderViews(state)
  );

  onload(): void {
    this.registerView(VIEW_TYPE, (leaf) => new CanvasListView(leaf, this));
    this.addCommand({
      id: "open-canvas-worktree-list",
      name: "Open Canvas worktree list",
      callback: async () => {
        try {
          await this.openView();
        } catch (error: unknown) {
          console.error("Could not open the Canvas worktree list sidebar:", error);
          new Notice("Could not open the Canvas worktree list sidebar. See the console for details.");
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
      if (file === this.controller.getFile()) void this.controller.refresh();
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFile && (file === this.controller.getFile() ||
          oldPath === this.controller.getFile()?.path)) {
        this.controller.setFile(file);
      }
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (file === this.controller.getFile()) this.controller.setFile(null);
    }));

    this.app.workspace.onLayoutReady(() => {
      const view = this.app.workspace.getActiveViewOfType(FileView);
      if (view?.getViewType() === "canvas" && view.file) this.controller.setFile(view.file);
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

  private async openView(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      const rightLeaf = this.app.workspace.getRightLeaf(false);
      if (!rightLeaf) {
        new Notice("Could not open the Canvas worktree list sidebar.");
        return;
      }
      leaf = rightLeaf;
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }
}
