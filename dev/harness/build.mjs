// Builds a browser page that runs the real plugin code against a mocked Obsidian API
// and a small invented vault, for visual checks and screenshots without Obsidian.
//   npm run harness   then open dev/harness/index.html
import { build } from "esbuild";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fx = n => readFileSync(join(here, "../../test/fixtures", n), "utf8");
const pc = (race, cls) => `---\ntype: pc\nstatus: active\n---\n**Race:** ${race}\n**Class:** ${cls}\n`;

const FILES = {
  "Characters/Captain Reyes.md": fx("Captain Reyes.md"),
  "Characters/Mara.md": "---\ntype: npc\nstatus: alive\nsummary: \"Second in command of the harbor watch. Loyal to the city council, not to Reyes.\"\n---\n**Location:** [[Old Harbor]]\n\n## Relationships\n- [[Captain Reyes]] – her captain; she suspects him\n",
  "Characters/Tobin Vale.md": "---\ntype: npc\n---\n## Relationships\n- [[Captain Reyes]] – pays him to look away #dm-only\n",
  "Characters/Oren.md": "---\ntype: npc\n---\n**Location:** The Gilded Anchor\n",
  "Places/Old Harbor.md": fx("Old Harbor.md"),
  "Players/Ana.md": fx("Ana.md"),
  "Players/Ben Okafor.md": pc("Half-orc", "Bard"),
  "Players/Isabella Marsh.md": pc("Elf", "Cleric"),
  "Players/Theo Lark.md": pc("Halfling", "Wizard"),
  "Players/Wren.md": pc("Human", "Ranger"),
  "Players/Dov Arden.md": pc("Dwarf", "Paladin"),
  "Sessions/Session 2.md": "---\ntype: session\nstatus: played\n---\n## Summary\nThe party took the job.\n\n[[Captain Reyes]] [[Mara]]\n",
  "Sessions/Session 3.md": fx("Session 3.md"),
  "Transcripts/Session 3 Transcript.md": fx("Session 3 Transcript.md").replace("[[Session 3.m4a]]", "[[Session 3.wav]]"),
  "Bestiary/Harbor Guard.md": fx("Harbor Guard.md"),
};
const AUDIO = ["Audio/Sessions/Session 3.wav", "Audio/Voices/Captain Reyes - calm.wav"];

const require = createRequire(import.meta.url);
const iconDir = join(dirname(require.resolve("lucide-static/package.json")), "icons");
const ICONS = {};
for (const f of readdirSync(iconDir)) ICONS[f.replace(".svg", "")] = readFileSync(join(iconDir, f), "utf8").replace(/<!--[\s\S]*?-->/g, "");
for (const [a, b] of Object.entries({ "help-circle": "circle-help", "more-horizontal": "ellipsis" })) ICONS[a] ??= ICONS[b];

await build({
  entryPoints: [join(here, "entry.ts")], bundle: true, format: "iife", outfile: join(here, "out.js"),
  alias: { obsidian: join(here, "obsidian-mock.ts") }, logLevel: "warning",
  banner: { js: `globalThis.__FILES__=${JSON.stringify(FILES)};globalThis.__AUDIO__=${JSON.stringify(AUDIO)};globalThis.__ICONS__=${JSON.stringify(ICONS)};` },
});
writeFileSync(join(here, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font-family:system-ui,sans-serif;--font-interface:system-ui,sans-serif;--font-monospace:ui-monospace,monospace;--text-muted:#666;background:#e8e8e4}
body.theme-dark{background:#0e0e0d;--text-muted:#aaa;color:#ddd}
#panel{width:360px;box-sizing:border-box}
.modal{position:fixed;left:380px;top:20px;width:480px;padding:16px;background:#fff;border:1px solid #ccc;border-radius:8px;font-size:14px}
body.theme-dark .modal{background:#1d1c1a;border-color:#333}
.setting-item{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}.setting-item-description{font-size:12px;color:var(--text-muted)}
</style><link rel="stylesheet" href="../../styles.css"></head><body><div id="panel"></div><div id="modals"></div><script src="out.js"></script></body></html>`);
console.log("Built dev/harness/index.html");
