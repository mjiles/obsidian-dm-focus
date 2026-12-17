import { Notice, Plugin, TAbstractFile, TFile, WorkspaceLeaf, debounce, normalizePath } from "obsidian";
import { DEFAULTS, FocusSettingTab, Settings } from "./settings";
import { FocusView, VIEW_TYPE } from "./view";
import { StatblockIndex, StatblockSearch } from "./statblocks";
import { ActiveCastModal, CaptureModal, HelpModal, PairModal, SessionPicker, SummaryModal, SummaryQueue } from "./table";
import { LogTag, TLine, Tie, appendLog, linkTarget, noteSummary, parseNote, parseTies, parseTranscript, removeLastLine, sessionFromName, sessionNumber, talkStats } from "./lib";

export const AUDIO_EXT = ["mp3", "m4a", "wav", "ogg", "webm", "flac", "aac", "3gp"];
export interface Transcript { session: number; file: TFile; lines: TLine[] }
export interface HeardLine { session: number; line: TLine; transcript: TFile }

/** Something done at the table that can be taken back. */
type UndoItem =
	| { kind: "spotlight"; path: string; before: Record<string, number>; label: string }
	| { kind: "line"; path: string; line: string; label: string }
	| { kind: "pair"; pair: string; before: number; label: string };

export default class DmFocus extends Plugin {
	settings: Settings = { ...DEFAULTS };
	statblocks = new StatblockIndex(this.app, this);
	/** source path -> its name and the ties it declares (ties field + Relationships + Family) */
	outgoing = new Map<string, { from: string; ties: Tie[] }>();

	/** Panel history: the card shown is history[pos]. */
	history: TFile[] = [];
	pos = -1;
	/** Set when the summary editor should open on the next render. */
	editSummaryFor: string | null = null;
	/** What's typed in the summary editor, kept across re-renders. */
	summaryDraftText: string | null = null;

	/** session number -> its transcript, parsed */
	transcripts = new Map<number, Transcript>();

	undoStack: UndoItem[] = [];
	/** The last action, shown in the panel with an Undo button for a few seconds. */
	lastAction: { label: string; at: number } | null = null;

	private refreshSoon = debounce(() => this.refresh(), 150, true);

	async onload() {
		this.settings = Object.assign({}, DEFAULTS, await this.loadData());
		this.registerView(VIEW_TYPE, leaf => new FocusView(leaf, this));
		this.registerHoverLinkSource(VIEW_TYPE, { display: "DM Focus", defaultMod: true });
		this.addSettingTab(new FocusSettingTab(this.app, this));
		this.addRibbonIcon("crosshair", "Open DM Focus", () => this.openPanel(false));

		const cmd = (id: string, name: string, callback: () => void) => this.addCommand({ id, name, callback });
		cmd("open-panel", "Open panel in the sidebar", () => this.openPanel(false));
		cmd("open-window", "Open panel in its own window", () => this.openPanel(true));
		cmd("toggle-table-safe", "Hide or show secrets (table-safe)", () => this.toggleSafe());
		cmd("capture", "Capture to the table log", () => this.openCapture());
		cmd("capture-star", "Capture a star (a moment a player loved)", () => this.openCapture("star"));
		cmd("capture-wish", "Capture a wish (something a player wants more of)", () => this.openCapture("wish"));
		cmd("undo", "Undo the last table action", () => this.undo());
		cmd("find-statblock", "Find a statblock", () => this.openStatblockSearch());
		cmd("active-cast", "Jump to the active cast", () => new ActiveCastModal(this.app, this).open());
		cmd("pair", "Suggest a character pair", () => new PairModal(this.app, this).open());
		cmd("summary", "Session summary (end of night)", () => new SummaryModal(this.app, this).open());
		cmd("pick-session", "Choose the session note to log to", () => new SessionPicker(this.app, this).open());
		cmd("summaries", "Notes missing a summary", () => new SummaryQueue(this.app, this).open());
		cmd("edit-summary", "Write the summary for the card in the panel", () => this.editSummary());
		cmd("back", "Panel: back", () => this.go(-1));
		cmd("forward", "Panel: forward", () => this.go(1));
		cmd("toggle-follow", "Panel: follow the open note on or off", () => this.toggleFollow());
		cmd("clear-pins", "Unpin all statblocks", async () => { this.settings.pinned = []; await this.saveSettings(); this.refresh(); });
		cmd("help", "How DM Focus works", () => this.openHelp());

		this.app.workspace.onLayoutReady(async () => {
			const f = this.app.workspace.getActiveFile();
			if (f && this.isCardable(f)) this.show(f);
			this.rebuildTies();
			await this.indexTranscripts();
			await this.statblocks.reindex();
			this.applyBodyClasses();
			this.refresh();
		});
		this.registerEvent(this.app.workspace.on("file-open", f => {
			if (f && this.settings.follow && this.isCardable(f) && f !== this.current()) { this.show(f); }
		}));
		this.registerEvent(this.app.metadataCache.on("changed", async (f, _data, cache) => {
			await this.indexTies(f);
			if (this.inFolder(f, this.settings.transcriptFolder) || cache.frontmatter?.type === "transcript") { await this.indexTranscript(f); this.refreshSoon(); }
			await this.statblocks.indexFile(f);
			if (this.isRelevant(f)) this.refreshSoon();
		}));
		// New audio (a session recording or a voice clip) shows up on cards without a restart.
		this.registerEvent(this.app.vault.on("create", f => { if (f instanceof TFile && AUDIO_EXT.includes(f.extension.toLowerCase())) this.refreshSoon(); }));
		this.registerEvent(this.app.vault.on("delete", f => {
			this.statblocks.forget(f.path);
			this.history = this.history.filter(h => h.path !== f.path);
			this.pos = Math.min(this.pos, this.history.length - 1);
			this.outgoing.delete(f.path);
			for (const [n, t] of this.transcripts) if (t.file.path === f.path) this.transcripts.delete(n);
			this.refreshSoon();
		}));
		this.registerEvent(this.app.vault.on("rename", (f: TAbstractFile, old: string) => {
			this.statblocks.forget(old);
			this.outgoing.delete(old);
			if (f instanceof TFile) { this.statblocks.indexFile(f); this.indexTies(f); }
			this.indexTranscripts();
			this.refreshSoon();
		}));
	}

	onunload() { document.body.removeClass("dmf-safe", "dmf-blur"); }

	async saveSettings() { await this.saveData(this.settings); }

	refresh() {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) (leaf.view as FocusView).render();
	}

	/** Whether a change to this file can change what the panel shows. */
	private isRelevant(f: TFile) {
		if (f === this.current() || f === this.sessionFile()) return true;
		if (this.partyFiles().includes(f)) return true;
		const cur = this.current();
		return !!cur && !!this.app.metadataCache.resolvedLinks[f.path]?.[cur.path];
	}


	/** Markdown notes that make sense as a card: not drawings, not canvases. */
	isCardable(f: TFile) {
		if (f.extension !== "md" || f.path.endsWith(".excalidraw.md")) return false;
		const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
		return !(fm && "excalidraw-plugin" in fm);
	}

	// ---- Panel navigation --------------------------------------------------

	current(): TFile | null { return this.history[this.pos] ?? null; }

	/** Show a note's card in the panel without opening it in the editor. */
	show(f: TFile) {
		this.history = this.history.slice(0, this.pos + 1).filter(h => h.path !== f.path);
		this.history.push(f);
		if (this.history.length > 30) this.history.shift();
		this.pos = this.history.length - 1;
		this.refreshSoon();
	}

	go(step: number) {
		const n = this.pos + step;
		if (n < 0 || n >= this.history.length) return;
		this.pos = n;
		this.refresh();
	}

	/** Notes visited in the panel, most recent first, without the current one. */
	recent(max = 6): TFile[] {
		const cur = this.current();
		return [...this.history].reverse().filter(f => f !== cur).slice(0, max);
	}

	/** Show a linked note by name; never creates a note for an unresolved link. */
	showLink(name: string, from: string, inEditor = false) {
		const f = this.app.metadataCache.getFirstLinkpathDest(name, from);
		if (!f) { new Notice(`There's no note called "${name}" yet`); return; }
		if (inEditor) this.app.workspace.getLeaf(false).openFile(f);
		else this.show(f);
	}

	async toggleFollow() {
		this.settings.follow = !this.settings.follow;
		await this.saveSettings();
		new Notice(this.settings.follow ? "The panel follows the note you open" : "The panel stays on this card");
		this.refresh();
	}

	async openPanel(ownWindow: boolean) {
		let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] ?? null;
		if (!leaf) leaf = ownWindow ? this.app.workspace.openPopoutLeaf({ size: { width: 400, height: 900 } }) : this.app.workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE, active: true });
		this.app.workspace.revealLeaf(leaf);
	}

	openHelp() { new HelpModal(this.app, this).open(); }

	openCapture(tag?: LogTag) { new CaptureModal(this.app, this, tag).open(); }

	editSummary(f = this.current()) {
		if (!f) { new Notice("Open a note first"); return; }
		this.summaryDraftText = null;
		if (f !== this.current()) this.show(f);
		this.editSummaryFor = f.path;
		this.openPanel(false);
		this.refresh();
	}

	async saveSummary(f: TFile, text: string) {
		await this.app.fileManager.processFrontMatter(f, fm => {
			if (text.trim()) fm.summary = text.trim(); else delete fm.summary;
		});
		this.editSummaryFor = null;
		this.summaryDraftText = null;
		new Notice(text.trim() ? `Summary saved to ${f.basename}` : `Summary removed from ${f.basename}`);
		this.refreshSoon();
	}

	cancelSummary() { this.editSummaryFor = null; this.summaryDraftText = null; this.refresh(); }

	/** Notes in the summary folders that have no summary field, the ones you'll meet soonest first. */
	async notesMissingSummary(): Promise<TFile[]> {
		const folders = this.settings.summaryFolders.map(f => normalizePath(f));
		const active = new Set(this.activeCast().map(f => f.path));
		const inbound = new Map<string, number>();
		for (const targets of Object.values(this.app.metadataCache.resolvedLinks))
			for (const t of Object.keys(targets)) inbound.set(t, (inbound.get(t) ?? 0) + 1);
		const out: TFile[] = [];
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (!folders.some(d => f.path.startsWith(d + "/")) || !this.isCardable(f)) continue;
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			if (typeof fm?.summary === "string" && fm.summary.trim()) continue;
			out.push(f);
		}
		const score = (f: TFile) => (active.has(f.path) ? 10000 : 0) + (inbound.get(f.path) ?? 0);
		return out.sort((a, b) => score(b) - score(a) || a.basename.localeCompare(b.basename));
	}

	/** The summary text the editor starts from: the note's own words, never anything invented. */
	async summaryDraft(f: TFile): Promise<string> {
		const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
		return noteSummary(fm, parseNote(await this.app.vault.cachedRead(f))).text;
	}

	// ---- Table-safe ---------------------------------------------------------

	async toggleSafe() {
		this.settings.tableSafe = !this.settings.tableSafe;
		await this.saveSettings();
		new Notice(this.settings.tableSafe ? "Secrets hidden" : "Secrets shown");
		this.applyBodyClasses();
		this.refresh();
	}

	applyBodyClasses() {
		document.body.toggleClass("dmf-safe", this.settings.tableSafe);
		document.body.toggleClass("dmf-blur", this.settings.tableSafe && this.settings.blurNotes);
	}

	openStatblockSearch() { new StatblockSearch(this.app, this).open(); }

	async togglePin(name: string) {
		const p = this.settings.pinned;
		this.settings.pinned = p.includes(name) ? p.filter(n => n !== name) : [...p, name].slice(-4);
		await this.saveSettings();
		this.refresh();
	}

	async rebuildTies() {
		this.outgoing.clear();
		for (const f of this.app.vault.getMarkdownFiles()) await this.indexTies(f, false);
		this.refreshSoon();
	}

	/** Re-read one note's ties: its ties field plus its Relationships and Family lines. */
	async indexTies(f: TFile, refresh = true) {
		const cache = this.app.metadataCache.getFileCache(f);
		const ties = parseTies(cache?.frontmatter?.ties);
		const relHeading = !!cache?.headings?.some(h => /^relationships?\b/i.test(h.heading));
		const inCampaign = this.settings.summaryFolders.some(d => f.path.startsWith(normalizePath(d) + "/"));
		if (relHeading || inCampaign) {
			const text = await this.app.vault.cachedRead(f);
			if (relHeading || /\*\*(Family|Relationships):/.test(text)) ties.push(...parseNote(text).relationships);
		}
		const before = JSON.stringify(this.outgoing.get(f.path)?.ties ?? []);
		if (ties.length) this.outgoing.set(f.path, { from: f.basename, ties }); else this.outgoing.delete(f.path);
		if (refresh && before !== JSON.stringify(ties)) this.refreshSoon();
	}

	/** Ties other notes declare toward this one. */
	incomingTo(name: string): { from: string; tie: Tie }[] {
		const out: { from: string; tie: Tie }[] = [];
		for (const { from, ties } of this.outgoing.values()) for (const t of ties) if (t.target === name && from !== name) out.push({ from, tie: t });
		return out;
	}

	// ---- Transcripts, session audio and voice clips -----------------------

	inFolder(f: TAbstractFile, folder: string) {
		const d = normalizePath(folder);
		return !!d && f.path.startsWith(d + "/");
	}

	async indexTranscripts() {
		this.transcripts.clear();
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (this.inFolder(f, this.settings.transcriptFolder) || this.app.metadataCache.getFileCache(f)?.frontmatter?.type === "transcript") await this.indexTranscript(f);
		}
		this.refreshSoon();
	}

	async indexTranscript(f: TFile) {
		const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
		const n = Number(fm?.session) || sessionFromName(f.basename);
		if (!n) return;
		const lines = parseTranscript(await this.app.vault.cachedRead(f));
		if (lines.length) this.transcripts.set(n, { session: n, file: f, lines });
	}

	/** The recording for a session: the transcript's audio property, else a file in the audio folder named for the session. */
	audioFor(session: number): TFile | null {
		const t = this.transcripts.get(session);
		const ref = linkTarget(t && this.app.metadataCache.getFileCache(t.file)?.frontmatter?.audio);
		if (ref && t) { const a = this.app.metadataCache.getFirstLinkpathDest(ref, t.file.path); if (a) return a; }
		for (const f of this.app.vault.getFiles()) {
			if (!AUDIO_EXT.includes(f.extension.toLowerCase()) || !this.inFolder(f, this.settings.audioFolder)) continue;
			if (sessionFromName(f.basename) === session) return f;
		}
		return null;
	}

	/** Names a character answers to in transcripts: the note name, its aliases, and its first name if no one else shares it. */
	private namesFor(f: TFile, includeAliases: boolean): string[] {
		const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
		const names = [f.basename];
		if (includeAliases) for (const a of ([] as unknown[]).concat(fm?.aliases ?? [], fm?.alias ?? [])) if (typeof a === "string") names.push(a);
		// A single word of the name (first name, or surname after a title like "Captain") counts when no other character shares it.
		const words = f.basename.split(/\s+/);
		if (words.length > 1) {
			const charFolder = normalizePath(this.settings.charactersFolder) + "/";
			const others = this.app.vault.getMarkdownFiles().filter(o => o.path.startsWith(charFolder) && o.path !== f.path).map(o => o.basename.split(/\s+/));
			for (const w of [words[0], words[words.length - 1]])
				if (w.length > 2 && !others.some(o => o.includes(w))) names.push(w);
		}
		return names.map(n => n.toLowerCase());
	}

	/** Lines you spoke as this character at the table, newest first. Aliases (disguises) are left out while secrets are hidden. */
	heardLines(f: TFile): HeardLine[] {
		const names = new Set(this.namesFor(f, !this.settings.tableSafe));
		const out: HeardLine[] = [];
		for (const t of [...this.transcripts.values()].sort((a, b) => b.session - a.session))
			for (const l of [...t.lines].reverse()) if (l.kind === "npc" && l.npc && names.has(l.npc.toLowerCase()) && l.text.length > 3) out.push({ session: t.session, line: l, transcript: t.file });
		return out;
	}

	/** Voice clips named after the character in the voices folder, plus any voice_clip property. */
	voiceClips(f: TFile): TFile[] {
		const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
		const out: TFile[] = [];
		for (const ref of ([] as unknown[]).concat(fm?.voice_clip ?? [])) {
			const r = linkTarget(ref);
			const c = r && (this.app.metadataCache.getFirstLinkpathDest(r, f.path) ?? this.app.vault.getAbstractFileByPath(r));
			if (c instanceof TFile) out.push(c);
		}
		const base = f.basename.toLowerCase();
		for (const c of this.app.vault.getFiles()) {
			if (!AUDIO_EXT.includes(c.extension.toLowerCase()) || !this.inFolder(c, this.settings.voicesFolder)) continue;
			const n = c.basename.toLowerCase();
			if ((n === base || n.startsWith(base + " ") || n.startsWith(base + "-") || n.startsWith(base + "_")) && !out.includes(c)) out.push(c);
		}
		return out;
	}

	/** The newest session with a transcript. */
	latestTranscript(): Transcript | null {
		const n = Math.max(0, ...this.transcripts.keys());
		return this.transcripts.get(n) ?? null;
	}

	/** In-character lines per player character in a session's transcript, keyed by party note name. */
	talkFor(session: number): Record<string, number> | null {
		const t = this.transcripts.get(session);
		if (!t) return null;
		const stats = talkStats(t.lines);
		const out: Record<string, number> = {};
		for (const p of this.partyFiles()) {
			const first = p.basename.split(/\s+/)[0].toLowerCase();
			out[p.basename] = Object.entries(stats).filter(([who]) => who.toLowerCase() === p.basename.toLowerCase() || who.toLowerCase().split(/\s+/)[0] === first).reduce((a, [, v]) => a + v.lines, 0);
		}
		return out;
	}

	/** True when the session note still looks like prep: no Summary section or status planning. */
	sessionNoteBehind(session: number): boolean {
		const f = this.sessions().get(session);
		if (!f) return true;
		const c = this.app.metadataCache.getFileCache(f);
		const planning = /plan/i.test(String(c?.frontmatter?.status ?? ""));
		const hasSummary = !!c?.headings?.some(h => /^summary$/i.test(h.heading.trim()));
		return planning || !hasSummary;
	}

	// ---- Sessions and party ------------------------------------------------

	/** Session notes in the sessions folder, by number. */
	sessions(): Map<number, TFile> {
		const folder = normalizePath(this.settings.sessionFolder);
		const out = new Map<number, TFile>();
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (f.parent?.path !== folder) continue;
			const n = sessionNumber(f.basename);
			if (n !== null) out.set(n, f);
		}
		return out;
	}

	currentSession(): number {
		if (this.settings.currentSession > 0) return this.settings.currentSession;
		const nums = [...this.sessions().keys()];
		return nums.length ? Math.max(...nums) : 0;
	}

	sessionFile(): TFile | null { return this.sessions().get(this.currentSession()) ?? null; }

	/** Player characters: notes typed as pc, or in the players folder. */
	partyFiles(): TFile[] {
		const folder = normalizePath(this.settings.playersFolder);
		const seen = new Map<string, TFile>();
		for (const f of this.app.vault.getMarkdownFiles()) {
			const type = this.app.metadataCache.getFileCache(f)?.frontmatter?.type;
			if (type === this.settings.pcType || f.parent?.path === folder) seen.set(f.path, f);
		}
		return [...seen.values()].sort((a, b) => a.basename.localeCompare(b.basename));
	}

	/** Characters seen recently: last_seen within the window, plus characters linked from recent session notes. */
	activeCast(): TFile[] {
		const cur = this.currentSession();
		const from = cur - this.settings.activeWindow + 1;
		const charFolder = normalizePath(this.settings.charactersFolder);
		const out = new Map<string, TFile>();
		for (const f of this.app.vault.getMarkdownFiles()) {
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			if (!fm) continue;
			if (this.settings.tableSafe && fm.hidden === true) continue;
			if (Number(fm.last_seen) >= from) out.set(f.path, f);
		}
		const sessions = this.sessions();
		for (let n = from; n <= cur; n++) {
			const s = sessions.get(n);
			if (!s) continue;
			for (const target of Object.keys(this.app.metadataCache.resolvedLinks[s.path] ?? {})) {
				const f = this.app.vault.getAbstractFileByPath(target);
				if (!(f instanceof TFile) || !f.path.startsWith(charFolder + "/")) continue;
				if (this.settings.tableSafe && this.app.metadataCache.getFileCache(f)?.frontmatter?.hidden === true) continue;
				out.set(f.path, f);
			}
		}
		return [...out.values()].sort((a, b) => a.basename.localeCompare(b.basename));
	}

	/** Characters a note links to (fallback web before a note has ties or relationships). */
	linkedCharacters(file: TFile): string[] {
		const charFolder = normalizePath(this.settings.charactersFolder) + "/";
		const players = normalizePath(this.settings.playersFolder) + "/";
		return Object.keys(this.app.metadataCache.resolvedLinks[file.path] ?? {})
			.filter(p => (p.startsWith(charFolder) || p.startsWith(players)) && p !== file.path)
			.map(p => (this.app.vault.getAbstractFileByPath(p) as TFile | null)?.basename)
			.filter((n): n is string => !!n);
	}

	// ---- Table actions, all undoable ---------------------------------------

	private stamp() {
		const t = new Date();
		return `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
	}

	private remember(item: UndoItem) {
		this.undoStack.push(item);
		if (this.undoStack.length > 30) this.undoStack.shift();
		this.lastAction = { label: item.label, at: Date.now() };
		this.refreshSoon();
	}

	async log(tag: LogTag, text: string) {
		const f = this.sessionFile();
		if (!f) { new Notice("No session note found. Click the session name in the panel to pick one."); return false; }
		const line = `- ${this.stamp()} #${tag} ${text}`;
		await this.app.vault.process(f, data => appendLog(data, this.settings.logHeading, line));
		this.remember({ kind: "line", path: f.path, line, label: `Logged #${tag} to ${f.basename}` });
		return true;
	}

	/** Add a "[Session N] text" line under the note's Notes heading, the way your notes already record things. */
	async noteLine(target: TFile, text: string) {
		const line = `- [Session ${this.currentSession()}] ${text}`;
		await this.app.vault.process(target, data => appendLog(data, "Notes", line));
		this.remember({ kind: "line", path: target.path, line, label: `Added to ${target.basename}'s notes` });
	}

	private spotlightCounts(f: TFile): Record<string, number> {
		return (this.app.metadataCache.getFileCache(f)?.frontmatter?.spotlight ?? {}) as Record<string, number>;
	}

	/** Change one player's spotlight count by `delta` (never below 0). */
	async spotlight(name: string, delta = 1) {
		const f = this.sessionFile();
		if (!f) { new Notice("No session note found. Click the session name in the panel to pick one."); return; }
		const before = Number(this.spotlightCounts(f)[name] ?? 0);
		const after = Math.max(0, before + delta);
		if (after === before) return;
		await this.setSpotlight(f, name, after);
		const short = name.split(/\s+/)[0];
		this.remember({ kind: "spotlight", path: f.path, before: { [name]: before }, label: `${short} ${delta > 0 ? "+" : "−"}${Math.abs(after - before)} (now ${after})` });
	}

	async resetSpotlight(name?: string) {
		const f = this.sessionFile();
		if (!f) return;
		const counts = this.spotlightCounts(f);
		const names = (name ? [name] : Object.keys(counts)).filter(n => Number(counts[n] ?? 0) > 0);
		if (!names.length) return;
		const before: Record<string, number> = {};
		for (const n of names) before[n] = Number(counts[n]);
		await this.app.fileManager.processFrontMatter(f, fm => {
			const s = (fm.spotlight && typeof fm.spotlight === "object") ? fm.spotlight : {};
			for (const n of names) s[n] = 0;
			fm.spotlight = s;
		});
		this.remember({ kind: "spotlight", path: f.path, before, label: name ? `${name.split(/\s+/)[0]} reset to 0` : "Spotlight reset for the session" });
	}

	private async setSpotlight(f: TFile, name: string, value: number) {
		await this.app.fileManager.processFrontMatter(f, fm => {
			const s = (fm.spotlight && typeof fm.spotlight === "object") ? fm.spotlight : {};
			s[name] = value;
			fm.spotlight = s;
		});
	}

	async usePair(pair: string) {
		const before = this.settings.pairUses[pair] ?? 0;
		this.settings.pairUses[pair] = before + 1;
		await this.saveSettings();
		this.remember({ kind: "pair", pair, before, label: `Pair used: ${pair}` });
		await this.log("pair", pair);
	}

	async undo() {
		const item = this.undoStack.pop();
		if (!item) { new Notice("Nothing to undo"); return; }
		if (item.kind === "spotlight") {
			const f = this.app.vault.getAbstractFileByPath(item.path);
			if (f instanceof TFile) await this.app.fileManager.processFrontMatter(f, fm => {
				const s = (fm.spotlight && typeof fm.spotlight === "object") ? fm.spotlight : {};
				Object.assign(s, item.before);
				fm.spotlight = s;
			});
		} else if (item.kind === "line") {
			const f = this.app.vault.getAbstractFileByPath(item.path);
			if (f instanceof TFile) await this.app.vault.process(f, d => removeLastLine(d, item.line));
		} else {
			this.settings.pairUses[item.pair] = item.before;
			await this.saveSettings();
			// The pair's log line was remembered separately and is undone first.
		}
		// A pair use is two steps (log line + count): undo them together.
		if (item.kind === "line" && item.line.includes(" #pair ") && this.undoStack[this.undoStack.length - 1]?.kind === "pair") await this.undo();
		new Notice(`Undone: ${item.label}`);
		this.lastAction = null;
		this.refreshSoon();
	}
}
