/**
 * Scopes in the search's text, in the window: ⇥ writes `in:Name` in place of the Suggest scopes' names (each one,
 * in one undo step), the Switch setting acts only when Jet writes a scope, a shared name's scopes come one after
 * another, ⌫ ⌫ keeps an Auto scope's name as a word, ⇧⇧ widens and comes back, and the join writes and or or.
 */
import { redo, undo } from "@codemirror/commands";
import { afterEach, describe, expect, it } from "vitest";
import { edit, layOut } from "./box";
import { lastList, opened, press, scope, scopeHost } from "./scope-host";

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const chips = (): string[] =>
	[...document.querySelectorAll<HTMLElement>(".jet-in .jet-ichip")].map((c) => c.getAttribute("aria-label") ?? "");
/** Each chip as drawn in the box: its name, and its kind where it shows one. */
const drawn = (): string[] =>
	[...document.querySelectorAll<HTMLElement>(".jet-in .jet-ichip")].map((c) =>
		[...c.querySelectorAll(".jet-fv, .jet-fk")].map((x) => x.textContent).join(" "),
	);
const lineKeys = (): string =>
	[...document.querySelectorAll<HTMLElement>(".jet-rl-keys .jet-rl-hint")].map((h) => h.textContent).join(" | ");

afterEach(() => document.body.replaceChildren());

describe("⇥ on a Suggest scope's name", () => {
	it("is marked in the text, said on the line, and searched as words until ⇥", () => {
		const { host, lists, hints } = scopeHost();
		const m = opened(host);
		edit(m, "atlas tiles");
		expect($(".jet-q-name")?.textContent).toBe("atlas");
		expect(lineKeys()).toBe("⇥in Atlas");
		expect(lastList(lists)).toMatchObject({ text: "atlas tiles", where: "everywhere" });
		expect(hints.at(-1)).toEqual({ suggest: "Atlas", esc: "Clear" });
		// No banner above the rows: they stay where they are.
		expect($(".jet-ban")).toBeNull();
	});

	it("writes in:Name in its place, a chip at once, one undo step: ⌘Z gives back the name (#109)", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "atlas tiles");
		expect(press(m, "Tab")).toBe(true);
		expect(m.box.text).toBe("in:Atlas tiles");
		expect(chips()).toEqual(["in Atlas"]);
		expect(lastList(lists)).toMatchObject({ text: "tiles", where: "atlas" });
		expect($(".jet-q-name")).toBeNull();
		expect(undo(m.box.view)).toBe(true);
		m.box.view.dispatch({});
		expect(m.box.text).toBe("atlas tiles");
		expect(redo(m.box.view)).toBe(true);
		expect(m.box.text).toBe("in:Atlas tiles");
	});

	it("makes every name in the text a scope at once, joined as the text joins them", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "atlas or amber studio tiles");
		expect(lineKeys()).toBe("⇥in Atlas or Amber Studio");
		press(m, "Tab");
		expect(m.box.text).toBe('in:Atlas or in:"Amber Studio" tiles');
		expect(chips()).toEqual(["in Atlas", "in Amber Studio"]);
		edit(m, "health atlas amber studio");
		press(m, "Tab");
		expect(m.box.text).toBe('in:Health in:Atlas in:"Amber Studio" ');
		expect(lastList(lists)?.where).toBe("health|atlas|amber-studio");
	});

	it("inside brackets and on an or side too, as the text says", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "(invoice or atlas) tiles");
		press(m, "Tab");
		expect(m.box.text).toBe("(invoice or in:Atlas) tiles");
		expect(lastList(lists)?.filters).toEqual([
			{
				kind: "either",
				choices: [{ text: "invoice" }, { filter: { kind: "scope", ids: ["atlas"], name: "Atlas" } }],
			},
		]);
	});

	it("with Switch on, the scopes the search was in go in the same step; ⇧⇥ adds instead", () => {
		const { host, lists, settings } = scopeHost({ another: "switch" });
		const m = opened(host);
		edit(m, "in:Health atlas tiles");
		press(m, "Tab");
		expect(m.box.text).toBe("in:Atlas tiles");
		expect(lastList(lists)?.where).toBe("atlas");
		undo(m.box.view);
		expect(m.box.text).toBe("in:Health atlas tiles");
		m.box.view.dispatch({});
		press(m, "Tab", ["Shift"]);
		expect(m.box.text).toBe("in:Health in:Atlas tiles");
		// Add (the default): ⇥ adds, ⇧⇥ switches.
		settings.another = "add";
		edit(m, "in:Health atlas");
		press(m, "Tab");
		expect(m.box.text).toBe("in:Health in:Atlas ");
		edit(m, "in:Health atlas");
		press(m, "Tab", ["Shift"]);
		expect(m.box.text).toBe("in:Atlas ");
	});

	it("typed in: and an Auto name never take a scope out, whatever Switch says", () => {
		const { host, lists } = scopeHost({ another: "switch" });
		const m = opened(host);
		edit(m, "in:Health cobalt tiles");
		expect(m.box.text).toBe("in:Health cobalt tiles");
		expect(lastList(lists)?.where).toBe("health|cobalt");
		edit(m, "in:Health in:Atlas ");
		expect(lastList(lists)?.where).toBe("health|atlas");
	});
});

describe("the bar's In menu and the empty state's row write the scope", () => {
	it("in:Name at the end, a chip, one undo step; Switch takes the others out in the same step", async () => {
		const { host, lists, settings } = scopeHost();
		const m = opened(host);
		edit(m, "tiles");
		(m as unknown as { writeScope(v: { name: string; kind: string }): void }).writeScope({
			name: "Amber Studio",
			kind: "",
		});
		expect(m.box.text).toBe('tiles in:"Amber Studio" ');
		expect(lastList(lists)?.where).toBe("amber-studio");
		settings.another = "switch";
		(m as unknown as { writeScope(v: { name: string; kind: string }): void }).writeScope({
			name: "Atlas",
			kind: "",
		});
		expect(m.box.text).toBe("tiles in:Atlas ");
		undo(m.box.view);
		expect(m.box.text).toBe('tiles in:"Amber Studio" ');
	});
});

describe("two scopes of one name", () => {
	it("search both; ⇥ goes through each, then both again; ⇧⇥ goes back", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:Photography tiles");
		expect(lastList(lists)?.where).toBe("photo-area|photo-res");
		expect(lineKeys()).toBe("⇥Only Photography (Area)");
		press(m, "Tab");
		expect(m.box.text).toBe('in:"Photography Area" tiles');
		expect(lastList(lists)?.where).toBe("photo-area");
		expect(lineKeys()).toBe("⇥Only Photography (Resource)");
		press(m, "Tab");
		expect(m.box.text).toBe('in:"Photography Resource" tiles');
		press(m, "Tab");
		expect(m.box.text).toBe("in:Photography tiles");
		press(m, "Tab", ["Shift"]);
		expect(m.box.text).toBe('in:"Photography Resource" tiles');
		undo(m.box.view);
		expect(m.box.text).toBe("in:Photography tiles");
	});

	it("the chip of one of them shows its kind, muted, as the chip above the box did; of both, or of a name no other scope has, just the name", () => {
		const { host, settings } = scopeHost();
		const m = opened(host);
		edit(m, "in:Photography tiles");
		expect(drawn()).toEqual(["Photography"]);
		press(m, "Tab");
		expect(drawn()).toEqual(["Photography · Area"]);
		expect($(".jet-in .jet-fk")?.textContent).toBe("· Area");
		expect(chips()).toEqual(["in Photography (Area)"]);
		// The line under the box says which one too.
		expect($(".jet-rl-say")?.textContent).toBe("OnlyPhotography (Area)· ranked bytiles");
		settings.readout = "text";
		edit(m, 'in:"Photography Area" tiles ');
		expect($(".jet-rl-say")?.textContent).toBe("Only in Photography (Area) · ranked by tiles");
		settings.readout = "icons";
		edit(m, 'in:"Photography Area" tiles');
		press(m, "Tab");
		expect(drawn()).toEqual(["Photography · Resource"]);
		edit(m, 'in:"Photography Resource" in:Atlas tiles');
		expect(drawn()).toEqual(["Photography · Resource", "Atlas"]);
	});
});

describe("a scope's name being typed", () => {
	it("an Auto name alone is searched as its words while typed: no waiting row, no word of a filter", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "tiles");
		edit(m, "cobalt");
		expect(lastList(lists)).toMatchObject({ text: "cobalt", where: "everywhere" });
		expect(document.querySelector(".jet-list")?.textContent).not.toContain("filter");
		expect(document.querySelector(".jet-rl-say")?.textContent).not.toContain("filter");
		edit(m, "cobalt ");
		expect(lastList(lists)).toMatchObject({ where: "cobalt" });
	});

	it("in: being typed is searched as its words too; only a filter being typed waits", () => {
		const { host, lists } = scopeHost();
		host.idle = () => undefined;
		const m = opened(host);
		edit(m, "tiles");
		edit(m, "in:cob");
		expect(lastList(lists)?.text).toBe("in:cob");
		expect(document.querySelector(".jet-list")?.textContent).not.toContain("filter");
		for (const t of ["@", "@c", "in:", "in:c", "in:n", "@a"]) {
			edit(m, t);
			expect(document.querySelector(".jet-rl-say")?.textContent).not.toContain("filter");
			expect(document.querySelector(".jet-notice")).toBeNull();
		}
		edit(m, "status:dr");
		expect(document.querySelector(".jet-notice")?.textContent).toContain("Searched once the filter is finished");
		expect(document.querySelector(".jet-rl-say")?.textContent).toBe("Typing a filter…");
	});
});

describe("the kind of one scope of a shared name, in each style of the line", () => {
	/** The chip's parts as drawn: its key in words, its name, its kind. */
	const chipParts = (): string[] =>
		[...document.querySelectorAll<HTMLElement>(".jet-in .jet-ichip")].map((c) =>
			[...c.querySelectorAll(".jet-fh, .jet-fv, .jet-fk")].map((x) => x.textContent).join(" "),
		);
	const kindOnLine = (): string[] =>
		[...document.querySelectorAll<HTMLElement>(".jet-rl-say .jet-rl-sub")]
			.map((x) => x.textContent ?? "")
			.filter(Boolean);
	const say = (): string => $(".jet-rl-say")?.textContent ?? "";

	it("Icons: the chip, a pill, says Photography · Area; the line Photography (Area), the kind muted", () => {
		const { host } = scopeHost({ readout: "icons" });
		const m = opened(host);
		edit(m, 'in:"Photography Area" tiles');
		expect(chipParts()).toEqual(["Photography · Area"]);
		expect(say()).toBe("OnlyPhotography (Area)· ranked bytiles");
		expect(kindOnLine()).toEqual([" (Area)"]);
	});

	it("Text: the chip says in Photography (Area), and the line too, the kind muted in both", () => {
		const { host } = scopeHost({ readout: "text" });
		const m = opened(host);
		edit(m, 'in:"Photography Area" tiles');
		expect(chipParts()).toEqual(["in Photography (Area)"]);
		expect(say()).toBe("Only in Photography (Area) · ranked by tiles");
		expect(kindOnLine()).toEqual([" (Area)"]);
	});

	it("None: no line; the chip is the Icons one", () => {
		const { host } = scopeHost({ readout: "none" });
		const m = opened(host);
		edit(m, 'in:"Photography Area" tiles');
		expect(chipParts()).toEqual(["Photography · Area"]);
		expect(say()).toBe("");
	});

	it("both scopes of the name, or a name no other scope has: no kind anywhere", () => {
		for (const readout of ["icons", "text"] as const) {
			const { host } = scopeHost({ readout });
			const m = opened(host);
			edit(m, "in:Photography in:Atlas tiles");
			expect(document.querySelectorAll(".jet-in .jet-fk")).toHaveLength(0);
			expect(kindOnLine()).toEqual([]);
			m.close();
			document.body.replaceChildren();
		}
	});
});

describe("two scopes of one name, one on Auto", () => {
	it("the Auto one is the chip; the line says ⇥ goes to the other before it does", () => {
		const { host, lists } = scopeHost({
			scopes: [
				scope("Photography", "auto", { id: "photo-area", kind: "Area" }),
				scope("Photography", "suggest", { id: "photo-res", kind: "Resource" }),
			],
		});
		const m = opened(host);
		edit(m, "photography tiles");
		expect(lastList(lists)?.where).toBe("photo-area");
		expect(lineKeys()).toBe("⇥Only Photography (Resource)");
		press(m, "Tab");
		expect(m.box.text).toBe('in:"Photography Resource" tiles');
	});

	it("the Auto one's chip shows its kind too: another scope has its name", () => {
		const { host } = scopeHost({
			scopes: [
				scope("Photography", "auto", { id: "photo-area", kind: "Area" }),
				scope("Photography", "suggest", { id: "photo-res", kind: "Resource" }),
				scope("Cobalt", "auto", { id: "cobalt", kind: "Project" }),
			],
		});
		const m = opened(host);
		edit(m, "photography tiles cobalt ");
		expect(drawn()).toEqual(["Photography · Area", "Cobalt"]);
	});
});

describe("⌫ on a scope's chip", () => {
	it("right after it selects it and opens its card; ⌫ again turns in: back into its text", () => {
		const { host } = scopeHost();
		const m = opened(host);
		edit(m, "in:Atlas ");
		layOut(m);
		expect(press(m, "Backspace")).toBe(true);
		expect($(".jet-ichip.is-selected")?.getAttribute("aria-label")).toBe("in Atlas");
		expect($(".jet-card")?.textContent).toContain("Atlas/ and below");
		press(m, "Backspace");
		expect($(".jet-card")).toBeNull();
		expect(m.box.text).toBe("in:Atlas ");
		expect(chips()).toEqual([]);
	});

	it("chosen with ⌫, it takes the keys from the What's new row, so Esc and the footer are the chip's", () => {
		const { host } = scopeHost();
		const wn = { version: "Jet 0.10", line: "Pins and 5 more" };
		const m = opened({ ...host, whatsNewRow: () => wn, whatsNew: () => {} });
		edit(m, "in:Atlas ");
		layOut(m);
		press(m, "ArrowUp");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(true);
		press(m, "Backspace");
		expect($(".jet-ichip.is-selected")?.getAttribute("aria-label")).toBe("in Atlas");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		expect($(".jet-ft")?.textContent ?? "").not.toContain("What's new");
	});

	it("chosen, it lets go when ↑ takes the keys to the What's new row, so Esc does what the footer says", () => {
		const { host } = scopeHost();
		const wn = { version: "Jet 0.10", line: "Pins and 5 more" };
		const m = opened({ ...host, whatsNewRow: () => wn, whatsNew: () => {} });
		edit(m, "in:Atlas ");
		layOut(m);
		press(m, "Backspace");
		expect($(".jet-ichip.is-selected")?.getAttribute("aria-label")).toBe("in Atlas");
		press(m, "ArrowUp");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(true);
		expect($(".jet-ichip.is-selected")).toBeNull();
		expect($(".jet-card")).toBeNull();
		expect($(".jet-ft")?.textContent ?? "").toContain("EscClear");
		press(m, "Escape");
		expect(m.box.text).toBe("");
	});

	it("⌫ ⌫ keeps an Auto scope's name as a word, one undo step; the line says so first", () => {
		const { host, lists, hints } = scopeHost();
		const m = opened(host);
		edit(m, "cobalt ");
		expect(chips()).toEqual(["in Cobalt"]);
		expect(lastList(lists)?.where).toBe("cobalt");
		press(m, "Backspace");
		expect(lineKeys()).toBe("⌫Keep as a word | ⌘⌫Remove");
		expect(hints.at(-1)).toEqual({ chip: "Cobalt", selected: true, auto: true, esc: "Clear" });
		press(m, "Backspace");
		expect(m.box.text).toBe('"cobalt" ');
		expect(chips()).toEqual([]);
		expect(lastList(lists)).toMatchObject({ where: "everywhere" });
		undo(m.box.view);
		expect(m.box.text).toBe("cobalt ");
	});

	it("⌘⌫ or × takes the chip out with its joiner", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:Atlas or in:Health ");
		press(m, "Backspace");
		press(m, "Backspace", ["Mod"]);
		expect(m.box.text).toBe("in:Atlas ");
		expect(lastList(lists)?.where).toBe("atlas");
	});

	it("Esc lets the chosen chip go, then clears the text with its scopes, then closes", () => {
		const { host } = scopeHost();
		const m = opened(host);
		edit(m, "in:Atlas ");
		press(m, "Backspace");
		press(m, "Escape");
		expect($(".jet-ichip.is-selected")).toBeNull();
		expect(m.box.text).toBe("in:Atlas ");
		press(m, "Escape");
		expect(m.box.text).toBe("");
		press(m, "Escape");
		expect(m.isOpen).toBe(false);
	});
});

describe("⇧⇧ widen", () => {
	it("takes every scope out in one step, says how to come back; ⇧⇧ again writes the text back", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:Atlas tiles ");
		expect(m.widen()).toBe(true);
		expect(m.box.text).toBe("tiles ");
		expect(lastList(lists)?.where).toBe("everywhere");
		expect(lineKeys()).toBe("⇧⇧Back to Atlas");
		expect(m.widen()).toBe(true);
		expect(m.box.text).toBe("in:Atlas tiles ");
		expect(lastList(lists)?.where).toBe("atlas");
		// Typed on after widening: nothing to come back to.
		m.widen();
		edit(m, "tiles grout");
		expect(m.widen()).toBe(false);
	});
});

describe("joining the scopes", () => {
	it("⌘K's action writes and or or into the text", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:Atlas in:Health ");
		(m as unknown as { runNoteAction(id: string, p: string): void }).runNoteAction("scope-join", "x.md");
		expect(m.box.text).toBe("in:Atlas and in:Health ");
		expect(lastList(lists)?.where).toBe("all:atlas|health");
		(m as unknown as { runNoteAction(id: string, p: string): void }).runNoteAction("scope-join", "x.md");
		expect(m.box.text).toBe("(in:Atlas or in:Health) ");
		expect(lastList(lists)?.where).toBe("atlas|health");
	});

	it("⌫ at the start, with no note in all of them, makes it notes in any of them", () => {
		const { host, lists } = scopeHost({
			paint: (_t, w) =>
				typeof w === "object" && "all" in w ? [{ type: "join-empty", names: ["Atlas", "Health"] }] : [],
		});
		const m = opened(host);
		edit(m, "in:Atlas and in:Health tiles");
		m.box.select(0);
		expect(press(m, "Backspace")).toBe(true);
		expect(m.box.text).toBe("(in:Atlas or in:Health) tiles");
		expect(lastList(lists)?.where).toBe("atlas|health");
	});
});

describe("the line's scope hints, in every readout style", () => {
	it.each(["icons", "text", "none"] as const)(
		"%s: the names ⇥ makes, a shared name's next, Keep as a word, Back",
		(readout) => {
			const { host } = scopeHost({ readout });
			const m = opened(host);
			edit(m, "atlas or amber studio tiles");
			expect(lineKeys()).toBe("⇥in Atlas or Amber Studio");
			edit(m, "in:Photography tiles");
			expect(lineKeys()).toBe("⇥Only Photography (Area)");
			edit(m, "cobalt ");
			press(m, "Backspace");
			expect(lineKeys()).toBe("⌫Keep as a word | ⌘⌫Remove");
			press(m, "Escape");
			edit(m, "in:Atlas tiles ");
			m.widen();
			expect(lineKeys()).toBe("⇧⇧Back to Atlas");
		},
	);
});

describe("Edit ▸ Undo reaches the same steps", () => {
	/** The page's own undo, as the menu sends it. */
	const menuUndo = (m: { box: { view: { contentDOM: HTMLElement } } }): void => {
		m.box.view.contentDOM.dispatchEvent(
			new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }),
		);
	};

	it("after ⇥ on a name, after the In menu, after Keep as a word", () => {
		const { host } = scopeHost();
		const m = opened(host);
		edit(m, "atlas tiles");
		press(m, "Tab");
		menuUndo(m);
		expect(m.box.text).toBe("atlas tiles");
		edit(m, "tiles");
		(m as unknown as { writeScope(v: { name: string; kind: string }): void }).writeScope({
			name: "Health",
			kind: "",
		});
		expect(m.box.text).toBe("tiles in:Health ");
		menuUndo(m);
		expect(m.box.text).toBe("tiles");
		edit(m, "cobalt grout");
		m.box.select(7);
		press(m, "Backspace");
		press(m, "Backspace");
		expect(m.box.text).toBe('"cobalt" grout');
		menuUndo(m);
		expect(m.box.text).toBe("cobalt grout");
	});

	it("after the Auto chip: the typing run goes back, as for any typing", () => {
		const { host } = scopeHost();
		const m = opened(host);
		for (const ch of "cobalt tiles")
			m.box.view.dispatch(m.box.view.state.replaceSelection(ch), { userEvent: "input.type" });
		expect(chips()).toEqual(["in Cobalt"]);
		undo(m.box.view);
		expect(m.box.text).toBe("");
		redo(m.box.view);
		expect(m.box.text).toBe("cobalt tiles");
	});
});
