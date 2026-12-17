// Pure helpers: no Obsidian imports, so they can be unit-tested in node.

export interface Tie { target: string; label: string; secret: boolean }

/** One `ties` entry: "[[Mara]] | partner" or "[[Tobin Vale]] | owes him money | secret". */
export function parseTie(raw: unknown): Tie | null {
	if (typeof raw !== "string") return null;
	// Take the wikilink first so an alias ("[[Oren|the barkeep]]") doesn't split the entry.
	const m = raw.trim().match(/^\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]\s*(.*)$/);
	if (!m) return null;
	const rest = m[2].split("|").map(s => s.trim()).filter(Boolean);
	return { target: m[1].trim(), label: rest[0] ?? "", secret: rest.slice(1).some(p => p.toLowerCase() === "secret") };
}

export function parseTies(raw: unknown): Tie[] {
	return (Array.isArray(raw) ? raw : raw ? [raw] : []).map(parseTie).filter((t): t is Tie => !!t);
}

/** "[[Old Harbor]]" or "[[Old Harbor|the docks]]" -> "Old Harbor"; anything else unchanged. */
export function stripLinks(v: unknown): string {
	if (v === null || v === undefined) return "";
	if (Array.isArray(v)) return v.map(stripLinks).join(", ");
	return String(v).replace(/\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]/g, (_m, a, b) => (b || a).trim());
}

/** The link target inside a single wikilink, or the plain string. */
export function linkTarget(v: unknown): string | null {
	if (typeof v !== "string" || !v.trim()) return null;
	const m = v.trim().match(/^\[\[([^\]|#]+)/);
	return (m ? m[1] : v).trim();
}

/** Every ```statblock fenced block in a note, as raw YAML text. Tolerates trailing spaces after the fence word. */
export function statblockBlocks(markdown: string): string[] {
	const out: string[] = [];
	const re = /```statblock[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(markdown))) out.push(m[1]);
	return out;
}

export interface Attack { name: string; bonus?: number; damage?: string }
export interface StatSummary {
	name: string; ac?: string; hp?: string; speed?: string; cr?: string;
	initMod?: number; attacks: Attack[];
}

const num = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : String(v).trim());

/** Boil a Fantasy Statblocks creature down to what you need mid-fight. */
export function summarizeStatblock(c: Record<string, any> | null | undefined): StatSummary | null {
	if (!c || typeof c !== "object" || !c.name) return null;
	const dex = Array.isArray(c.stats) && c.stats.length > 1 ? Number(c.stats[1]) : undefined;
	const attacks: Attack[] = [];
	for (const a of Array.isArray(c.actions) ? c.actions : []) {
		if (!a || !a.name) continue;
		const desc = String(a.desc ?? "");
		const bonusFromDesc = desc.match(/([+-]\d+) to hit/);
		const dmgFromDesc = desc.match(/Hit:\s*\d*\s*\(([^)]+)\)\s*([a-z]+)?/i);
		const bonus = a.attack_bonus !== undefined ? Number(a.attack_bonus) : bonusFromDesc ? Number(bonusFromDesc[1]) : undefined;
		let damage: string | undefined;
		if (a.damage_dice) damage = `${a.damage_dice}${a.damage_bonus ? (Number(a.damage_bonus) >= 0 ? "+" : "") + a.damage_bonus : ""}`;
		else if (dmgFromDesc) damage = dmgFromDesc[1].replace(/\s+/g, "");
		if (damage && dmgFromDesc?.[2]) damage += ` ${dmgFromDesc[2]}`;
		attacks.push({ name: String(a.name), bonus: Number.isFinite(bonus) ? bonus : undefined, damage });
	}
	return {
		name: String(c.name), ac: num(c.ac), hp: num(c.hp), speed: num(c.speed), cr: num(c.cr),
		initMod: dex !== undefined && Number.isFinite(dex) ? Math.floor((dex - 10) / 2) : undefined,
		attacks,
	};
}

/** What Initiative Tracker's addCreatures() takes. */
export function toInitiativeCreature(c: Record<string, any>) {
	const hp = parseInt(String(c.hp ?? ""), 10);
	const ac = parseInt(String(c.ac ?? ""), 10);
	return {
		name: String(c.name),
		hp: Number.isFinite(hp) ? hp : undefined,
		ac: Number.isFinite(ac) ? ac : undefined,
		stats: Array.isArray(c.stats) ? c.stats : undefined,
	};
}

/** "Session 17" -> 17, anything else -> null. */
export function sessionNumber(basename: string): number | null {
	const m = basename.match(/^Session\s+(\d+)$/i);
	return m ? Number(m[1]) : null;
}

/** A short label for a spotlight button: first name, max 8 characters. */
export function shortName(name: string): string {
	return name.split(/\s+/)[0].slice(0, 8);
}

export type LogTag = "ruling" | "npc" | "promise" | "name" | "star" | "wish" | "pair" | "spotlight" | "note";
export const LOG_TAGS: LogTag[] = ["ruling", "npc", "promise", "name", "star", "wish", "pair", "spotlight"];

export interface LogLine { time: string; tag: LogTag; text: string }

/** Parse "- 19:42 #ruling Grapple holds for one round" lines under the table-log heading. */
export function parseLog(markdown: string, heading: string): LogLine[] {
	const lines = markdown.split(/\r?\n/);
	const start = lines.findIndex(l => l.trim().replace(/^#+\s*/, "").toLowerCase() === heading.toLowerCase() && /^#+\s/.test(l.trim()));
	if (start < 0) return [];
	const out: LogLine[] = [];
	for (let i = start + 1; i < lines.length; i++) {
		const l = lines[i];
		if (/^#{1,6}\s/.test(l)) break;
		const m = l.match(/^\s*-\s+(\d{1,2}:\d{2})\s+(.*)$/);
		if (!m) continue;
		const tm = m[2].match(/#([a-z]+)\b/i);
		const tag = (tm && (LOG_TAGS as string[]).includes(tm[1].toLowerCase()) ? tm[1].toLowerCase() : "note") as LogTag;
		out.push({ time: m[1], tag, text: m[2].replace(/#[a-z]+\b\s*/i, "").trim() });
	}
	return out;
}

/** Append a line under the heading: after the section's last bullet (never inside or after a code block), creating the heading at the end if missing. */
export function appendLog(markdown: string, heading: string, line: string): string {
	const lines = markdown.split(/\r?\n/);
	let fence = false;
	let start = -1;
	for (let i = 0; i < lines.length; i++) {
		if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
		if (!fence && /^#+\s/.test(lines[i].trim()) && lines[i].trim().replace(/^#+\s*/, "").replace(/\s*#dm-only\s*$/i, "").toLowerCase() === heading.toLowerCase()) { start = i; break; }
	}
	if (start < 0) return markdown.replace(/\s*$/, "") + `\n\n## ${heading}\n\n${line}\n`;
	const level = (lines[start].trim().match(/^#+/) ?? ["##"])[0].length;
	let end = lines.length;
	fence = false;
	let lastBullet = -1;
	let firstFence = -1;
	for (let i = start + 1; i < lines.length; i++) {
		if (/^\s*(```|~~~)/.test(lines[i])) { if (!fence && firstFence < 0) firstFence = i; fence = !fence; continue; }
		if (fence) continue;
		const h = lines[i].match(/^(#{1,6})\s/);
		if (h && h[1].length <= level) { end = i; break; }
		if (/^\s*[-*+]\s/.test(lines[i])) lastBullet = i;
	}
	let insertAt: number;
	if (lastBullet >= 0) {
		insertAt = lastBullet + 1;
		while (insertAt < end && /^\s+\S/.test(lines[insertAt]) && !/^\s*(```|~~~)/.test(lines[insertAt])) insertAt++; // keep a bullet's indented continuation together
	} else {
		insertAt = firstFence >= 0 ? firstFence : end;
		if (firstFence < 0) while (insertAt > start + 1 && lines[insertAt - 1].trim() === "") insertAt--;
	}
	lines.splice(insertAt, 0, line);
	if (firstFence >= 0 && insertAt === firstFence) lines.splice(insertAt + 1, 0, "");
	return lines.join("\n");
}

export interface PairBank { [pair: string]: string[] }

/** Canonical key for two names, order-independent. */
export function pairKey(a: string, b: string): string {
	return [a.trim(), b.trim()].sort((x, y) => x.localeCompare(y)).join(" & ");
}

/** Read "## Ana & Ben" (any heading level) followed by "- question" bullets. */
export function parsePairBank(markdown: string): PairBank {
	const bank: PairBank = {};
	let current: string | null = null;
	for (const l of markdown.split(/\r?\n/)) {
		const h = l.match(/^#{2,6}\s+(.+?)\s*(?:&|and|\+|\/)\s*(.+?)\s*$/i);
		if (h) { current = pairKey(firstName(h[1]), firstName(h[2])); bank[current] = bank[current] ?? []; continue; }
		if (/^#{1,6}\s/.test(l)) { current = null; continue; }
		const q = l.match(/^\s*[-*]\s+(?:\[[ x]\]\s+)?(.+)$/);
		if (current && q) bank[current].push(q[1].trim());
	}
	return bank;
}

/** Every pair from a list of names, least-used first (ties keep input order). */
export function pairsByUse(names: string[], used: Record<string, number>): string[] {
	const pairs: string[] = [];
	for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) pairs.push(pairKey(names[i], names[j]));
	return pairs.map((p, i) => ({ p, i, n: used[p] ?? 0 })).sort((a, b) => a.n - b.n || a.i - b.i).map(x => x.p);
}

/** Lay `n` nodes on a ring around a centre; returns x,y per node. */
export function ring(n: number, cx: number, cy: number, r: number): { x: number; y: number }[] {
	return Array.from({ length: n }, (_, i) => {
		const a = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
		return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
	});
}

// ---------------------------------------------------------------------------
// Reading the body of a note: the facts already written in it.

const DM_ONLY = /#dm-only\b/i;
const SECRET_KEYS = /^(secret|secrets|true nature|hidden nature|dm notes?|dm only)$/i;

/** Remove markup for display: links, bold/italics, the #dm-only tag, stray spaces. */
export function cleanText(s: string): string {
	return stripLinks(s)
		.replace(DM_ONLY, "")
		.replace(/\*\*|__/g, "")
		.replace(/(^|\s)\*(\S[^*]*\S|\S)\*(?=\s|$|[.,;:])/g, "$1$2")
		.replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, "$1")
		.replace(/[ \t]+/g, " ")
		.replace(/\s+([.,;:])/g, "$1")
		.trim();
}

export interface NoteField { key: string; text: string; raw: string; secret: boolean }
export interface NoteSection { heading: string; level: number; body: string; secret: boolean }
export interface Latest { session: number; text: string; secret: boolean }
export interface ParsedNote {
	/** Lower-cased key -> field, from the lines before the first ## heading. */
	fields: Record<string, NoteField>;
	fieldOrder: string[];
	sections: NoteSection[];
	relationships: Tie[];
	latest: Latest[];
}

/** Front matter and fenced code blocks (statblocks) blanked out, so they don't read as prose. */
function bodyLines(markdown: string): string[] {
	let md = markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "");
	md = md.replace(/^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*$/gm, "");
	return md.split(/\r?\n/);
}

const FIELD = /^\s*\*\*([^*\n]{1,40}?)\s*:\s*\*\*\s*(.*)$|^\s*\*\*([^*\n]{1,40}?)\*\*\s*:\s*(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

export function parseNote(markdown: string): ParsedNote {
	const lines = bodyLines(markdown);
	const out: ParsedNote = { fields: {}, fieldOrder: [], sections: [], relationships: [], latest: [] };

	// Sections: every heading of level 2+, body until the next heading at the same or a higher level.
	const heads: { i: number; level: number; text: string }[] = [];
	lines.forEach((l, i) => { const m = l.match(HEADING); if (m) heads.push({ i, level: m[1].length, text: m[2] }); });
	const stack: { level: number; secret: boolean }[] = [];
	heads.forEach((h, n) => {
		while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
		const secret = DM_ONLY.test(h.text) || stack.some(x => x.secret);
		stack.push({ level: h.level, secret });
		if (h.level < 2) return;
		let end = lines.length;
		for (let k = n + 1; k < heads.length; k++) if (heads[k].level <= h.level) { end = heads[k].i; break; }
		out.sections.push({ heading: cleanText(h.text), level: h.level, body: lines.slice(h.i + 1, end).join("\n").trim(), secret });
	});

	// Fields: "**Key:** value" in the lead (before the first ## heading). An empty value takes the lines below it.
	const firstSub = heads.find(h => h.level >= 2)?.i ?? lines.length;
	for (let i = 0; i < firstSub; i++) {
		const m = lines[i].match(FIELD);
		if (!m) continue;
		const key = (m[1] ?? m[3]).trim();
		let raw = (m[2] ?? m[4] ?? "").trim();
		if (!raw) {
			const more: string[] = [];
			for (let j = i + 1; j < firstSub; j++) {
				if (!lines[j].trim() || FIELD.test(lines[j]) || HEADING.test(lines[j])) break;
				more.push(lines[j].trim());
			}
			raw = more.join("\n");
		}
		const k = key.toLowerCase();
		if (!raw || out.fields[k]) continue;
		out.fields[k] = { key, raw, text: cleanText(raw.replace(/\n/g, " ")), secret: DM_ONLY.test(raw) || SECRET_KEYS.test(key) };
		out.fieldOrder.push(k);
	}

	// Relationships: bullets in a "Relationships" section or field, plus a "Family" field.
	const relSection = out.sections.find(s => /^relationships?$/i.test(s.heading));
	const relText = [relSection?.body ?? "", out.fields["relationships"]?.raw ?? ""].join("\n");
	const relSecret = !!relSection?.secret;
	for (const l of relText.split(/\r?\n/)) out.relationships.push(...parseRelationshipLine(l, relSecret));
	const fam = out.fields["family"];
	if (fam) for (const part of fam.raw.split(/[;\n]/)) out.relationships.push(...parseRelationshipLine(part, fam.secret, "family"));

	// Latest: "[Session 17] ...", "**Session 16:** ...", "- Session 16: ..." lines anywhere in the body.
	lines.forEach((l, i) => {
		const m = l.match(/^\s*[-*]?\s*(?:\[Session\s+(\d+)\]|\*\*Session\s+(\d+)[^*]*\*\*:?|Session\s+(\d+)\s*:)\s*(.+)$/i);
		if (!m) return;
		const inSecret = out.sections.some(s => s.secret && s.body.includes(l.trim()));
		out.latest.push({ session: Number(m[1] ?? m[2] ?? m[3]), text: cleanText(m[4]), secret: DM_ONLY.test(l) || inSecret, _i: i } as Latest & { _i: number });
	});
	out.latest = (out.latest as (Latest & { _i: number })[])
		.sort((a, b) => b.session - a.session || b._i - a._i)
		.map(({ session, text, secret }) => ({ session, text, secret }));
	return out;
}

/** "- [[Lena Reyes]] – eldest daughter", "- [[Ana]], [[Ben]] – unfriendly", "[[Oren]]: trusts him". */
export function parseRelationshipLine(line: string, secret = false, fallbackLabel = ""): Tie[] {
	const l = line.replace(/^\s*[-*+]\s+/, "").trim();
	const m = l.match(/^((?:\[\[[^\]]+\]\](?:\s*(?:,|&|and)\s*)?)+)\s*(?:\(([^)]*)\))?\s*(?:[–—:-]+\s*)?(.*)$/);
	if (!m) return [];
	const isSecret = secret || DM_ONLY.test(l);
	const label = cleanText(m[2] || m[3] || fallbackLabel);
	const targets = [...m[1].matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map(x => x[1].trim());
	return targets.map(target => ({ target, label, secret: isSecret }));
}

/** First `max` sentences of a paragraph, capped at `chars`. */
export function firstSentences(text: string, max = 3, chars = 320): string {
	const t = cleanText(text.replace(/\n+/g, " "));
	if (!t) return "";
	const parts = t.split(/(?<=[.!?])\s+(?=["“(\[]?[A-Z0-9])/);
	let out = "";
	for (const p of parts.slice(0, max)) {
		if (out && (out + " " + p).length > chars) break;
		out = out ? out + " " + p : p;
	}
	return out.length > chars ? out.slice(0, chars - 1).replace(/\s+\S*$/, "") + "…" : out;
}

/** The first prose paragraph of a block (skipping headings, callout headers and bullets if prose exists). */
export function firstParagraph(body: string): string {
	const paras = body.split(/\r?\n\s*\r?\n/).map(p => p.trim()).filter(Boolean);
	const prose = paras.find(p => !/^(#|>|\||[-*+]\s|\d+\.\s)/.test(p));
	return prose ?? paras[0] ?? "";
}

export type SummarySource = "summary" | "section" | "description" | "none";
export interface NoteSummary { text: string; source: SummarySource; secret: boolean }

/** A note's 1–3 sentence summary: the `summary` field, else a Summary/Overview section, else the start of the description. */
export function noteSummary(fm: Record<string, any> | undefined, note: ParsedNote): NoteSummary {
	const own = fm?.summary;
	if (typeof own === "string" && own.trim()) return { text: cleanText(own), source: "summary", secret: DM_ONLY.test(own) };
	const sec = note.sections.find(s => /^(summary|overview|tl;?dr|at a glance)$/i.test(s.heading) && !s.secret);
	if (sec) { const t = firstSentences(firstParagraph(sec.body)); if (t) return { text: t, source: "section", secret: false }; }
	const descField = note.fields["description"];
	if (descField && !descField.secret) return { text: firstSentences(descField.raw), source: "description", secret: false };
	const desc = note.sections.find(s => /^description$/i.test(s.heading) && !s.secret);
	if (desc) { const t = firstSentences(firstParagraph(desc.body)); if (t) return { text: t, source: "description", secret: false }; }
	return { text: "", source: "none", secret: false };
}

/** Count sentences the way the summary editor shows them. */
export function sentenceCount(text: string): number {
	const t = text.trim();
	return t ? t.split(/(?<=[.!?])\s+(?=\S)/).length : 0;
}

/** Remove the last occurrence of an exact line (used by undo). Returns the text unchanged if absent. */
export function removeLastLine(markdown: string, line: string): string {
	const lines = markdown.split(/\r?\n/);
	for (let i = lines.length - 1; i >= 0; i--) if (lines[i] === line) { lines.splice(i, 1); return lines.join("\n"); }
	return markdown;
}

/** First word of a name, for spotlight chips and pair keys ("Isabella Marsh" -> "Isabella"). */
export function firstName(name: string): string {
	return name.trim().split(/\s+/)[0];
}

/** "#star moment" or "star: moment" at the start of a capture picks the tag. */
export function captureTagPrefix(text: string, tags: string[]): { tag: string; text: string } | null {
	const m = text.match(/^\s*#?([a-z]+)(?::|\s)\s*(.*)$/i);
	if (!m) return null;
	const t = m[1].toLowerCase();
	if (!tags.includes(t)) return null;
	if (!text.trim().startsWith("#") && !/^\s*[a-z]+:/i.test(text)) return null;
	return { tag: t, text: m[2] };
}

// ---------------------------------------------------------------------------
// Speaker-labelled transcripts: "[01:12:40] **Ana — Ana:** text", "**DM — as Reyes:**", "**DM — narration:**".

export type LineKind = "npc" | "pc" | "narration" | "ooc" | "unknown";
export interface TLine { t: number; stamp: string; person: string; role: string; kind: LineKind; npc?: string; text: string; end?: number }

export function stampToSeconds(s: string): number {
	const p = s.split(":").map(Number);
	return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
}

const T_LINE = /^\s*[-*]?\s*\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*\*\*(.+?)\*\*\s*(.*)$/;

/** Parse a speaker-labelled transcript. Lines that don't match the format are ignored. */
export function parseTranscript(markdown: string): TLine[] {
	const out: TLine[] = [];
	for (const raw of markdown.split(/\r?\n/)) {
		const m = raw.match(T_LINE);
		if (!m) continue;
		let label = m[2].trim();
		let text = m[3];
		if (label.endsWith(":")) label = label.slice(0, -1).trim();
		else { const c = text.match(/^\s*:\s*/); if (c) text = text.slice(c[0].length); }
		const [person, ...rest] = label.split(/\s+[—–]\s+|\s+-\s+/);
		const role = rest.join(" — ").trim();
		const r = role.toLowerCase();
		let kind: LineKind = "unknown";
		let npc: string | undefined;
		if (/^unknown/i.test(person)) kind = "unknown";
		else if (r.startsWith("as ")) { kind = "npc"; npc = role.slice(3).trim(); }
		else if (r === "narration") kind = "narration";
		else if (r.includes("out of character")) kind = "ooc";
		else if (role && role.toLowerCase() === person.toLowerCase()) kind = "pc";
		else if (!role && person && !/^dm$/i.test(person)) kind = "pc";
		text = text.replace(/\s*_\[(?:voice inferred|unclear role)\]_\s*/gi, " ").replace(/\s*✓\s*$/, "").trim();
		out.push({ t: stampToSeconds(m[1]), stamp: m[1], person: person.trim(), role, kind, npc, text });
	}
	for (let i = 0; i < out.length; i++) out[i].end = out[i + 1]?.t ?? out[i].t + 12;
	return out;
}

/** "Session 18 Transcript", "S18 transcript", "2026-12-12 Session 18" -> 18. */
export function sessionFromName(name: string): number | null {
	const m = name.match(/\bsession\s*0*(\d+)\b/i) ?? name.match(/\bS0*(\d+)\b/);
	return m ? Number(m[1]) : null;
}

/** Lines and words spoken in character by each player character. */
export function talkStats(lines: TLine[]): Record<string, { lines: number; words: number }> {
	const out: Record<string, { lines: number; words: number }> = {};
	for (const l of lines) {
		if (l.kind !== "pc") continue;
		const s = (out[l.person] ??= { lines: 0, words: 0 });
		s.lines++;
		s.words += l.text.split(/\s+/).filter(Boolean).length;
	}
	return out;
}

/** How long to play an NPC line: until the next speaker, at least 3 s and at most 20 s. */
export function clipWindow(l: TLine): [number, number] {
	const end = Math.min(Math.max((l.end ?? l.t + 8), l.t + 3), l.t + 20);
	return [l.t, end];
}
