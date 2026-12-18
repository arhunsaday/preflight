import { build } from "esbuild";
await build({
  entryPoints: ["desktop/worker.ts"],
  outfile: "desktop-out/main/worker.mjs",
  bundle: true,
  external: ["@napi-rs/keyring"],
  // The package's main entry is a UMD build whose requires esbuild cannot follow.
  alias: { "jsonc-parser": "jsonc-parser/lib/esm/main.js" },
  platform: "node",
  format: "esm",
  target: "node22",
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  logLevel: "info",
});
