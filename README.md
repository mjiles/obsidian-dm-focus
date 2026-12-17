# DM Focus

**A live sidebar for running tabletop role-playing sessions, built on the notes a game master already keeps.**

DM Focus is a plugin for [Obsidian](https://obsidian.md), the Markdown notes app. While a session is running, it turns whatever note is open into a compact card: who this is, where they are, what just happened, who they're connected to, and the numbers needed if a fight breaks out. It also tracks who at the table has had a turn in the spotlight, and plays back the exact moment a line was spoken from the session recording.

<p align="center"><img src="docs/card-light.png" width="360" alt="A character card in the DM Focus sidebar: summary, status, latest events, secrets, voice lines with playback, combat numbers and a relationship web"></p>

## The problem

In a tabletop role-playing game such as Dungeons & Dragons, one person, the game master, runs the story live for a group of players. In a single evening they voice dozens of characters, keep the story consistent with months of earlier sessions, look up rules and combat numbers, and make sure every player gets a moment, all while six people are talking.

Many game masters keep their world in Obsidian, and the notes run to hundreds of pages. The detail needed at a given moment is in there somewhere, but finding it mid-conversation takes too long, so it gets improvised or forgotten. Existing tools tend to fall into two camps. Some ask the game master to re-enter everything into rigid templates. Others use AI to write the story for them. This plugin does neither: it reads the notes as they are and leaves the writing to the game master.

## What it does

**Context cards from existing notes.** No new data entry. The card is assembled from conventions most campaign notes already use: `**Status:**` and `**Location:**` lines, a `## Relationships` list, `[Session 12]` bullets recording what happened when, and a `#dm-only` tag on secrets. Each card shows:

- a one-to-three sentence summary, with an inline editor and a queue of notes that still need one;
- the facts that matter for that kind of note (a person, a place, a session);
- the latest events, so the game master knows where a character was left;
- a one-hop relationship web, including ties that *other* notes declare toward this one;
- the note's remaining sections, folded and rendered on demand.

**Safe to screen-share.** One switch hides everything tagged `#dm-only` from the panel and blurs those lines in the notes themselves, so the game master can show players a map or a character without revealing a twist.

<p align="center"><img src="docs/card-safe-dark.png" width="300" alt="The same card with secrets hidden, in dark mode"></p>

**Tools for the session itself.**

- **Spotlight tracking:** a tap per player each time they get a moment, with the least-served players highlighted.
- **Undo:** every action at the table can be taken back.
- **Quick capture:** one keystroke logs a tagged, timestamped line (a ruling, a promise, an invented name) into the session note. It can also file the line on the relevant character's note.
- **Pairing prompts:** suggests the two players whose characters have shared the fewest scenes.
- **End-of-night recap:** gathers the spotlight counts and everything captured during the session.

**Combat reference.** Statblocks written in notes or stored in the community [Fantasy Statblocks](https://github.com/javalent/fantasy-statblocks) bestiary are summarized on the card (armour class, hit points, attacks with their bonuses and damage). Up to four can be pinned for a fight, and any of them can be sent to the [Initiative Tracker](https://github.com/javalent/initiative-tracker) plugin.

**Session transcripts and audio.** Given a speaker-labelled transcript and the session recording, a character's card lists the lines the game master spoke as them. Each line has a play button that seeks the recording to that timestamp and stops when the next speaker starts. The same transcript yields a count of in-character lines per player, which is a more objective measure of who participated than memory.

<p align="center"><img src="docs/session-dark.png" width="300" alt="A session card listing its encounter statblocks with a Pin all action, and the cast who appeared that session"></p>

**Maintains itself.** The plugin listens to vault events and re-indexes only what changed. A new transcript, recording or edited note shows up on the right cards without a reload.

## Design principles

- **Read, don't require.** It works on notes as they are already written. Note properties are optional and only override what the note body already says.
- **Local and deterministic.** There are no network calls and no AI-generated content. Every word on a card comes from the user's own notes. Even the summary editor starts from the note's own text.
- **Built for the moment of use.** Everything is one click or one keystroke, nothing at the table is irreversible, and a first-run checklist plus an in-app guide explain every control.
- **Accessible.** Controls have accessible names and states, are reachable by keyboard and carry visible focus. Colour is never the only signal, and text size is adjustable.
- **Integrate rather than replace.** It builds on established community plugins through their public APIs instead of duplicating them.

## How it works

| Module | Responsibility |
| --- | --- |
| `src/lib.ts` | Pure parsing and text logic: note bodies, relationships, statblocks, session logs, transcripts. No Obsidian imports, so it is unit-tested directly in Node. |
| `src/main.ts` | Plugin lifecycle, commands, incremental indexes (relationship ties, statblocks, transcripts), panel history and the undo stack. |
| `src/view.ts`, `src/card.ts` | The sidebar: an off-screen render swapped in on completion, which keeps scroll position, open sections and audio playback across updates. |
| `src/statblocks.ts` | Statblock index and the integrations with Fantasy Statblocks and Initiative Tracker. |
| `src/table.ts` | Capture, pairing, recap, session picker, summary queue and help dialogs. |
| `src/settings.ts` | Settings, with defaults that match a typical campaign vault. |

A few decisions worth noting:

- **Secrets are tagged per line.** A `#dm-only` line is hidden as a whole, which keeps the rule predictable and easy for a non-technical user to apply correctly.
- **Undo records state, not inverse operations.** Each table action stores the prior value or the exact line it wrote. Undo restores that value, or removes the last matching line, so it stays correct even if the note was edited in between.
- **Audio playback needs no clip files.** A single `HTMLAudioElement` seeks into the full session recording and stops at the next speaker's timestamp, capped at 20 seconds.
- **Appending to a note respects its structure.** New lines go after the section's last bullet, never inside or after a fenced code block.

## Note conventions it reads

| Shown on the card | Read from |
| --- | --- |
| Summary | `summary` property, else a `## Summary` or `## Overview` section, else the start of the description |
| Kind, status, location and other facts | `type` property and `**Key:** value` lines before the first `##` heading |
| Latest events | Bullets starting `[Session N]`, `**Session N:**` or `Session N:` |
| Secrets | Lines and sections tagged `#dm-only`; fields named Secret or True Nature |
| Relationships | `## Relationships` bullets such as `- [[Name]] – label`, a `**Family:**` line, or a `ties` property |
| Statblocks | Fenced `statblock` blocks, a `statblock` property, or a bestiary entry with the same name |
| Voice | A `voice` property, audio clips named after the character, and transcript lines labelled `DM — as <Name>` |
| Transcripts | One note per session, with lines like `[01:12:40] **Ana — Ana:** text` |

Folder locations are configurable in the plugin settings.

## Development

```bash
npm install
npm run build      # type-check and bundle to main.js
npm test           # unit tests for src/lib.ts (node:test)
npm run harness    # browser harness, see dev/harness/README.md
VAULT="/path/to/vault" npm run install-vault
```

The project is written in TypeScript against the Obsidian API 1.16 and bundled with esbuild. Testing has two layers:

- **Unit tests** cover every parser against invented sample notes in `test/fixtures`.
- **A browser harness** runs the real UI code against a mocked Obsidian API. Driven with Playwright, it checks layout, undo, audio seeking and the secrets switch, and produced the screenshots above.

An optional CSS snippet, `snippets/case-file.css`, carries the plugin's visual style across the rest of the vault, in light and dark variants.

## Status

Version 0.3, in active development for use at a real table. On the roadmap:

- a scene tracker for when the group splits up;
- an in-world clock with deadlines;
- a player-facing "people you've met" view;
- a short between-sessions recap page for players.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

[MIT](LICENSE)
