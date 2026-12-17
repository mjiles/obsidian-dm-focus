// A small stand-in for the Obsidian API: enough to render the DM Focus panel in a browser.
import { parse } from "yaml";
// @ts-ignore injected by esbuild define
const ICONS: Record<string, string> = (globalThis as any).__ICONS__;

const P = HTMLElement.prototype as any;
function applyOpts(el: HTMLElement, o: any) {
	if (!o) return el;
	if (typeof o === "string") { el.className = o; return el; }
	if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
	if (o.text !== undefined) el.textContent = o.text;
	if (o.type) el.setAttribute("type", o.type);
	if (o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, String(v));
	return el;
}
P.createEl = function (tag: string, o?: any) { const e = document.createElement(tag); applyOpts(e, o); this.appendChild(e); return e; };
P.createDiv = function (o?: any) { return this.createEl("div", o); };
P.createSpan = function (o?: any) { return this.createEl("span", o); };
P.empty = function () { this.innerHTML = ""; };
P.addClass = function (...c: string[]) { this.classList.add(...c); };
P.removeClass = function (...c: string[]) { this.classList.remove(...c); };
P.toggleClass = function (c: string, on: boolean) { this.classList.toggle(c, on); };
P.hasClass = function (c: string) { return this.classList.contains(c); };
P.setAttr = function (k: string, v: string) { this.setAttribute(k, v); };
P.setText = function (t: string) { this.textContent = t; };
(globalThis as any).createDiv = (o?: any) => applyOpts(document.createElement("div"), o);

export function setIcon(el: HTMLElement, name: string) {
	el.innerHTML = ICONS[name] ?? `<svg viewBox="0 0 24 24" width="16" height="16"><rect x="4" y="4" width="16" height="16" fill="none" stroke="red"/></svg>`;
	if (!ICONS[name]) console.warn("missing icon", name);
}
export const Platform = { isMobile: false };
export function normalizePath(p: string) { return p.replace(/\/+$/, ""); }
export function parseYaml(s: string) { return parse(s); }
export function debounce(fn: (...a: any[]) => any, ms = 0) { let t: any; return (...a: any[]) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

export class TAbstractFile { path = ""; name = ""; parent: any = null; }
export class TFile extends TAbstractFile {
	basename: string; extension: string;
	constructor(path: string) {
		super();
		this.path = path; this.name = path.split("/").pop()!;
		this.extension = this.name.split(".").pop()!; this.basename = this.name.replace(/\.[^.]+$/, "");
		this.parent = { path: path.split("/").slice(0, -1).join("/") };
	}
}
export class Notice { constructor(public msg: string) { console.log("NOTICE:", msg); (globalThis as any).__notices?.push(msg); } }

export class Component {
	_children: Component[] = []; _cleanup: (() => void)[] = [];
	load() {} unload() { this._children.forEach(c => c.unload()); this._cleanup.forEach(f => f()); }
	addChild(c: Component) { this._children.push(c); c.load(); return c; }
	register(f: () => void) { this._cleanup.push(f); }
	registerEvent() {}
}
export class ItemView extends Component {
	app: any; contentEl: HTMLElement;
	constructor(public leaf: any) { super(); this.app = leaf.app; this.contentEl = leaf.containerEl; }
}
export class Plugin extends Component {
	manifest = { id: "dm-focus" };
	constructor(public app: any) { super(); }
	async loadData() { return (globalThis as any).__data ?? {}; }
	async saveData(d: any) { (globalThis as any).__data = d; }
	registerView(_t: string, f: any) { (globalThis as any).__viewFactory = f; }
	registerHoverLinkSource() {} addSettingTab() {} addRibbonIcon() {} addCommand(c: any) { (globalThis as any).__commands = [...((globalThis as any).__commands ?? []), c]; }
}
export class PluginSettingTab { containerEl = document.createElement("div"); constructor(public app: any, public plugin: any) {} }
export class Menu {
	items: any[] = [];
	addItem(cb: (i: any) => void) { const it: any = { title: "" }; const api = { setTitle: (t: string) => { it.title = t; return api; }, setIcon: () => api, setDisabled: (d: boolean) => { it.disabled = d; return api; }, onClick: (f: any) => { it.click = f; return api; } }; cb(api); this.items.push(it); return this; }
	addSeparator() { return this; }
	showAtMouseEvent() { (globalThis as any).__lastMenu = this; console.log("MENU:", this.items.map(i => i.title).join(" | ")); }
}
export class Modal {
	modalEl = document.createElement("div"); titleEl = document.createElement("h2"); contentEl = document.createElement("div");
	constructor(public app: any) { this.modalEl.className = "modal"; this.modalEl.append(this.titleEl, this.contentEl); }
	open() { document.getElementById("modals")!.append(this.modalEl); (this as any).onOpen?.(); }
	close() { this.modalEl.remove(); (this as any).onClose?.(); }
}
export class FuzzySuggestModal<T> extends Modal {
	inputEl = document.createElement("input");
	setPlaceholder(p: string) { this.inputEl.placeholder = p; }
	setInstructions() {}
	onOpen() {
		this.contentEl.append(this.inputEl);
		const ul = this.contentEl.createEl("ul");
		const draw = () => { ul.empty(); for (const it of (this as any).getItems()) ul.createEl("li", { text: (this as any).getItemText(it) }); };
		this.inputEl.addEventListener("input", draw); draw();
	}
}
export class Setting {
	settingEl: HTMLElement;
	constructor(el: HTMLElement) { this.settingEl = el.createDiv({ cls: "setting-item" }); }
	setName(n: string) { this.settingEl.createDiv({ cls: "setting-item-name", text: n }); return this; }
	setDesc(d: string) { this.settingEl.createDiv({ cls: "setting-item-description", text: d }); return this; }
	addToggle(cb: any) { const i = this.settingEl.createEl("input", { type: "checkbox" }) as HTMLInputElement; const api = { setValue: (v: boolean) => { i.checked = v; return api; }, onChange: (f: any) => { i.onchange = () => f(i.checked); return api; } }; cb(api); return this; }
	addButton(cb: any) { const b = this.settingEl.createEl("button"); const api = { setButtonText: (t: string) => { b.textContent = t; return api; }, setCta: () => api, onClick: (f: any) => { b.onclick = f; return api; } }; cb(api); return this; }
	addText() { return this; } addTextArea() { return this; } addDropdown() { return this; }
}
export const MarkdownRenderer = {
	async render(_app: any, md: string, el: HTMLElement) {
		for (const block of md.split(/\n\s*\n/)) {
			const html = block.replace(/&/g, "&amp;").replace(/</g, "&lt;")
				.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a, b) => `<a class="internal-link" data-href="${a}">${b ?? a}</a>`)
				.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
				.replace(/#dm-only/g, '<a class="tag" href="#dm-only">#dm-only</a>');
			const lines = html.split("\n");
			if (lines.every(l => /^\s*[-*]\s/.test(l))) el.insertAdjacentHTML("beforeend", "<ul>" + lines.map(l => `<li>${l.replace(/^\s*[-*]\s/, "")}</li>`).join("") + "</ul>");
			else el.insertAdjacentHTML("beforeend", `<p>${lines.join("<br>")}</p>`);
		}
	},
};
export type WorkspaceLeaf = any;
