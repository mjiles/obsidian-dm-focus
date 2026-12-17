# Changelog

## 0.3.0
- Reads speaker-labelled session transcripts. A character's card lists the lines spoken as them, each playable from the session recording at its timestamp.
- Shows how many lines each player spoke in character, from the transcript.
- Voice clips named after a character appear on that character's card.
- Prompts when a transcript is newer than the notes it should have updated.
- Shows creature speed in statblock summaries, and matches a character to transcript lines by surname when the note name starts with a title.

## 0.2.0
- Cards are built from the note body (`**Key:**` lines, Relationships bullets, `#dm-only` lines, `[Session N]` bullets), so no new properties are required.
- One-to-three sentence summaries, with an inline editor and a queue of notes that need one.
- Undo for every table action; spotlight can be decreased or reset.
- In-panel navigation: back, forward, recent cards, and a pin that stops the panel following the editor.
- Session picker, capture that can also file a line on a character's note, statblock lists for session notes.
- First-run checklist, in-app guide, text size setting, accessibility pass, and blurring of `#dm-only` lines in notes while secrets are hidden.
- Fixes: links to missing notes no longer create empty notes, voice playback survives a re-render, scroll position is kept, and drawings are skipped.

## 0.1.0
- First version: character cards, a relationship web, statblock summaries with pinning and Initiative Tracker hand-off, spotlight tracking, tagged capture, pairing prompts and an end-of-night recap.
