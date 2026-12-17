// Tests for the pure helpers in src/lib.ts. The fixtures are invented sample notes
// shaped like a real game master's vault: frontmatter, "**Key:** value" lines,
// Relationships bullets, #dm-only secrets, [Session N] notes and statblock blocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import * as L from "./.lib.mjs";

const fx = n => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

test("ties: plain, secret, aliased, junk", () => {
  assert.deepEqual(L.parseTie("[[Mara]] | partner"), { target: "Mara", label: "partner", secret: false });
  assert.deepEqual(L.parseTie("[[Tobin Vale]] | owes him money | secret"), { target: "Tobin Vale", label: "owes him money", secret: true });
  assert.deepEqual(L.parseTie("[[Oren|the barkeep]] | old friend"), { target: "Oren", label: "old friend", secret: false });
  assert.equal(L.parseTie("Mara"), null);
  assert.equal(L.parseTies(["[[A]]", 3, "x"]).length, 1);
});

test("links are stripped for display", () => {
  assert.equal(L.stripLinks("[[Old Harbor]] at dusk"), "Old Harbor at dusk");
  assert.equal(L.stripLinks("[[Old Harbor|the docks]]"), "the docks");
  assert.equal(L.linkTarget("[[Harbor Guard]]"), "Harbor Guard");
});

test("statblocks: found in each note and summarised", () => {
  const cases = { "Captain Reyes.md": 1, "Harbor Guard.md": 1, "Session 3.md": 2, "Old Harbor.md": 0 };
  for (const [f, n] of Object.entries(cases)) {
    const blocks = L.statblockBlocks(fx(f));
    assert.equal(blocks.length, n, f);
    for (const b of blocks) assert.ok(L.summarizeStatblock(parse(b))?.name, `${f}: summary has a name`);
  }
});

test("statblock summary: attacks parsed from the description text", () => {
  const s = L.summarizeStatblock(parse(L.statblockBlocks(fx("Captain Reyes.md"))[0]));
  assert.equal(s.ac, "16"); assert.equal(s.hp, "45"); assert.equal(s.initMod, 1); assert.equal(s.speed, "30 ft.");
  const sword = s.attacks.find(a => a.name === "Longsword");
  assert.equal(sword.bonus, 5); assert.equal(sword.damage, "1d8+3 slashing");
  assert.equal(s.attacks.find(a => a.name === "Multiattack").bonus, undefined);
});

test("statblock summary: structured attacks, and AC with a note still gives a number", () => {
  const c = parse(L.statblockBlocks(fx("Harbor Guard.md"))[0]);
  const s = L.summarizeStatblock(c);
  assert.equal(s.ac, "14 (leather, shield)");
  assert.equal(s.attacks[0].bonus, 3);
  assert.equal(s.attacks[0].damage, "1d6+1 piercing");
  assert.deepEqual([L.toInitiativeCreature(c).ac, L.toInitiativeCreature(c).hp], [14, 11]);
});

test("session numbers and names", () => {
  assert.equal(L.sessionNumber("Session 17"), 17);
  assert.equal(L.sessionNumber("Prologue"), null);
  assert.equal(L.shortName("Bartholomew Reed"), "Bartholo");
  assert.equal(L.firstName("Isabella Marsh"), "Isabella");
});

test("table log: append under heading, create heading, parse back", () => {
  let md = "---\ntype: session\n---\n# Session 4\n\nprep\n";
  md = L.appendLog(md, "Table log", "- 19:42 #ruling Grapple holds for one round");
  assert.match(md, /## Table log\n\n- 19:42 #ruling/);
  md = L.appendLog(md, "Table log", "- 19:50 #star Ben's speech to the crowd");
  md += "\n## After\n\nnotes\n";
  md = L.appendLog(md, "Table log", "- 20:10 #wish more heists");
  const log = L.parseLog(md, "Table log");
  assert.deepEqual(log.map(l => l.tag), ["ruling", "star", "wish"]);
  assert.equal(log[1].text, "Ben's speech to the crowd");
  assert.ok(md.indexOf("#wish") < md.indexOf("## After"), "new line stays inside the section");
});

test("table log written at the table reads back from a session note", () => {
  const log = L.parseLog(fx("Session 3.md"), "Table log");
  assert.deepEqual(log.map(l => [l.time, l.tag]), [["19:42", "ruling"], ["20:05", "name"], ["20:31", "star"]]);
});

test("pair bank: headings with full or first names, least-used ordering", () => {
  const bank = L.parsePairBank("# Table kit\n\n## Ana & Ben\n- What does Ana owe Ben?\n- Who would Ben save first?\n\n### Isabella Marsh and Ben Okafor\n- [ ] Does Ben trust her?\n\n## Notes\n- not a pair\n");
  assert.deepEqual(Object.keys(bank).sort(), ["Ana & Ben", "Ben & Isabella"]);
  assert.equal(bank["Ana & Ben"].length, 2);
  const order = L.pairsByUse(["Ana", "Ben", "Isabella"], { "Ana & Ben": 2 });
  assert.equal(order[order.length - 1], "Ana & Ben");
  assert.equal(order.length, 3);
});

test("note body: lead fields, secrets, relationships, latest", () => {
  const n = L.parseNote(fx("Captain Reyes.md"));
  assert.match(n.fields.race.text, /^Human/);
  assert.equal(n.fields.status.secret, true, "status line carries #dm-only");
  assert.doesNotMatch(n.fields.status.text, /dm-only/);
  assert.equal(n.fields.location.secret, false);
  assert.match(n.fields.location.text, /Old Harbor/);
  assert.ok(n.sections.find(s => s.heading === "Hidden Nature")?.secret);
  assert.deepEqual(n.relationships.map(r => [r.target, r.label, r.secret]), [
    ["Mara", "second in command", false],
    ["Tobin Vale", "old drinking friends", false],
    ["Oren", "old drinking friends", false],
    ["Lena Reyes", "daughter", false],
    ["Harbor Guild", "takes their coin", true],
  ]);
  assert.equal(n.latest[0].session, 3);
  assert.equal(n.latest[0].secret, false);
  assert.ok(n.latest.filter(l => l.session === 2).every(l => l.secret), "session 2 lines are DM-only");
  assert.ok(!n.sections.some(s => s.body.includes("```")), "statblock fences are not read as prose");
});

test("summary: own property, else Summary section, else start of Description", () => {
  const reyes = L.parseNote(fx("Captain Reyes.md"));
  const fromDesc = L.noteSummary({}, reyes);
  assert.equal(fromDesc.source, "description");
  assert.match(fromDesc.text, /^Weathered/);
  assert.equal(L.noteSummary({ summary: "Captain of the harbor watch." }, reyes).source, "summary");
  assert.equal(L.noteSummary({ summary: "Paid by smugglers. #dm-only" }, reyes).secret, true);

  const s = L.noteSummary({}, L.parseNote(fx("Session 3.md")));
  assert.equal(s.source, "section");
  assert.ok(L.sentenceCount(s.text) <= 3 && s.text.length <= 320, s.text);

  assert.equal(L.noteSummary({}, L.parseNote(fx("Old Harbor.md"))).source, "none");
});

test("field values written on the lines below the key", () => {
  const n = L.parseNote(fx("Ana.md"));
  assert.equal(n.fields.class.text, "Rogue");
  assert.match(n.fields.description.text, /^Short and quick/);
  assert.equal(n.latest[0].session, 3);
});

test("locations: only the note's own lead fields, not the people listed under it", () => {
  const n = L.parseNote(fx("Old Harbor.md"));
  assert.match(n.fields.population.text, /2,000/);
  assert.equal(n.fields.role, undefined);
  assert.equal(n.fields.secret, undefined);
});

test("relationship lines: dashes, colons, several links, parentheses", () => {
  assert.deepEqual(L.parseRelationshipLine("- [[Lena Reyes]] – eldest daughter  "), [{ target: "Lena Reyes", label: "eldest daughter", secret: false }]);
  assert.deepEqual(L.parseRelationshipLine("- [[Ana]], [[Ben]] – unfriendly").map(t => t.target), ["Ana", "Ben"]);
  assert.equal(L.parseRelationshipLine("- [[Oren]]: trusts him").at(0).label, "trusts him");
  assert.equal(L.parseRelationshipLine("[[Lena Reyes]] (daughter)", false, "family").at(0).label, "daughter");
  assert.equal(L.parseRelationshipLine("- [[Harbor Guild]]").at(0).label, "");
  assert.equal(L.parseRelationshipLine("- [[X]] – plotting #dm-only").at(0).secret, true);
  assert.deepEqual(L.parseRelationshipLine("A cousin [unnamed], lives inland"), []);
});

test("undo, capture prefixes, sentence helpers", () => {
  assert.equal(L.removeLastLine("a\n- x\nb\n- x", "- x"), "a\n- x\nb");
  assert.deepEqual(L.captureTagPrefix("#star Ben's speech", ["star", "wish"]), { tag: "star", text: "Ben's speech" });
  assert.deepEqual(L.captureTagPrefix("wish: more heists", ["star", "wish"]), { tag: "wish", text: "more heists" });
  assert.equal(L.captureTagPrefix("star of the show", ["star"]), null);
  assert.equal(L.firstSentences("One. Two. Three. Four.", 3), "One. Two. Three.");
  assert.equal(L.sentenceCount("One. Two!"), 2);
});

test("appending to a note's Notes lands after the last bullet, never after the statblock", () => {
  const out = L.appendLog(fx("Captain Reyes.md"), "Notes", "- [Session 4] new line");
  const lines = out.split("\n");
  const i = lines.indexOf("- [Session 4] new line");
  assert.ok(lines[i - 1].startsWith("- [Session 3] Seen arguing"), lines[i - 1]);
  assert.ok(i < lines.findIndex(l => l.startsWith("```statblock")));
  assert.equal(L.parseNote(out).latest[0].text, "new line");
});

test("appending to a section holding only a code block puts the line before the block", () => {
  const out = L.appendLog("# X\n\n## Notes\n\n```statblock\nname: A\n```\n", "Notes", "- hi");
  assert.match(out, /## Notes\n\n- hi\n\n```statblock/);
});

test("transcripts: speakers, NPC lines, talk time, clip windows", () => {
  const lines = L.parseTranscript(fx("Session 3 Transcript.md"));
  assert.equal(lines.length, 11);
  const reyes = lines.filter(l => l.npc === "Reyes");
  assert.equal(reyes.length, 1);
  assert.equal(reyes[0].stamp, "00:02:02");
  assert.equal(reyes[0].t, 122);
  assert.deepEqual(L.clipWindow(reyes[0]), [122, 142]); // next speaker is 38 s later: capped at 20 s
  assert.equal(lines.find(l => l.npc === "The Gray Sailor").text, "Stay off Pier 5 tonight, friend.");
  assert.equal(lines.find(l => l.person === "Ana").text, "I hand the clerk the manifest.");
  assert.equal(lines.find(l => l.role === "out of character").kind, "ooc");
  assert.equal(lines.find(l => l.person === "Unknown voice").kind, "unknown");
  assert.equal(lines.find(l => l.kind === "pc" && l.person === "Ben").text, "We should check the warehouse roof");
  const talk = L.talkStats(lines);
  assert.deepEqual(talk.Ana, { lines: 2, words: 9 });
  assert.equal(talk.Ben.lines, 2);
  assert.equal(L.stampToSeconds("01:12:40"), 4360);
  assert.equal(L.sessionFromName("Session 3 Transcript"), 3);
  assert.equal(L.sessionFromName("S07 audio"), 7);
  assert.equal(L.sessionFromName("Reyes voice"), null);
});
