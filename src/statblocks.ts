import { App, Component, FuzzySuggestModal, MarkdownRenderer, Modal, Notice, TFile, parseYaml } from "obsidian";
import { linkTarget, statblockBlocks, summarizeStatblock, toInitiativeCreature, StatSummary } from "./lib";
import type DmFocus from "./main";

/** One findable statblock: from the Fantasy Statblocks bestiary, or a ```statblock block in a note. */
export interface StatEntry {
	name: string;
	source: "bestiary" | "note";
	path?: string;
	yaml?: string;
	creature?: Record<string, any>;
}

interface FantasyStatblocksApi {
	getBestiaryNames(): string[];
	hasCreature(name: string): boolean;
	getCreatureFromBestiary(name: string): Record<string, any> | null;
}
interface InitiativeTrackerApi { addCreatures(creatures: object[]): void }

const fsApi = (): FantasyStatblocksApi | undefined => (window as any).FantasyStatblocks;
const itApi = (): InitiativeTrackerApi | undefined => (window as any).InitiativeTracker;

export class StatblockIndex {
	private notes = new Map<string, StatEntry>();   // creature name -> entry from a note
	private byPath = new Map<string, StatEntry[]>();

	constructor(private app: App, private plugin: DmFocus) {}

	private inScope(path: string) {
		const folders = this.plugin.settings.statblockFolders;
		return !folders.length || folders.some(f => path === f || path.startsWith(f.replace(/\/$/, "") + "/"));
	}

	async reindex() {
		this.notes.clear();
		this.byPath.clear();
		for (const f of this.app.vault.getMarkdownFiles()) if (this.inScope(f.path)) await this.indexFile(f);
	}

	async indexFile(f: TFile) {
		for (const old of this.byPath.get(f.path) ?? []) this.notes.delete(old.name);
		this.byPath.delete(f.path);
		if (!this.inScope(f.path)) return;
		const text = await this.app.vault.cachedRead(f);
		if (!text.includes("```statblock")) return;
		const entries: StatEntry[] = [];
		for (const yaml of statblockBlocks(text)) {
			let creature: Record<string, any> | undefined;
			try { creature = parseYaml(yaml); } catch { continue; }
			if (!creature || typeof creature !== "object") continue;
			const name = String(creature.name ?? creature.monster ?? creature.creature ?? f.basename);
			const e: StatEntry = { name, source: "note", path: f.path, yaml, creature };
			entries.push(e);
			this.notes.set(name, e);
		}
		this.byPath.set(f.path, entries);
	}

	/** Every statblock written in one note. */
	inNote(path: string): StatEntry[] { return this.byPath.get(path) ?? []; }

	forget(path: string) {
		for (const old of this.byPath.get(path) ?? []) this.notes.delete(old.name);
		this.byPath.delete(path);
	}

	all(): StatEntry[] {
		const list: StatEntry[] = [...this.notes.values()];
		const api = fsApi();
		if (api) for (const n of api.getBestiaryNames()) if (!this.notes.has(n)) list.push({ name: n, source: "bestiary" });
		return list.sort((a, b) => a.name.localeCompare(b.name));
	}

	/** Resolve a full creature: note statblocks are merged over a bestiary entry they extend or name. */
	creature(e: StatEntry): Record<string, any> | null {
		const api = fsApi();
		const base = api && api.hasCreature(e.name) ? api.getCreatureFromBestiary(e.name) : null;
		const ref = e.creature?.monster ?? e.creature?.creature;
		const extended = ref && api?.hasCreature(ref) ? api.getCreatureFromBestiary(ref) : null;
		if (!e.creature) return base;
		return { ...(extended ?? base ?? {}), ...e.creature };
	}

	/** The statblock for a note: its own block, a `statblock` field, or a bestiary creature with its name. */
	forNote(file: TFile, fm: Record<string, any>): StatEntry | null {
		const own = this.byPath.get(file.path);
		if (own?.length) return own[0];
		const ref = linkTarget(fm.statblock);
		if (ref) {
			const linked = this.app.metadataCache.getFirstLinkpathDest(ref, file.path);
			if (linked && this.byPath.get(linked.path)?.length) return this.byPath.get(linked.path)![0];
			return this.find(ref);
		}
		return this.find(file.basename);
	}

	find(name: string): StatEntry | null {
		if (this.notes.has(name)) return this.notes.get(name)!;
		const api = fsApi();
		return api?.hasCreature(name) ? { name, source: "bestiary" } : null;
	}

	summary(e: StatEntry): StatSummary | null { return summarizeStatblock(this.creature(e)); }

	addToInitiative(e: StatEntry) {
		const it = itApi();
		const c = this.creature(e);
		if (!it) { new Notice("Initiative Tracker isn't running"); return; }
		if (!c) { new Notice(`No numbers found for ${e.name}`); return; }
		try { it.addCreatures([toInitiativeCreature(c)]); new Notice(`${e.name} added to initiative`); }
		catch (err) { new Notice(`Couldn't add ${e.name}: ${(err as Error).message}`); }
	}
}

/** The full statblock in a pop-up, drawn by Fantasy Statblocks' own renderer. */
export class StatblockModal extends Modal {
	private comp = new Component();
	constructor(app: App, private plugin: DmFocus, private entry: StatEntry) { super(app); }

	async onOpen() {
		this.modalEl.addClass("dm-focus-statmodal");
		this.titleEl.setText(this.entry.name);
		const bar = this.contentEl.createDiv({ cls: "dm-focus-row" });
		const add = bar.createEl("button", { text: "Add to initiative" });
		add.onclick = () => this.plugin.statblocks.addToInitiative(this.entry);
		const pinned = this.plugin.settings.pinned.includes(this.entry.name);
		const pin = bar.createEl("button", { text: pinned ? "Unpin" : "Pin to panel" });
		pin.onclick = async () => { await this.plugin.togglePin(this.entry.name); this.close(); };
		if (this.entry.path) {
			const open = bar.createEl("button", { text: "Open note" });
			open.onclick = () => { this.app.workspace.openLinkText(this.entry.path!, ""); this.close(); };
		}
		const md = this.entry.yaml !== undefined
			? "```statblock\n" + this.entry.yaml + "\n```"
			: "```statblock\nmonster: " + this.entry.name + "\n```";
		this.comp.load();
		await MarkdownRenderer.render(this.app, md, this.contentEl.createDiv(), this.entry.path ?? "", this.comp);
	}

	onClose() { this.comp.unload(); this.contentEl.empty(); }
}

export class StatblockSearch extends FuzzySuggestModal<StatEntry> {
	constructor(app: App, private plugin: DmFocus) {
		super(app);
		this.setPlaceholder("Find a statblock");
	}
	getItems() { return this.plugin.statblocks.all(); }
	getItemText(e: StatEntry) { return e.name; }
	onChooseItem(e: StatEntry) { new StatblockModal(this.app, this.plugin, e).open(); }
}
