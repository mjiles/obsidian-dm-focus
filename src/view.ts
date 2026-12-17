import { Component, ItemView, Menu, Notice, Platform, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { firstName } from "./lib";
import { StatblockModal } from "./statblocks";
import { ActiveCastModal, PairModal, SessionPicker, SummaryModal, SummaryQueue, openHotkeys } from "./table";
import { renderCard, statLine } from "./card";
import type DmFocus from "./main";

export const VIEW_TYPE = "dm-focus-view";

export class FocusView extends ItemView {
	/** Children (rendered markdown, etc.) of the current render; unloaded on the next one. */
	private renderComp: Component | null = null;
	private renderToken = 0;
	private lastCardPath: string | null = null;
	private undoTimer: number | null = null;
	/** Sections the user opened, kept open across re-renders. */
	openSections = new Set<string>();
	/** Long values the user expanded, kept expanded across re-renders. */
	expanded = new Set<string>();
	/** One audio player for the panel: voice clips and lines from session recordings. */
	player: HTMLAudioElement | null = null;
	private playingKey: string | null = null;
	private stopAt: number | null = null;
	private playButtons = new Map<string, HTMLButtonElement>();

	constructor(leaf: WorkspaceLeaf, public plugin: DmFocus) { super(leaf); }
	getViewType() { return VIEW_TYPE; }
	getDisplayText() { return "DM focus"; }
	getIcon() { return "crosshair"; }
	async onOpen() { this.render(); }
	async onClose() { this.player?.pause(); this.renderComp?.unload(); if (this.undoTimer) window.clearTimeout(this.undoTimer); }

	async render() {
		const token = ++this.renderToken;
		const root = this.contentEl;
		const p = this.plugin;
		const file = p.current();
		const keepScroll = file?.path === this.lastCardPath ? root.scrollTop : 0;
		if (file?.path !== this.lastCardPath) this.stopAudio();
		this.playButtons.clear();
		this.lastCardPath = file?.path ?? null;

		// Build off-screen, then swap, so the panel never flashes empty.
		const frag = createDiv();
		const comp = new Component();
		comp.load();
		const safe = p.settings.tableSafe;

		this.header(frag);
		if (!p.settings.onboarded) await this.gettingStarted(frag);
		this.undoBar(frag);
		this.spotlightRow(frag);
		this.toolsRow(frag);
		this.navRow(frag);
		if (file) await renderCard(this, frag, file, comp);
		else frag.createDiv({ cls: "dm-focus-empty", text: "Open a character, place or session note and its card appears here." });
		this.pinned(frag);
		await this.footer(frag);

		if (token !== this.renderToken) { comp.unload(); return; }
		this.renderComp?.unload();
		this.renderComp = comp;
		root.empty();
		root.addClass("dm-focus");
		root.toggleClass("is-safe", safe);
		root.removeClass("size-small", "size-normal", "size-large");
		root.addClass(`size-${p.settings.textSize}`);
		while (frag.firstChild) root.appendChild(frag.firstChild);
		root.scrollTop = keepScroll;
	}

	/** A play/stop button for an audio file, optionally a window of it (seconds). */
	playButton(parent: HTMLElement, key: string, label: string, file: TFile, start: number, end?: number) {
		const playing = this.playingKey === key && !!this.player && !this.player.paused;
		const b = parent.createEl("button", { cls: "dm-focus-icon dm-focus-play", attr: { "aria-label": playing ? "Stop" : label, "aria-pressed": String(playing), title: label } });
		setIcon(b, playing ? "square" : "play");
		this.playButtons.set(key, b);
		b.onclick = () => this.togglePlay(key, file, start, end);
		return b;
	}

	private paintButtons() {
		for (const [k, b] of this.playButtons) {
			const on = k === this.playingKey && !!this.player && !this.player.paused;
			setIcon(b, on ? "square" : "play");
			b.setAttr("aria-pressed", String(on));
		}
	}

	stopAudio() { this.player?.pause(); this.playingKey = null; this.stopAt = null; this.paintButtons(); }

	private async togglePlay(key: string, file: TFile, start: number, end?: number) {
		if (this.playingKey === key && this.player && !this.player.paused) { this.stopAudio(); return; }
		if (!this.player) {
			this.player = new Audio();
			this.player.addEventListener("timeupdate", () => { if (this.stopAt !== null && this.player && this.player.currentTime >= this.stopAt) this.stopAudio(); });
			this.player.addEventListener("ended", () => this.stopAudio());
			this.player.addEventListener("pause", () => this.paintButtons());
		}
		const a = this.player;
		const src = this.app.vault.getResourcePath(file);
		try {
			if (a.dataset.path !== file.path) {
				a.dataset.path = file.path;
				a.src = src;
				await new Promise<void>((res, rej) => { a.addEventListener("loadedmetadata", () => res(), { once: true }); a.addEventListener("error", () => rej(new Error("can't read this audio file")), { once: true }); });
			}
			a.currentTime = start;
			this.playingKey = key;
			this.stopAt = end ?? null;
			await a.play();
		} catch (e) {
			this.playingKey = null;
			new Notice(`Couldn't play ${file.name}: ${(e as Error).message}`);
		}
		this.paintButtons();
	}

	/** A small icon button with an accessible name and a tooltip. */
	iconButton(parent: HTMLElement, icon: string, label: string, fn: (ev: MouseEvent) => void, cls = "dm-focus-icon") {
		const b = parent.createEl("button", { cls, attr: { "aria-label": label } });
		setIcon(b, icon);
		b.onclick = fn;
		return b;
	}

	private header(root: HTMLElement) {
		const p = this.plugin;
		const safe = p.settings.tableSafe;
		const head = root.createDiv({ cls: "dm-focus-head" });
		const left = head.createDiv({ cls: "dm-focus-title" });
		left.createSpan({ text: "DM Focus" });
		const s = p.sessionFile();
		const sess = left.createEl("button", { cls: "dm-focus-session", attr: { "aria-label": s ? `Logging to ${s.basename}. Click to choose another session.` : "No session note. Click to choose one." } });
		sess.createSpan({ text: s ? s.basename : "No session" });
		setIcon(sess.createSpan({ cls: "dm-focus-caret" }), "chevron-down");
		sess.onclick = () => new SessionPicker(this.app, p).open();

		const right = head.createDiv({ cls: "dm-focus-row" });
		this.iconButton(right, "help-circle", "How DM Focus works", () => p.openHelp());
		const safeBtn = right.createEl("button", { cls: "dm-focus-safe", attr: { "aria-pressed": String(safe), "aria-label": safe ? "Secrets are hidden. Click to show them." : "Secrets are shown. Click to hide them before sharing your screen." } });
		setIcon(safeBtn.createSpan(), safe ? "eye-off" : "eye");
		safeBtn.createSpan({ text: safe ? "Secrets hidden" : "Secrets shown" });
		safeBtn.onclick = () => p.toggleSafe();
	}

	private async gettingStarted(root: HTMLElement) {
		const p = this.plugin;
		const box = root.createDiv({ cls: "dm-focus-onboard", attr: { role: "region", "aria-label": "Getting started" } });
		box.createDiv({ cls: "dm-focus-label", text: "Getting started" });
		const ul = box.createEl("ul");
		const item = (ok: boolean, text: string, action?: [string, () => void]) => {
			const li = ul.createEl("li", { cls: ok ? "is-ok" : "is-todo" });
			setIcon(li.createSpan({ cls: "dm-focus-check", attr: { "aria-label": ok ? "done" : "to do" } }), ok ? "check" : "circle");
			const t = li.createSpan({ text: text + " " });
			if (action) { const b = t.createEl("button", { cls: "dm-focus-link", text: action[0] }); b.onclick = action[1]; }
		};
		const party = p.partyFiles();
		item(party.length > 0, party.length ? `${party.length} players found: ${party.map(f => firstName(f.basename)).join(", ")}` : "No player characters found", party.length ? undefined : ["Settings", () => this.openSettings()]);
		const s = p.sessionFile();
		item(!!s, s ? `Logging to ${s.basename}` : "No session note found", ["Change", () => new SessionPicker(this.app, p).open()]);
		item(true, `${p.statblocks.all().length} statblocks searchable`);
		const missing = (await p.notesMissingSummary()).length;
		item(missing === 0, missing ? `${missing} notes have no summary yet` : "Every note has a summary", missing ? ["Start", () => new SummaryQueue(this.app, p).open()] : undefined);
		item(false, "Give Capture, Undo and Hide secrets a hotkey", ["Set hotkeys", () => openHotkeys(this.app)]);
		const row = box.createDiv({ cls: "dm-focus-row" });
		const help = row.createEl("button", { text: "How it works" });
		help.onclick = () => p.openHelp();
		const done = row.createEl("button", { text: "Done", cls: "mod-cta" });
		done.onclick = async () => { p.settings.onboarded = true; await p.saveSettings(); this.render(); };
	}

	private openSettings() {
		const setting = (this.app as any).setting;
		setting?.open(); setting?.openTabById(this.plugin.manifest.id);
	}

	private undoBar(root: HTMLElement) {
		const p = this.plugin;
		const live = root.createDiv({ cls: "dm-focus-undo", attr: { "aria-live": "polite" } });
		const a = p.lastAction;
		if (!a || Date.now() - a.at > 12000 || !p.undoStack.length) { live.addClass("is-empty"); return; }
		live.createSpan({ text: a.label });
		const b = live.createEl("button", { cls: "dm-focus-link", text: "Undo" });
		b.onclick = () => p.undo();
		if (this.undoTimer) window.clearTimeout(this.undoTimer);
		this.undoTimer = window.setTimeout(() => this.render(), 12100 - (Date.now() - a.at));
	}

	private spotlightRow(root: HTMLElement) {
		const p = this.plugin;
		const pcs = p.partyFiles();
		if (!pcs.length) return;
		const s = p.sessionFile();
		const counts = ((s && this.app.metadataCache.getFileCache(s)?.frontmatter?.spotlight) || {}) as Record<string, number>;
		const n = (name: string) => Number(counts[name] ?? 0);
		const min = Math.min(...pcs.map(f => n(f.basename)));
		const max = Math.max(...pcs.map(f => n(f.basename)));
		const wrap = root.createDiv({ cls: "dm-focus-section" });
		const head = wrap.createDiv({ cls: "dm-focus-row" });
		head.createDiv({ cls: "dm-focus-label", text: "Spotlight · tap when someone gets a moment" });
		this.iconButton(head, "more-horizontal", "Spotlight options", ev => {
			const m = new Menu();
			m.addItem(i => i.setTitle("Undo the last tap").setIcon("undo-2").setDisabled(!p.undoStack.length).onClick(() => p.undo()));
			m.addItem(i => i.setTitle("Reset everyone to 0 for this session").setIcon("rotate-ccw").onClick(() => p.resetSpotlight()));
			m.showAtMouseEvent(ev);
		});
		const row = wrap.createDiv({ cls: "dm-focus-chips" });
		for (const f of pcs) {
			const c = n(f.basename);
			const due = c === min && max > min; // nobody is "due" while everyone is level
			const b = row.createEl("button", { cls: "dm-focus-chip" + (due ? " is-due" : "") });
			b.setAttr("aria-label", `${f.basename}: ${c} moment${c === 1 ? "" : "s"}${due ? ", due for one" : ""}. Click to add one; right-click to take one back.`);
			b.setAttr("title", `${f.basename} · ${c}${due ? " · due" : ""}\nClick +1 · right-click for −1 or reset`);
			if (due) b.createSpan({ cls: "dm-focus-due", text: "●", attr: { "aria-hidden": "true" } });
			b.createSpan({ cls: "dm-focus-chip-name", text: firstName(f.basename) });
			b.createSpan({ cls: "dm-focus-num", text: String(c) });
			const menu = (ev: MouseEvent) => {
				ev.preventDefault();
				const m = new Menu();
				m.addItem(i => i.setTitle(`Take one back (${c} → ${Math.max(0, c - 1)})`).setIcon("minus").setDisabled(!c).onClick(() => p.spotlight(f.basename, -1)));
				m.addItem(i => i.setTitle("Reset to 0").setIcon("rotate-ccw").setDisabled(!c).onClick(() => p.resetSpotlight(f.basename)));
				m.addSeparator();
				m.addItem(i => i.setTitle(`Show ${firstName(f.basename)}'s card`).setIcon("id-card").onClick(() => p.show(f)));
				m.showAtMouseEvent(ev);
			};
			let pressTimer: number | null = null;
			let longPressed = false;
			b.addEventListener("contextmenu", menu);
			if (Platform.isMobile) {
				b.addEventListener("touchstart", ev => { longPressed = false; pressTimer = window.setTimeout(() => { longPressed = true; menu(new MouseEvent("contextmenu", { clientX: ev.touches[0].clientX, clientY: ev.touches[0].clientY })); }, 550); });
				b.addEventListener("touchend", () => { if (pressTimer) window.clearTimeout(pressTimer); });
			}
			b.onclick = () => { if (!longPressed) p.spotlight(f.basename, 1); longPressed = false; };
		}
		// Who actually talked, from the transcript: this session's if it exists, else the latest one.
		const t = p.transcripts.get(p.currentSession()) ?? p.latestTranscript();
		const talk = t && p.talkFor(t.session);
		if (t && talk) {
			const low = Math.min(...pcs.map(f => talk[f.basename] ?? 0));
			const line = wrap.createDiv({ cls: "dm-focus-talk", attr: { title: "Lines spoken in character, counted from the session transcript" } });
			line.createSpan({ cls: "dm-focus-muted", text: `In character, Session ${t.session}: ` });
			pcs.forEach((f, i) => {
				const c = talk[f.basename] ?? 0;
				line.createSpan({ cls: c === low ? "dm-focus-talk-low" : "", text: `${firstName(f.basename)} ${c}` });
				if (i < pcs.length - 1) line.createSpan({ cls: "dm-focus-muted", text: " · " });
			});
		}
	}

	private toolsRow(root: HTMLElement) {
		const p = this.plugin;
		const row = root.createDiv({ cls: "dm-focus-tools" });
		const tool = (icon: string, text: string, label: string, fn: () => void) => {
			const b = row.createEl("button", { cls: "dm-focus-tool", attr: { "aria-label": label, title: label } });
			setIcon(b.createSpan(), icon);
			b.createSpan({ cls: "dm-focus-tool-text", text });
			b.onclick = fn;
		};
		tool("pencil", "Capture", "Capture a line to the table log", () => p.openCapture());
		tool("users", "Pair", "Suggest two players to put in a scene", () => new PairModal(this.app, p).open());
		tool("swords", "Statblock", "Find a statblock", () => p.openStatblockSearch());
		tool("contact", "Cast", "Characters from the last few sessions", () => new ActiveCastModal(this.app, p).open());
		tool("list-checks", "Recap", "End of night: spotlight, stars, promises", () => new SummaryModal(this.app, p).open());
	}

	private navRow(root: HTMLElement) {
		const p = this.plugin;
		const row = root.createDiv({ cls: "dm-focus-nav" });
		const back = this.iconButton(row, "arrow-left", "Back to the previous card", () => p.go(-1));
		back.disabled = p.pos <= 0;
		const fwd = this.iconButton(row, "arrow-right", "Forward", () => p.go(1));
		fwd.disabled = p.pos >= p.history.length - 1;
		const recent = row.createDiv({ cls: "dm-focus-recent", attr: { role: "list", "aria-label": "Recent cards" } });
		for (const f of p.recent(5)) {
			const b = recent.createEl("button", { cls: "dm-focus-recent-item", text: f.basename, attr: { role: "listitem", title: `Show ${f.basename}` } });
			b.onclick = () => p.show(f);
		}
		const follow = this.iconButton(row, p.settings.follow ? "pin-off" : "pin", p.settings.follow ? "Keep this card: stop following the note you open" : "Follow the note you open again", () => p.toggleFollow());
		follow.setAttr("aria-pressed", String(!p.settings.follow));
		follow.toggleClass("is-on", !p.settings.follow);
	}

	private pinned(root: HTMLElement) {
		const p = this.plugin;
		const names = p.settings.pinned;
		if (!names.length) return;
		const box = root.createDiv({ cls: "dm-focus-section dm-focus-pins" });
		const head = box.createDiv({ cls: "dm-focus-row" });
		head.createDiv({ cls: "dm-focus-label", text: "Pinned for this fight" });
		const clear = head.createEl("button", { cls: "dm-focus-link", text: "Unpin all" });
		clear.onclick = async () => { p.settings.pinned = []; await p.saveSettings(); p.refresh(); };
		for (const name of names) {
			const e = p.statblocks.find(name);
			const r = box.createDiv({ cls: "dm-focus-pin" });
			const h = r.createDiv({ cls: "dm-focus-row" });
			const t = h.createEl("button", { cls: "dm-focus-link dm-focus-pin-name", text: name, attr: { "aria-label": `Show ${name}'s full statblock` } });
			if (!e) h.createSpan({ cls: "dm-focus-muted", text: "not found" });
			else {
				t.onclick = () => new StatblockModal(this.app, p, e).open();
				const init = h.createEl("button", { cls: "dm-focus-link", text: "Initiative", attr: { "aria-label": `Add ${name} to initiative` } });
				init.onclick = () => p.statblocks.addToInitiative(e);
				const s = p.statblocks.summary(e);
				if (s) statLine(r, s);
			}
			const x = h.createEl("button", { cls: "dm-focus-link", text: "Unpin", attr: { "aria-label": `Unpin ${name}` } });
			x.onclick = () => p.togglePin(name);
		}
	}

	private async footer(root: HTMLElement) {
		const p = this.plugin;
		if (!p.settings.onboarded) return;
		const t = p.latestTranscript();
		if (t && p.sessionNoteBehind(t.session)) {
			const n = root.createDiv({ cls: "dm-focus-footer dm-focus-nudge" });
			n.createSpan({ text: `Session ${t.session}'s transcript is in, but its session note still looks like prep. Run your session summary on it and the cards update themselves.` });
			const b = n.createEl("button", { cls: "dm-focus-link", text: "Open the transcript" });
			b.onclick = () => this.app.workspace.getLeaf(false).openFile(t.file);
		}
		const missing = (await p.notesMissingSummary()).length;
		if (!missing) return;
		const f = root.createDiv({ cls: "dm-focus-footer" });
		f.createSpan({ text: `${missing} notes have no summary.` });
		const b = f.createEl("button", { cls: "dm-focus-link", text: "Write the next one" });
		b.onclick = async () => { const next = (await p.notesMissingSummary())[0]; if (next) p.editSummary(next); };
		const all = f.createEl("button", { cls: "dm-focus-link", text: "See all" });
		all.onclick = () => new SummaryQueue(this.app, p).open();
	}
}
