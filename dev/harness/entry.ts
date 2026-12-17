import { parse, stringify } from "yaml";
import { TFile } from "obsidian";
import DmFocus from "../../src/main";

const FILES: Record<string, string> = (globalThis as any).__FILES__;
const contents = new Map<string, string>(Object.entries(FILES));
const files = new Map<string, TFile>([...contents.keys(), ...((globalThis as any).__AUDIO__ as string[])].map(p => [p, new TFile(p)]));
const listeners: Record<string, Function[]> = {};
const on = (n: string, cb: Function) => { (listeners[n] ??= []).push(cb); return { n }; };
const fire = (n: string, ...a: any[]) => (listeners[n] ?? []).forEach(cb => cb(...a));
const byBase = (name: string) => [...files.values()].find(f => f.basename === name || f.path === name || f.path === name + ".md") ?? null;

function cacheFor(path: string) {
	const t = contents.get(path)!;
	const m = t.match(/^---\n([\s\S]*?)\n---/);
	let frontmatter: any;
	try { frontmatter = m ? parse(m[1]) : undefined; } catch { frontmatter = undefined; }
	const headings = [...t.matchAll(/^(#{1,6})\s+(.*)$/gm)].map(h => ({ level: h[1].length, heading: h[2] }));
	return { frontmatter, headings, sections: [{}] };
}
const resolvedLinks: Record<string, Record<string, number>> = {};
function relink(path: string) {
	const out: Record<string, number> = {};
	for (const l of contents.get(path)!.matchAll(/\[\[([^\]|#]+)/g)) { const f = byBase(l[1].trim()); if (f) out[f.path] = (out[f.path] ?? 0) + 1; }
	resolvedLinks[path] = out;
}
contents.forEach((_v, k) => relink(k));
async function write(f: TFile, text: string) { contents.set(f.path, text); relink(f.path); fire("changed", f, text, cacheFor(f.path)); }

const leaves: any[] = [];
const app: any = {
	vault: {
		getMarkdownFiles: () => [...files.values()].filter(f => f.extension === "md"),
		getFiles: () => [...files.values()],
		cachedRead: async (f: TFile) => contents.get(f.path)!,
		read: async (f: TFile) => contents.get(f.path)!,
		process: async (f: TFile, fn: (s: string) => string) => write(f, fn(contents.get(f.path)!)),
		getAbstractFileByPath: (p: string) => files.get(p) ?? null,
		getResourcePath: (f: TFile) => f.path,
		create: async (p: string, t: string) => { contents.set(p, t); const f = new TFile(p); files.set(p, f); return f; },
		on,
	},
	metadataCache: {
		getFileCache: (f: TFile) => contents.has(f.path) ? cacheFor(f.path) : null,
		resolvedLinks,
		getFirstLinkpathDest: (n: string) => byBase(n),
		on,
	},
	fileManager: {
		processFrontMatter: async (f: TFile, fn: (fm: any) => void) => {
			const t = contents.get(f.path)!;
			const m = t.match(/^---\n([\s\S]*?)\n---\n?/);
			const fm = m ? parse(m[1]) ?? {} : {};
			fn(fm);
			await write(f, `---\n${stringify(fm)}---\n` + (m ? t.slice(m[0].length) : t));
		},
	},
	workspace: {
		on, trigger: (n: string, d: any) => console.log("TRIGGER", n, d?.linktext),
		onLayoutReady: (cb: Function) => setTimeout(cb, 0),
		getActiveFile: () => byBase("Captain Reyes"),
		getLeavesOfType: () => leaves,
		getLeaf: () => ({ openFile: (f: TFile) => console.log("OPEN", f.path) }),
		getRightLeaf: () => leaves[0], revealLeaf() {}, openLinkText: (l: string) => console.log("OPENLINK", l),
	},
};

(async () => {
	const plugin = new DmFocus(app, { id: "dm-focus" } as any);
	await plugin.onload();
	const leaf: any = { app, containerEl: document.getElementById("panel"), setViewState: async () => {} };
	leaf.view = (globalThis as any).__viewFactory(leaf);
	leaves.push(leaf);
	await new Promise(r => setTimeout(r, 50));
	await leaf.view.onOpen();
	(globalThis as any).H = {
		plugin, view: leaf.view, app, contents,
		show: (n: string) => plugin.show(byBase(n)!),
		ready: true,
	};
})().catch(e => { console.error("HARNESS", e); (globalThis as any).H = { error: String(e.stack || e) }; });
