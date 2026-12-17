// Bundles the pure helpers (no Obsidian imports) so node:test can load them.
import esbuild from "esbuild";
await esbuild.build({ entryPoints: ["src/lib.ts"], bundle: true, format: "esm", platform: "node", outfile: "test/.lib.mjs", logLevel: "error" });
