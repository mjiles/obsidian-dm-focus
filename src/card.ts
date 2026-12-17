import { Component, MarkdownRenderer, TFile, setIcon } from "obsidian";
import {
	NoteField, ParsedNote, StatSummary, Tie, cleanText, linkTarget, noteSummary, parseNote, parseTies,
	ring, sentenceCount, stripLinks, clipWindow,
} from "./lib";
import { StatblockModal, StatEntry } from "./statblocks";
import type { FocusView } from "./view";

interface Edge { name: string; label: string; secret: boolean; weak: boolean; incoming: boolean }

const DM_ONLY = /#dm-only\b/i;

/** Draw the card for one note into `root`. Reads the note's own lines; frontmatter fields override. */
export async function renderCard(view: FocusView, root: HTMLElement, file: TFile, comp: Component) {
	const p = view.plugin;
	const app = view.app;
	const safe = p.settings.tableSafe;
	const fm = (app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, any>;
	const note = parseNote(await app.vault.cachedRead(file));
	const type = String(fm.type ?? "").toLowerCase();
	const card = root.createDiv({ cls: "dm-focus-card" });

	if (safe && fm.hidden === true) {
		card.createEl("h3", { cls: "dm-focus-name", text: file.basename });
		card.createDiv({ cls: "dm-focus-muted", text: "This note is marked hidden. Show secrets to see it." });
		return;
	}
	const show = (secret: boolean) => !(safe && secret);
	const used = new Set<string>();
	const f = (k: string): NoteField | undefined => note.fields[k];

	// Name, kind, and the two actions you reach for: open the note, write the summary.
	const head = card.createDiv({ cls: "dm-focus-cardhead" });
	const name = head.createEl("h3", { cls: "dm-focus-name" });
	const nameBtn = name.createEl("button", { cls: "dm-focus-namebtn", text: file.basename, attr: { "aria-label": `Open ${file.basename} in the editor` } });
	nameBtn.onclick = () => app.workspace.getLeaf(false).openFile(file);
	view.iconButton(head, "file-text", `Open ${file.basename} in the editor`, () => app.workspace.getLeaf(false).openFile(file));

	const sub: string[] = [];
	if (type) sub.push(type === "npc" ? "NPC" : type === "pc" ? "Player character" : type[0].toUpperCase() + type.slice(1));
	const short = (t: string) => t.replace(/\s*\([^)]*\)/g, "").replace(/\s*[;—–].*$/, "").trim();
	for (const k of ["race", "class"]) { const v = f(k); const t = v ? short(v.text) : ""; if (v && show(v.secret) && t && t.length < 40) { sub.push(t); used.add(k); } }
	const age = f("age"); if (age && show(age.secret) && age.text.length < 24 && !/unknown/i.test(age.text)) { sub.push(`age ${age.text}`); used.add("age"); }
	if (sub.length) card.createDiv({ cls: "dm-focus-sub", text: sub.join(" · ") });

	summaryBlock(view, card, file, fm, note);
	if (fm.glance) card.createDiv({ cls: "dm-focus-glance", text: stripLinks(fm.glance) });

	// Facts: the lines you already write, chosen for the kind of note.
	const facts = card.createDiv({ cls: "dm-focus-facts" });
	const row = (label: string, text: string, secret = false, key = label) => {
		if (!text || !show(secret)) return;
		const r = facts.createDiv({ cls: "dm-focus-field" + (secret ? " is-secret" : "") });
		r.createDiv({ cls: "dm-focus-key", text: label });
		const v = r.createDiv({ cls: "dm-focus-val" });
		if (secret) v.createSpan({ cls: "dm-focus-badge", text: "DM" });
		clampText(view, v, text, `${file.path}#${key}`);
	};
	const fieldRow = (label: string, k: string) => {
		const v = f(k); if (!v || used.has(k)) return;
		used.add(k);
		row(label, v.text, v.secret, k);
	};
	// Status: the full line if you may see it, otherwise the plain frontmatter status.
	const st = f("status");
	if (st && show(st.secret)) fieldRow("Status", "status");
	else if (fm.status && !/^unknown$/i.test(String(fm.status))) row("Status", stripLinks(fm.status));
	used.add("status");
	if (fm.location) { row("Where", stripLinks(fm.location)); used.add("location"); } else fieldRow("Where", "location");
	if (type === "location") {
		for (const [label, k] of [["Region", "region"], ["People", "population"], ["Rule", "government"], ["Feel", "atmosphere"]] as const) fieldRow(label, k);
	} else {
		for (const [label, k] of [["Role", "role"], ["Job", "occupation"], ["Side", "affiliation"], ["Family", "family"]] as const) fieldRow(label, k);
	}
	if (fm.want) row("Wants", stripLinks(fm.want));
	if (fm.stake) row("Stake", stripLinks(fm.stake));
	if (!facts.childElementCount) {
		// Unknown shape: the first few short lead fields.
		for (const k of note.fieldOrder.filter(k => !used.has(k) && note.fields[k].text.length < 140 && !/^(description|notes|stats)$/.test(k)).slice(0, 4))
			fieldRow(note.fields[k].key, k);
	}
	if (!facts.childElementCount) facts.remove();

	// Latest: the newest "[Session N]" lines, which is where they are now.
	const latest = note.latest.filter(l => show(l.secret)).slice(0, 2);
	if (latest.length) {
		const box = card.createDiv({ cls: "dm-focus-section dm-focus-latest" });
		box.createDiv({ cls: "dm-focus-label", text: "Latest" });
		for (const l of latest) {
			const r = box.createDiv({ cls: "dm-focus-latest-item" + (l.secret ? " is-secret" : "") });
			r.createSpan({ cls: "dm-focus-mono dm-focus-sess", text: `S${l.session}` });
			const t = r.createDiv({ cls: "dm-focus-val" });
			if (l.secret) t.createSpan({ cls: "dm-focus-badge", text: "DM" });
			clampText(view, t, l.text, `${file.path}#latest${l.session}${l.text.slice(0, 12)}`);
		}
	}

	// DM only: secret fields not shown above, and the start of each #dm-only section.
	if (!safe) {
		const items: [string, string][] = [];
		if (fm.secret) items.push(["Secret", stripLinks(fm.secret)]);
		for (const k of note.fieldOrder) { const v = note.fields[k]; if (v.secret && !used.has(k)) items.push([v.key, v.text]); }
		for (const s of note.sections) if (s.secret && !/^relationships?$/i.test(s.heading)) {
			const lines = s.body.split(/\r?\n/).map(l => l.replace(/^\s*[-*+]\s+/, "")).filter(l => l.trim()).map(cleanText).filter(Boolean);
			if (lines.length) items.push([s.heading, lines.join(" ")]);
		}
		if (items.length) {
			const sec = card.createDiv({ cls: "dm-focus-secret", attr: { role: "note", "aria-label": "DM only" } });
			sec.createDiv({ cls: "dm-focus-key", text: "DM only" });
			for (const [k, v] of items.slice(0, 4)) {
				const r = sec.createDiv({ cls: "dm-focus-secret-item" });
				r.createSpan({ cls: "dm-focus-secret-key", text: `${k}: ` });
				clampText(view, r, v, `${file.path}#secret-${k}`);
			}
		}
	}

	voice(view, card, file, fm, note);
	const inNote = p.statblocks.inNote(file.path);
	if (inNote.length > 1) statList(view, card, inNote);
	else { const stat = p.statblocks.forNote(file, fm); if (stat) statSummary(view, card, stat, p.statblocks.summary(stat)); }
	ties(view, card, file, fm, note);
	moreSections(view, card, file, note, comp);
}

/** Text that clamps to three lines until clicked. */
function clampText(view: FocusView, el: HTMLElement, text: string, key: string) {
	const span = el.createSpan({ text, cls: "dm-focus-clamp" });
	if (text.length < 180) return;
	const open = view.expanded.has(key);
	span.toggleClass("is-open", open);
	const b = el.createEl("button", { cls: "dm-focus-link dm-focus-more", text: open ? "less" : "more", attr: { "aria-expanded": String(open) } });
	b.onclick = () => {
		const now = !span.hasClass("is-open");
		span.toggleClass("is-open", now);
		b.setText(now ? "less" : "more");
		b.setAttr("aria-expanded", String(now));
		if (now) view.expanded.add(key); else view.expanded.delete(key);
	};
}

function summaryBlock(view: FocusView, card: HTMLElement, file: TFile, fm: Record<string, any>, note: ParsedNote) {
	const p = view.plugin;
	const safe = p.settings.tableSafe;
	const sum = noteSummary(fm, note);
	const box = card.createDiv({ cls: "dm-focus-summarybox" });

	if (p.editSummaryFor === file.path) {
		const own = typeof fm.summary === "string" ? fm.summary : "";
		const ta = box.createEl("textarea", { cls: "dm-focus-summary-edit", attr: { rows: "4", "aria-label": `Summary of ${file.basename}, one to three sentences` } });
		ta.value = p.summaryDraftText ?? (own || sum.text);
		const meta = box.createDiv({ cls: "dm-focus-hint", attr: { "aria-live": "polite" } });
		const count = () => {
			const n = sentenceCount(ta.value);
			meta.setText(`${n} sentence${n === 1 ? "" : "s"} · ${ta.value.trim().length} characters${n > 3 ? " · aim for 1 to 3" : ""}`);
			meta.toggleClass("is-warn", n > 3);
		};
		count();
		ta.addEventListener("input", () => { p.summaryDraftText = ta.value; count(); });
		box.createDiv({ cls: "dm-focus-hint", text: own ? "" : sum.text ? `Started from your ${sum.source === "section" ? "Summary section" : "Description"}: trim it to who they are and why they matter now.` : "Who or what is this, and why does it matter right now? Add #dm-only to hide it at the table." });
		const row = box.createDiv({ cls: "dm-focus-row" });
		const save = row.createEl("button", { cls: "mod-cta", text: "Save" });
		const cancel = row.createEl("button", { text: "Cancel" });
		row.createSpan({ cls: "dm-focus-hint", text: "Ctrl/Cmd+Enter saves · Esc cancels" });
		save.onclick = () => p.saveSummary(file, ta.value);
		cancel.onclick = () => p.cancelSummary();
		ta.addEventListener("keydown", ev => {
			if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); p.saveSummary(file, ta.value); }
			if (ev.key === "Escape") { ev.preventDefault(); p.cancelSummary(); }
		});
		let tries = 0;
		const focus = () => {
			if (ta.isConnected) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
			else if (tries++ < 20) window.setTimeout(focus, 25);
		};
		focus();
		return;
	}

	const edit = (label: string) => {
		const b = box.createEl("button", { cls: "dm-focus-link dm-focus-summary-cta", text: label, attr: { "aria-label": `${label} for ${file.basename}` } });
		b.onclick = () => p.editSummary(file);
	};
	if (sum.source === "none") {
		box.addClass("is-missing");
		box.createSpan({ cls: "dm-focus-muted", text: "No summary yet. " });
		edit("Write 1–3 sentences");
		return;
	}
	if (safe && sum.secret) { box.createDiv({ cls: "dm-focus-muted", text: "Summary hidden (it's tagged #dm-only)." }); return; }
	box.createDiv({ cls: "dm-focus-summary", text: sum.text });
	if (sum.source === "summary") {
		const b = box.createEl("button", { cls: "dm-focus-link dm-focus-summary-edit-btn", attr: { "aria-label": `Edit the summary of ${file.basename}` } });
		setIcon(b, "pencil");
		b.onclick = () => p.editSummary(file);
	} else {
		const from = box.createDiv({ cls: "dm-focus-hint" });
		from.createSpan({ text: `From ${sum.source === "section" ? "the Summary section" : "Description"}. ` });
		const b = from.createEl("button", { cls: "dm-focus-link", text: "Write a real summary" });
		b.onclick = () => p.editSummary(file);
	}
}

function voice(view: FocusView, card: HTMLElement, file: TFile, fm: Record<string, any>, note: ParsedNote) {
	const p = view.plugin;
	const quotes = (Array.isArray(fm.voice_lines) ? fm.voice_lines : fm.voice_lines ? [fm.voice_lines] : []) as unknown[];
	const clips = p.voiceClips(file);
	const heard = p.heardLines(file);
	if (!fm.voice && !quotes.length && !clips.length && !heard.length) return;

	const box = card.createDiv({ cls: "dm-focus-section dm-focus-voice" });
	box.createDiv({ cls: "dm-focus-label", text: "Voice" });
	if (fm.voice) box.createDiv({ cls: "dm-focus-val", text: stripLinks(fm.voice) });
	for (const l of quotes.slice(0, 3)) box.createDiv({ cls: "dm-focus-quote", text: `“${stripLinks(l)}”` });

	for (const c of clips) {
		const r = box.createDiv({ cls: "dm-focus-row dm-focus-clip" });
		const label = c.basename.slice(file.basename.length).replace(/^[\s_-]+/, "") || "clip";
		view.playButton(r, `clip:${c.path}`, `Play ${file.basename}'s voice clip: ${label}`, c, 0);
		r.createSpan({ text: label });
	}

	if (heard.length) {
		const sub = box.createDiv({ cls: "dm-focus-sublabel", text: "Heard at the table" });
		sub.setAttr("title", "Lines you spoke as this character, from your transcripts");
		for (const h of heard.slice(0, 3)) {
			const r = box.createDiv({ cls: "dm-focus-heard" });
			const audio = p.audioFor(h.session);
			const [start, end] = clipWindow(h.line);
			if (audio) view.playButton(r, `heard:${h.session}:${h.line.t}`, `Play this line from Session ${h.session} at ${h.line.stamp}`, audio, start, end);
			else r.createSpan({ cls: "dm-focus-noaudio", attr: { title: `Put Session ${h.session}'s recording in ${p.settings.audioFolder} to hear this line` } });
			r.createSpan({ cls: "dm-focus-mono dm-focus-sess", text: `S${h.session} ${h.line.stamp.replace(/^00:/, "")}` });
			const t = r.createDiv({ cls: "dm-focus-quote" });
			clampText(view, t, `“${h.line.text}”${h.line.npc && h.line.npc.toLowerCase() !== file.basename.toLowerCase() ? ` (as ${h.line.npc})` : ""}`, `${file.path}#heard${h.session}-${h.line.t}`);
		}
		if (heard.length > 3) box.createDiv({ cls: "dm-focus-hint", text: `${heard.length - 3} more in your transcripts.` });
	}

	// The transcript has them in a session their note doesn't mention yet.
	const spokeIn = heard.length ? heard[0].session : 0;
	const noted = Math.max(0, ...note.latest.map(l => l.session));
	if (spokeIn > noted && !p.settings.tableSafe) {
		const n = box.createDiv({ cls: "dm-focus-nudge" });
		n.createSpan({ text: `Spoke in Session ${spokeIn}, but this note has nothing from it yet. ` });
		const t = p.transcripts.get(spokeIn);
		if (t) { const b = n.createEl("button", { cls: "dm-focus-link", text: "Open the transcript" }); b.onclick = () => view.app.workspace.getLeaf(false).openFile(t.file); }
	}
}

function statSummary(view: FocusView, card: HTMLElement, e: StatEntry, s: StatSummary | null) {
	const p = view.plugin;
	const box = card.createDiv({ cls: "dm-focus-section dm-focus-stat" });
	const head = box.createDiv({ cls: "dm-focus-row" });
	head.createDiv({ cls: "dm-focus-label", text: e.name === p.current()?.basename ? "Statblock" : `Statblock: ${e.name}` });
	const full = head.createEl("button", { cls: "dm-focus-link", text: "Full", attr: { "aria-label": `Show ${e.name}'s full statblock` } });
	full.onclick = () => new StatblockModal(view.app, p, e).open();
	const init = head.createEl("button", { cls: "dm-focus-link", text: "Initiative", attr: { "aria-label": `Add ${e.name} to initiative` } });
	init.onclick = () => p.statblocks.addToInitiative(e);
	const pinned = p.settings.pinned.includes(e.name);
	const pin = head.createEl("button", { cls: "dm-focus-link", text: pinned ? "Unpin" : "Pin", attr: { "aria-pressed": String(pinned), "aria-label": `${pinned ? "Unpin" : "Pin"} ${e.name} for this fight` } });
	pin.onclick = () => p.togglePin(e.name);
	if (!s) { box.createDiv({ cls: "dm-focus-muted", text: "Open Full to see it." }); return; }
	statLine(box, s);
}

/** A note with several statblocks (a session's encounters): one line each, pin them all at once. */
function statList(view: FocusView, card: HTMLElement, entries: StatEntry[]) {
	const p = view.plugin;
	const box = card.createDiv({ cls: "dm-focus-section dm-focus-stat" });
	const head = box.createDiv({ cls: "dm-focus-row" });
	head.createDiv({ cls: "dm-focus-label", text: `${entries.length} statblocks in this note` });
	const all = head.createEl("button", { cls: "dm-focus-link", text: "Pin all", attr: { "aria-label": "Pin every statblock in this note for the fight" } });
	all.onclick = async () => { p.settings.pinned = [...new Set([...p.settings.pinned, ...entries.map(e => e.name)])].slice(-4); await p.saveSettings(); p.refresh(); };
	for (const e of entries) {
		const r = box.createDiv({ cls: "dm-focus-row dm-focus-statrow" });
		const n = r.createEl("button", { cls: "dm-focus-link dm-focus-pin-name", text: e.name, attr: { "aria-label": `Show ${e.name}'s full statblock` } });
		n.onclick = () => new StatblockModal(view.app, p, e).open();
		const s = p.statblocks.summary(e);
		if (s) r.createSpan({ cls: "dm-focus-mono dm-focus-muted", text: [s.ac && `AC ${s.ac.split(" ")[0]}`, s.hp && `HP ${s.hp.split(" ")[0]}`].filter(Boolean).join(" · ") });
		const pinned = p.settings.pinned.includes(e.name);
		const pin = r.createEl("button", { cls: "dm-focus-link", text: pinned ? "Unpin" : "Pin", attr: { "aria-pressed": String(pinned) } });
		pin.onclick = () => p.togglePin(e.name);
	}
}

export function statLine(box: HTMLElement, s: StatSummary) {
	const nums = box.createDiv({ cls: "dm-focus-nums" });
	const n = (k: string, v?: string | number) => { if (v === undefined || v === "") return; const d = nums.createDiv(); d.createSpan({ cls: "dm-focus-key", text: k }); d.createSpan({ cls: "dm-focus-mono", text: ` ${v}` }); };
	n("AC", s.ac); n("HP", s.hp); n("Init", s.initMod === undefined ? undefined : (s.initMod >= 0 ? "+" : "") + s.initMod); n("CR", s.cr);
	if (s.speed) box.createDiv({ cls: "dm-focus-speed", text: `Speed ${s.speed}` });
	for (const a of s.attacks.slice(0, 4)) {
		const r = box.createDiv({ cls: "dm-focus-attack" });
		r.createSpan({ text: a.name });
		const bonus = a.bonus === undefined || (a.bonus === 0 && !a.damage) ? "" : (a.bonus >= 0 ? "+" : "") + a.bonus;
		r.createSpan({ cls: "dm-focus-mono", text: [bonus, a.damage ?? ""].filter(Boolean).join(" · ") });
	}
}

function ties(view: FocusView, card: HTMLElement, file: TFile, fm: Record<string, any>, note: ParsedNote) {
	const p = view.plugin;
	const safe = p.settings.tableSafe;
	const own: Tie[] = [...parseTies(fm.ties), ...note.relationships];
	let edges: Edge[] = [
		...own.map(t => ({ name: t.target, label: t.label, secret: t.secret, weak: false, incoming: false })),
		...p.incomingTo(file.basename).map(i => ({ name: i.from, label: i.tie.label, secret: i.tie.secret, weak: false, incoming: true })),
	];
	if (!edges.length && p.settings.linkFallback) edges = p.linkedCharacters(file).map(n => ({ name: n, label: "", secret: false, weak: true, incoming: false }));
	const seen = new Set<string>();
	edges = edges.filter(e => e.name !== file.basename && !(safe && e.secret) && !seen.has(e.name) && !!seen.add(e.name)).slice(0, 16);
	if (!edges.length) return;

	const box = card.createDiv({ cls: "dm-focus-section" });
	const type = String(view.app.metadataCache.getFileCache(file)?.frontmatter?.type ?? "");
	box.createDiv({ cls: "dm-focus-label", text: edges.every(e => e.weak) ? (type === "session" ? "Who's in this session" : "Characters this note mentions") : "Ties" });
	if (edges.length >= 3) box.appendChild(web(view, file, edges));
	const list = box.createDiv({ cls: "dm-focus-ties" });
	for (const e of edges) {
		const r = list.createDiv({ cls: "dm-focus-tie" });
		const exists = !!view.app.metadataCache.getFirstLinkpathDest(e.name, file.path);
		const a = r.createEl("a", { cls: "internal-link" + (e.secret ? " is-secret" : "") + (exists ? "" : " is-unresolved"), text: e.name, attr: { href: "#", title: exists ? "Click: show here · Ctrl/Cmd-click: open note" : "No note with this name yet" } });
		a.onclick = ev => { ev.preventDefault(); if (exists) p.showLink(e.name, file.path, ev.ctrlKey || ev.metaKey); };
		a.addEventListener("mouseover", ev => {
			if (exists) view.app.workspace.trigger("hover-link", { event: ev, source: "dm-focus-view", hoverParent: view, targetEl: a, linktext: e.name, sourcePath: file.path });
		});
		const bits = [e.incoming && e.label ? `in their note: ${e.label}` : e.label, e.secret ? "secret" : ""].filter(Boolean);
		if (bits.length) r.createSpan({ cls: "dm-focus-muted", text: ` · ${bits.join(" · ")}` });
	}
}

/** One-hop web: the open note in the middle, its ties on a ring; secret ties dashed. Labels sit outside the ring. */
function web(view: FocusView, file: TFile, all: Edge[]): SVGSVGElement {
	const nodes = all.slice(0, 8);
	const ns = "http://www.w3.org/2000/svg", W = 320, H = 210, cx = W / 2, cy = H / 2, R = 70;
	const svg = document.createElementNS(ns, "svg");
	svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
	svg.setAttribute("class", "dm-focus-web");
	svg.setAttribute("aria-hidden", "true"); // the list below carries the same information for screen readers
	const el = (tag: string, attrs: Record<string, string | number>, parent: Element = svg) => {
		const e = document.createElementNS(ns, tag);
		for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
		parent.appendChild(e);
		return e;
	};
	const pts = ring(nodes.length, cx, cy, R);
	nodes.forEach((n, i) => el("line", { x1: cx, y1: cy, x2: pts[i].x, y2: pts[i].y, class: "edge" + (n.secret ? " is-secret" : "") + (n.weak ? " is-weak" : "") }));
	nodes.forEach((n, i) => {
		const { x, y } = pts[i];
		const dx = (x - cx) / R, dy = (y - cy) / R;
		const g = el("g", { class: "node" });
		el("title", {}, g).textContent = n.label ? `${n.name}: ${n.label}` : n.name;
		el("circle", { cx: x, cy: y, r: 6 }, g);
		const lx = x + dx * 12, ly = y + dy * 14 + 4;
		const anchor = dx > 0.3 ? "start" : dx < -0.3 ? "end" : "middle";
		const t = el("text", { x: lx, y: ly, "text-anchor": anchor }, g);
		const label = n.name.split(/\s+/)[0];
		t.textContent = label.length > 12 ? label.slice(0, 11) + "…" : label;
		g.addEventListener("click", (ev: Event) => view.plugin.showLink(n.name, file.path, (ev as MouseEvent).ctrlKey || (ev as MouseEvent).metaKey));
	});
	el("circle", { cx, cy, r: 10, class: "center" });
	return svg;
}

/** The note's other sections, folded; rendered only when opened. Secret lines are dropped when secrets are hidden. */
function moreSections(view: FocusView, card: HTMLElement, file: TFile, note: ParsedNote, comp: Component) {
	const safe = view.plugin.settings.tableSafe;
	const skip = /^(relationships?|summary|overview|statblock|table log)$/i;
	const sections = note.sections.filter(s => s.level === 2 && !skip.test(s.heading) && s.body.trim() && !(safe && s.secret));
	if (!sections.length) return;
	const box = card.createDiv({ cls: "dm-focus-section dm-focus-more-sections" });
	box.createDiv({ cls: "dm-focus-label", text: "In the note" });
	for (const s of sections.slice(0, 8)) {
		const key = `${file.path}::${s.heading}`;
		const d = box.createEl("details", { cls: "dm-focus-details" + (s.secret ? " is-secret" : "") });
		const sum = d.createEl("summary", { text: s.heading });
		if (s.secret) sum.createSpan({ cls: "dm-focus-badge", text: "DM" });
		const body = d.createDiv({ cls: "dm-focus-details-body markdown-rendered" });
		let drawn = false;
		const draw = async () => {
			if (drawn) return; drawn = true;
			const md = safe ? s.body.split(/\r?\n/).filter(l => !DM_ONLY.test(l)).join("\n") : s.body;
			await MarkdownRenderer.render(view.app, md, body, file.path, comp);
			body.querySelectorAll("a.internal-link").forEach(a => a.addEventListener("click", ev => {
				ev.preventDefault();
				const href = a.getAttribute("data-href") ?? a.textContent ?? "";
				view.plugin.showLink(href.split("#")[0], file.path, (ev as MouseEvent).ctrlKey || (ev as MouseEvent).metaKey);
			}));
		};
		d.addEventListener("toggle", () => { if (d.open) { view.openSections.add(key); draw(); } else view.openSections.delete(key); });
		if (view.openSections.has(key)) { d.open = true; draw(); }
	}
}
