import { App, PluginSettingTab, Setting } from "obsidian";
import type DmFocus from "./main";

export interface Settings {
	tableSafe: boolean;
	/** 0 = use the highest "Session N" note in the sessions folder. */
	currentSession: number;
	sessionFolder: string;
	charactersFolder: string;
	playersFolder: string;
	pcType: string;
	logHeading: string;
	pairBankPath: string;
	statblockFolders: string[];
	activeWindow: number;
	linkFallback: boolean;
	pinned: string[];
	pairUses: Record<string, number>;
	/** Panel follows the note you open; off = the panel stays on its card. */
	follow: boolean;
	textSize: "small" | "normal" | "large";
	onboarded: boolean;
	/** Capture modal: also add the line to the open card's note. */
	captureToNote: boolean;
	/** Folders whose notes should have a summary. */
	summaryFolders: string[];
	/** Blur #dm-only lines in your notes while table-safe is on (for screen sharing). */
	blurNotes: boolean;
	/** Where session transcripts go (one note per session, named with "Session N"). */
	transcriptFolder: string;
	/** Where whole-session recordings go (named with "Session N"). */
	audioFolder: string;
	/** Where short voice clips go, named after the character ("Reyes.m4a", "Reyes - angry.mp3"). */
	voicesFolder: string;
}

export const DEFAULTS: Settings = {
	tableSafe: false,
	currentSession: 0,
	sessionFolder: "Sessions",
	charactersFolder: "Characters",
	playersFolder: "Players",
	pcType: "pc",
	logHeading: "Table log",
	pairBankPath: "Table Kit.md",
	statblockFolders: ["Bestiary", "Characters", "Sessions"],
	activeWindow: 3,
	linkFallback: true,
	pinned: [],
	pairUses: {},
	follow: true,
	textSize: "normal",
	onboarded: false,
	captureToNote: false,
	summaryFolders: ["Characters", "Places", "Players"],
	blurNotes: true,
	transcriptFolder: "Transcripts",
	audioFolder: "Audio/Sessions",
	voicesFolder: "Audio/Voices",
};

export class FocusSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: DmFocus) { super(app, plugin); }

	display() {
		const { containerEl: el } = this;
		const s = this.plugin.settings;
		const save = async () => { await this.plugin.saveSettings(); this.plugin.refresh(); };
		el.empty();

		new Setting(el).setName("How it works")
			.setDesc("Every button, gesture and field the panel reads.")
			.addButton(b => b.setButtonText("Open the guide").onClick(() => this.plugin.openHelp()))
			.addButton(b => b.setButtonText("Show getting started again").onClick(async () => { s.onboarded = false; await save(); }));
		new Setting(el).setName("Text size")
			.setDesc("Larger is easier to read at arm's length across a table.")
			.addDropdown(d => d.addOptions({ small: "Small", normal: "Normal", large: "Large" }).setValue(s.textSize)
				.onChange(async v => { s.textSize = v as Settings["textSize"]; await save(); }));
		new Setting(el).setName("Blur DM-only lines in notes while secrets are hidden")
			.setDesc("For screen sharing: lines tagged #dm-only blur in reading view. Live preview may not blur every line.")
			.addToggle(t => t.setValue(s.blurNotes).onChange(async v => { s.blurNotes = v; await save(); this.plugin.applyBodyClasses(); }));
		new Setting(el).setName("Transcripts folder")
			.setDesc("Drop speaker-labelled transcripts here, one per session, with \"Session N\" in the name. Cards pick up NPC lines and talk time on their own.")
			.addText(t => t.setValue(s.transcriptFolder).onChange(async v => { s.transcriptFolder = v.trim(); await save(); this.plugin.indexTranscripts(); }));
		new Setting(el).setName("Session audio folder")
			.setDesc("Whole-session recordings, with \"Session N\" in the name. Lets you hear an NPC line where it was said.")
			.addText(t => t.setValue(s.audioFolder).onChange(async v => { s.audioFolder = v.trim(); await save(); }));
		new Setting(el).setName("Voice clips folder")
			.setDesc("Short clips named after the character (\"Reyes.m4a\", \"Reyes - angry.mp3\"). They appear on that character's card.")
			.addText(t => t.setValue(s.voicesFolder).onChange(async v => { s.voicesFolder = v.trim(); await save(); }));
		new Setting(el).setName("Folders whose notes need a summary")
			.setDesc("One per line. Used by \"Notes missing a summary\".")
			.addTextArea(t => t.setValue(s.summaryFolders.join("\n")).onChange(async v => {
				s.summaryFolders = v.split("\n").map(x => x.trim()).filter(Boolean); await save();
			}));

		new Setting(el).setName("Current session")
			.setDesc("Spotlight and captures go to this session note. 0 uses the highest-numbered one. You can also click the session name in the panel.")
			.addText(t => t.setValue(String(s.currentSession)).onChange(async v => { s.currentSession = Math.max(0, Number(v) || 0); await save(); }));
		new Setting(el).setName("Session notes folder")
			.addText(t => t.setValue(s.sessionFolder).onChange(async v => { s.sessionFolder = v.trim(); await save(); }));
		new Setting(el).setName("Characters folder")
			.setDesc("Used for the active cast when notes have no last_seen yet.")
			.addText(t => t.setValue(s.charactersFolder).onChange(async v => { s.charactersFolder = v.trim(); await save(); }));
		new Setting(el).setName("Player characters folder")
			.setDesc("Notes here, or with the type below, get spotlight buttons.")
			.addText(t => t.setValue(s.playersFolder).onChange(async v => { s.playersFolder = v.trim(); await save(); }));
		new Setting(el).setName("Player character type")
			.addText(t => t.setValue(s.pcType).onChange(async v => { s.pcType = v.trim(); await save(); }));
		new Setting(el).setName("Table log heading")
			.setDesc("Captures go under this heading in the session note.")
			.addText(t => t.setValue(s.logHeading).onChange(async v => { s.logHeading = v.trim() || "Table log"; await save(); }));
		new Setting(el).setName("Character pair questions note")
			.setDesc("Headings like \"## Ana & Ben\" followed by bullet questions.")
			.addText(t => t.setValue(s.pairBankPath).onChange(async v => { s.pairBankPath = v.trim(); await save(); }));
		new Setting(el).setName("Folders to search for statblocks")
			.setDesc("One per line. Your Fantasy Statblocks bestiary is always included.")
			.addTextArea(t => t.setValue(s.statblockFolders.join("\n")).onChange(async v => {
				s.statblockFolders = v.split("\n").map(x => x.trim()).filter(Boolean);
				await save();
				this.plugin.statblocks.reindex();
			}));
		new Setting(el).setName("Active cast window")
			.setDesc("Characters seen in this many recent sessions count as active.")
			.addText(t => t.setValue(String(s.activeWindow)).onChange(async v => { s.activeWindow = Math.max(1, Number(v) || 3); await save(); }));
		new Setting(el).setName("Show linked characters when a note has no ties")
			.setDesc("Draws faint lines to characters the note links to, until you add a ties field.")
			.addToggle(t => t.setValue(s.linkFallback).onChange(async v => { s.linkFallback = v; await save(); }));
	}
}
