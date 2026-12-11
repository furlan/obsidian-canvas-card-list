# Build and install

Requires Node.js and npm.

```sh
npm install
npm test
npm run build
npm run install:test-vault
```

The install command copies the built plugin into `test-vault/worktree-list-test-vault`. For another vault, copy `manifest.json`, `styles.css`, and the generated `main.js` into `<vault>/.obsidian/plugins/canvas-worktree-list/`. Enable **Canvas Card List** in Obsidian's community plugins settings.

Run `npm run build` before installing to ensure the bundle is current. For development, `npm run dev` rebuilds on changes.
