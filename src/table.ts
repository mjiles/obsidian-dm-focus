import { App, FuzzySuggestModal, Modal, Notice, Setting, TFile } from "obsidian";
import { LOG_TAGS, LogTag, captureTagPrefix, firstName, pairsByUse, parseLog, parsePairBank, sessionNumber } from "./lib";
import type DmFocus from "./main";

const CAPTURE_TAGS: LogTag[] = ["ruling", "npc", "promise", "name", "star", "wish"];
const TAG_HELP: Record<string, string> = {
	ruling: "a rules call you'll want to stay consistent with",
	npc: "something an NPC said or did",
	promise: "something you or an NPC promised the players",
	name: "a name you made up on the spot",
	star: "a moment a player loved",
	wish: "something a player wants more of",
};

/** One line into the session's table log. Tab changes the tag; Enter saves. */
export class CaptureModal extends Modal {
	private tag: LogTag = "ruling";
	constructor(app: App, private plugin: DmFocus, initial?: LogTag) { super(app); if (initial) this.tag = initial; }

	onOpen() {
		this.modalEl.addClass("dm-focus-capture", "dm-focus-pop");
		const p = this.plugin;
		const s = p.sessionFile();
		this.titleEl.setText(s ? `Capture to ${s.basename}` : "Capture");
		const tags = this.contentEl.createDiv({ cls: "dm-focus-tags", attr: { role: "radiogroup", "aria-label": "Tag" } });
		const buttons = new Map<LogTag, HTMLButtonElement>();
		const help = this.contentEl.createDiv({ cls: "dm-focus-hint", attr: { "aria-live": "polite" } });
		const paint = () => {
			buttons.forEach((b, t) => { b.toggleClass("is-on", t === this.tag); b.setAttr("aria-checked", String(t === this.tag)); });
			help.setText(`#${this.tag}: ${TAG_HELP[this.tag] ?? ""}`);
		};
		for (const t of CAPTURE_TAGS) {
			const b = tags.createEl("button", { text: `#${t}`, attr: { role: "radio", title: TAG_HELP[t] } });
			b.onclick = () => { this.tag = t; paint(); input.focus(); };
			buttons.set(t, b);
		}
		const input = this.contentEl.createEl("input", { type: "text", cls: "dm-focus-input", attr: { "aria-label": "What happened" } });
		input.placeholder = "Grapple holds for one round";
		input.addEventListener("input", () => {
			const pre = captureTagPrefix(input.value, CAPTURE_TAGS);
			if (pre) { this.tag = pre.tag as LogTag; input.value = pre.text; paint(); }
		});

		// Also file it on the card's note, the way your notes record "[Session N] ..." lines.
		const card = p.current();
		const canAttach = !!card && sessionNumber(card.basename) === null;
		let attach = canAttach && p.settings.captureToNote;
		if (canAttach && card) {
			new Setting(this.contentEl)
				.setName(`Also add to ${card.basename}'s notes`)
				.setDesc(`Adds "- [Session ${p.currentSession()}] …" under Notes in that note.`)
				.addToggle(t => t.setValue(attach).onChange(async v => { attach = v; p.settings.captureToNote = v; await p.saveSettings(); input.focus(); }));
		}

		input.addEventListener("keydown", async ev => {
			if (ev.key === "Tab") {
				ev.preventDefault();
				const i = CAPTURE_TAGS.indexOf(this.tag);
				this.tag = CAPTURE_TAGS[(i + (ev.shiftKey ? CAPTURE_TAGS.length - 1 : 1)) % CAPTURE_TAGS.length];
				paint();
			}
			if (ev.key === "Enter" && !ev.isComposing && input.value.trim()) {
				ev.preventDefault();
				const text = input.value.trim();
				const ok = await p.log(this.tag, text);
				if (ok && attach && card) await p.noteLine(card, text);
				if (ok) new Notice(`Logged #${this.tag}${attach && card ? ` · added to ${card.basename}` : ""}`);
				this.close();
			}
		});
		this.contentEl.createDiv({ cls: "dm-focus-hint", text: "Tab or a click changes the tag. You can also type \"#star …\" or \"wish: …\". Enter saves, Esc cancels. Undo is in the panel." });
		paint();
		window.setTimeout(() => input.focus(), 0);
	}
	onClose() { this.contentEl.empty(); }
}

/** Least-used pair of player characters, with a question from your bank. */
export class PairModal extends Modal {
	private skip = 0;
	constructor(app: App, private plugin: DmFocus) { super(app); }

	async onOpen() { this.modalEl.addClass("dm-focus-pair", "dm-focus-pop"); await this.draw(); }

	private async draw() {
		const el = this.contentEl;
		el.empty();
		const pcs = this.plugin.partyFiles().map(f => f.basename);
		if (pcs.length < 2) { el.createEl("p", { text: "Add your player characters first (see the plugin settings)." }); return; }
		const order = pairsByUse(pcs.map(firstName), this.plugin.settings.pairUses);
		const pair = order[this.skip % order.length];
		const bankFile = this.app.vault.getAbstractFileByPath(this.plugin.settings.pairBankPath);
		const bank = bankFile instanceof TFile ? parsePairBank(await this.app.vault.cachedRead(bankFile)) : {};
		const questions = bank[pair] ?? [];
		this.titleEl.setText(pair);
		const uses = this.plugin.settings.pairUses[pair] ?? 0;
		el.createDiv({ cls: "dm-focus-hint", text: `${uses ? `Used ${uses} time${uses > 1 ? "s" : ""}` : "Not used yet"} · pair ${this.skip % order.length + 1} of ${order.length}, least used first` });
		if (questions.length) {
			const q = questions[Math.floor(Math.random() * questions.length)];
			el.createEl("p", { cls: "dm-focus-question", text: q });
		} else {
			const box = el.createDiv({ cls: "dm-focus-empty" });
			box.createEl("p", { text: "Put these two in a scene together and ask one of them about the other." });
			box.createEl("p", { cls: "dm-focus-hint", text: `To keep your own questions here, add "## ${pair}" with bullet questions to ${this.plugin.settings.pairBankPath}.` });
			const make = box.createEl("button", { text: bankFile ? "Open the question note" : "Create the question note" });
			make.onclick = async () => {
				let f = bankFile;
				if (!(f instanceof TFile)) f = await this.app.vault.create(this.plugin.settings.pairBankPath, `# Table Kit\n\n## ${pair}\n- \n`);
				if (f instanceof TFile) await this.app.workspace.getLeaf(false).openFile(f);
				this.close();
			};
		}
		const row = el.createDiv({ cls: "dm-focus-row" });
		const used = row.createEl("button", { text: "Used it", cls: "mod-cta" });
		used.onclick = async () => { await this.plugin.usePair(pair); new Notice(`Logged ${pair}`); this.close(); };
		const next = row.createEl("button", { text: "Another pair" });
		next.onclick = () => { this.skip++; this.draw(); };
	}
	onClose() { this.contentEl.empty(); }
}

/** End of session: everything logged, grouped by tag, plus spotlight counts. */
export class SummaryModal extends Modal {
	constructor(app: App, private plugin: DmFocus) { super(app); }

	async onOpen() {
		this.modalEl.addClass("dm-focus-summary", "dm-focus-pop");
		const f = this.plugin.sessionFile();
		const el = this.contentEl;
		if (!f) { this.titleEl.setText("Session summary"); el.createEl("p", { text: "No session note found." }); return; }
		this.titleEl.setText(`${f.basename}: end of night`);
		const log = parseLog(await this.app.vault.read(f), this.plugin.settings.logHeading);
		const spot = (this.app.metadataCache.getFileCache(f)?.frontmatter?.spotlight ?? {}) as Record<string, number>;
		const lines: string[] = [`## ${f.basename}: table log summary`];

		const spotNames = this.plugin.partyFiles().map(p => p.basename);
		if (spotNames.length) {
			el.createEl("h4", { text: "Spotlight" });
			lines.push("\n**Spotlight**");
			const ul = el.createEl("ul");
			const max = Math.max(1, ...spotNames.map(n => Number(spot[n] ?? 0)));
			for (const n of spotNames) {
				const c = Number(spot[n] ?? 0);
				const li = ul.createEl("li", { cls: c ? "" : "dm-focus-overdue" });
				li.createSpan({ text: `${n}: ${c}` });
				if (!c) li.createSpan({ text: " · no moment yet, give them the first scene next time" });
				else if (c * 3 < max) li.createSpan({ cls: "dm-focus-muted", text: " · well behind" });
				lines.push(`- ${n}: ${c}`);
			}
		}
		const talk = this.plugin.talkFor(this.plugin.currentSession());
		if (talk) {
			el.createEl("h4", { text: "In character (from the transcript)" });
			lines.push("\n**In character (lines, from the transcript)**");
			const ul = el.createEl("ul");
			const low = Math.min(...Object.values(talk));
			for (const [n, c] of Object.entries(talk)) {
				ul.createEl("li", { text: `${n}: ${c} lines`, cls: c === low ? "dm-focus-overdue" : "" });
				lines.push(`- ${n}: ${c}`);
			}
		}
		const labels: Record<string, string> = { star: "Stars", wish: "Wishes", promise: "Promises to keep", ruling: "Rulings", name: "Names invented", npc: "NPC notes", pair: "Character pairs used", note: "Other" };
		for (const tag of ["star", "wish", "promise", "ruling", "name", "npc", "pair", "note"]) {
			const items = log.filter(l => l.tag === tag || (tag === "note" && !(LOG_TAGS as string[]).includes(l.tag)));
			if (!items.length) continue;
			el.createEl("h4", { text: labels[tag] });
			lines.push(`\n**${labels[tag]}**`);
			const ul = el.createEl("ul");
			for (const it of items) { ul.createEl("li", { text: `${it.time} ${it.text}` }); lines.push(`- ${it.text}`); }
		}
		if (!log.length) el.createEl("p", { text: `Nothing logged under "${this.plugin.settings.logHeading}" yet. The pencil button in the panel adds lines.` });
		const row = el.createDiv({ cls: "dm-focus-row" });
		const copy = row.createEl("button", { text: "Copy as markdown", cls: "mod-cta" });
		copy.onclick = async () => { await navigator.clipboard.writeText(lines.join("\n")); new Notice("Copied"); };
		const open = row.createEl("button", { text: "Open the session note" });
		open.onclick = () => { this.app.workspace.getLeaf(false).openFile(f); this.close(); };
	}
	onClose() { this.contentEl.empty(); }
}

/** Jump to anyone in the active cast. Table-safe leaves out notes marked hidden. */
export class ActiveCastModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private plugin: DmFocus) {
		super(app);
		this.setPlaceholder(`Characters from the last ${plugin.settings.activeWindow} sessions`);
		this.setInstructions([{ command: "↵", purpose: "show the card" }, { command: "ctrl ↵", purpose: "open the note" }]);
	}
	getItems() { return this.plugin.activeCast(); }
	getItemText(f: TFile) {
		const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
		const g = fm?.glance ?? fm?.summary;
		return g ? `${f.basename} · ${String(g).slice(0, 80)}` : f.basename;
	}
	onChooseItem(f: TFile, ev: MouseEvent | KeyboardEvent) {
		if (ev.ctrlKey || ev.metaKey) this.app.workspace.getLeaf(false).openFile(f);
		else { this.plugin.show(f); this.plugin.openPanel(false); }
	}
}

/** Pick which session note spotlight and captures go to. */
export class SessionPicker extends FuzzySuggestModal<number> {
	constructor(app: App, private plugin: DmFocus) {
		super(app);
		this.setPlaceholder("Log tonight's table to which session note?");
	}
	getItems() { return [0, ...[...this.plugin.sessions().keys()].sort((a, b) => b - a)]; }
	getItemText(n: number) {
		if (n === 0) {
			const latest = Math.max(0, ...this.plugin.sessions().keys());
			return `Always the latest (now Session ${latest})`;
		}
		const f = this.plugin.sessions().get(n)!;
		const st = this.app.metadataCache.getFileCache(f)?.frontmatter?.status;
		return `Session ${n}${st ? ` · ${st}` : ""}${n === this.plugin.currentSession() ? " · current" : ""}`;
	}
	async onChooseItem(n: number) {
		this.plugin.settings.currentSession = n;
		await this.plugin.saveSettings();
		new Notice(`Logging to Session ${this.plugin.currentSession()}`);
		this.plugin.refresh();
	}
}

/** Work through notes that have no summary, the ones you'll meet soonest first. */
export class SummaryQueue extends FuzzySuggestModal<TFile> {
	private items: TFile[] = [];
	constructor(app: App, private plugin: DmFocus) {
		super(app);
		this.setPlaceholder("Notes missing a summary (active cast and most-linked first)");
		this.setInstructions([{ command: "↵", purpose: "write its summary in the panel" }]);
	}
	async onOpen() {
		this.items = await this.plugin.notesMissingSummary();
		super.onOpen();
		// Re-run the empty query now that the list is loaded.
		this.inputEl.dispatchEvent(new Event("input"));
	}
	getItems() { return this.items; }
	getItemText(f: TFile) { return f.path.replace(/\.md$/, ""); }
	onChooseItem(f: TFile) { this.plugin.editSummary(f); }
}

/** Everything the panel does, in one place. */
export class HelpModal extends Modal {
	constructor(app: App, private plugin: DmFocus) { super(app); }
	onOpen() {
		this.modalEl.addClass("dm-focus-help", "dm-focus-pop");
		this.titleEl.setText("How DM Focus works");
		const el = this.contentEl;
		const sec = (title: string, rows: [string, string][]) => {
			el.createEl("h4", { text: title });
			const dl = el.createEl("dl");
			for (const [k, v] of rows) { dl.createEl("dt", { text: k }); dl.createEl("dd", { text: v }); }
		};
		sec("The card", [
			["Follows your notes", "Open any note and its card appears. The pin icon stops the panel following, so it stays on one card while you read elsewhere."],
			["Summary", "1–3 sentences at the top. It comes from a summary field in the note's properties, else a Summary or Overview section, else the start of Description (marked \"from Description\"). The pencil writes a real one."],
			["Facts", "Read from the lines you already write: **Status:**, **Location:**, **Race:** and so on, before the first ## heading."],
			["Latest", "The newest [Session N] lines in the note: where they are now."],
			["DM only", "Lines and sections tagged #dm-only, and fields named Secret or True Nature. Hidden when secrets are hidden."],
			["Voice", "A voice property; clips named after the character in your voice clips folder; and \"Heard at the table\": the lines you spoke as them in your session transcripts, with a play button when the session recording is in your session audio folder."],
			["Ties", "From the Relationships section, a Family line, or a ties field. Click a name to see its card here; Ctrl/Cmd-click opens the note; hold Ctrl/Cmd and hover for a preview."],
			["Back and recent", "The arrows step through cards you've looked at. The names under them are your last few cards: one click back to the NPC you just ran."],
		]);
		sec("At the table", [
			["Spotlight", "Tap a player when they get a moment. The highlighted names have had the fewest. Right-click (or long-press) a name to take one back or reset it."],
			["Undo", "Every tap, capture and pair can be undone: the Undo button appears after each one, and there's an \"Undo the last table action\" command."],
			["Capture", "One line, tagged and timed, into the session note's Table log. Can also add it to the card's note."],
			["Pair", "The two players who've shared the fewest scenes, with a question for them."],
			["Statblock", "Search every statblock. Pin up to four for a fight; send any to Initiative Tracker."],
			["Cast", "Everyone from the last few sessions."],
			["Recap", "Spotlight, stars, wishes, promises and rulings, ready to copy into your recap."],
			["Session name in the header", "Click it to choose which session note you're logging to."],
			["Secrets shown / hidden", "Hides everything DM-only in the panel, and blurs #dm-only lines in your notes, for screen sharing."],
		]);
		new Setting(el).setName("Hotkeys").setDesc("Capture, Undo, Find a statblock and Hide secrets are worth a key each.")
			.addButton(b => b.setButtonText("Set hotkeys").setCta().onClick(() => { this.close(); openHotkeys(this.app); }));
		new Setting(el).setName("Summaries").setDesc("Work through the notes that don't have one yet, soonest-needed first.")
			.addButton(b => b.setButtonText("Notes missing a summary").onClick(() => { this.close(); new SummaryQueue(this.app, this.plugin).open(); }));
	}
	onClose() { this.contentEl.empty(); }
}

/** Open Settings > Hotkeys filtered to this plugin's commands. */
export function openHotkeys(app: App) {
	const setting = (app as any).setting;
	if (!setting) return;
	setting.open();
	setting.openTabById("hotkeys");
	const tab = setting.activeTab;
	try { tab?.searchComponent?.setValue("DM Focus"); tab?.updateHotkeyVisibility?.(); } catch { /* best effort */ }
}
