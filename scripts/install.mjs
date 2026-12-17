// Copies the built plugin into a vault: VAULT="path/to/vault" npm run install-vault
import { mkdirSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const vault = process.env.VAULT;
if (!vault || !existsSync(join(vault, ".obsidian"))) { console.error("Set VAULT to a folder that contains .obsidian"); process.exit(1); }
const dest = join(vault, ".obsidian", "plugins", "dm-focus");
mkdirSync(dest, { recursive: true });
for (const f of ["main.js", "manifest.json", "styles.css"]) copyFileSync(f, join(dest, f));
console.log("Installed to", dest);
