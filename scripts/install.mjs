import { accessSync, copyFileSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const obsidianDir = join(root, "test-vault", "worktree-list-test-vault", ".obsidian");
const pluginDir = join(obsidianDir, "plugins", "canvas-worktree-list");
const files = ["manifest.json", "main.js", "styles.css"];

if (!statSync(obsidianDir).isDirectory()) {
  throw new Error(`Not an Obsidian vault configuration directory: ${obsidianDir}`);
}
for (const file of files) accessSync(join(root, file));
mkdirSync(pluginDir, { recursive: true });
for (const file of files) copyFileSync(join(root, file), join(pluginDir, file));
console.log(`Installed Canvas Card List in ${pluginDir}`);
