import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { context } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const production = process.argv[2] === "production";

if (production) {
  const require = createRequire(import.meta.url);
  execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "--noEmit"], {
    cwd: root,
    stdio: "inherit"
  });
}

const build = await context({
  absWorkingDir: root,
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian"],
  format: "cjs",
  target: "es2021",
  outfile: "main.js",
  sourcemap: production ? false : "inline",
  logLevel: "info"
});

if (production) {
  await build.rebuild();
  await build.dispose();
} else {
  await build.watch();
}
