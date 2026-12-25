/**
 * Scopes of one name, Auto, widen, a scope with nothing in it, and creating in a scope, with scopes in the text.
 */
import { afterEach, describe, expect, it } from "vitest";
import { edit } from "./box";
import { lastList, opened, press, scopeHost } from "./scope-host";

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const chips = (): string[] =>
	[...document.querySelectorAll<HTMLElement>('.jet-in .jet-ichip[data-kind="scope"]')].map(
		(c) => c.getAttribute("aria-label") ?? "",
	);

afterEach(() => document.body.replaceChildren());

describe("ambiguous names, Auto, widen, empty scope, create in scope", () => {
	it("two scopes of one name: the name searches both; ⇥ takes the first, ⇥ again the next, ⇧⇥ back", () => {
		const { host, lists, hints } = scopeHost();
		const m = opened(host);
		edit(m, "photography prints");
		press(m, "Tab");
		expect(m.box.text).toBe("in:Photography prints");
		expect(lastList(lists)?.where).toBe("photo-area|photo-res");
		expect(hints.at(-1)).toMatchObject({ chip: "Photography", more: true });
		press(m, "Tab");
		expect(lastList(lists)?.where).toBe("photo-area");
		press(m, "Tab");
		expect(lastList(lists)?.where).toBe("photo-res");
		press(m, "Tab", ["Shift"]);
		expect(lastList(lists)?.where).toBe("photo-area");
		// No pills above the rows: the line says what ⇥ makes.
		expect($(".jet-pills")).toBeNull();
	});

	it("Auto: the name and a space are the scope at once; ⌫ ⌫ keeps it a word, ⌘Z takes that back", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "cobalt ");
		expect(chips()).toEqual(["in Cobalt"]);
		expect(lastList(lists)?.where).toBe("cobalt");
		press(m, "Backspace");
		press(m, "Backspace");
		expect(m.box.text).toBe('"cobalt" ');
		expect(lastList(lists)?.where).toBe("everywhere");
	});

	it("Auto pasted with more text: the same chip in its place", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		m.box.view.dispatch({ changes: { from: 0, insert: "grout cobalt tiles" }, userEvent: "input.paste" });
		expect(chips()).toEqual(["in Cobalt"]);
		expect(lastList(lists)).toMatchObject({ where: "cobalt" });
	});

	it("widen (⇧⇧ while open): the same words everywhere, and ⇧⇧ again goes back", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		expect(m.widen()).toBe(false);
		edit(m, "amber studio plugin");
		press(m, "Tab");
		expect(m.widen()).toBe(true);
		expect(chips()).toEqual([]);
		expect(m.box.text).toBe("plugin");
		expect(lastList(lists)).toMatchObject({ text: "plugin", where: "everywhere" });
		expect(m.widen()).toBe(true);
		expect(chips()).toEqual(["in Amber Studio"]);
		expect(lastList(lists)).toMatchObject({ text: "plugin", where: "amber-studio" });
	});

	it("nothing in the scope: choosing “Search everywhere” widens", () => {
		const { host, lists } = scopeHost({
			paint: (text, w) =>
				w
					? [{ type: "widen", label: `Search everywhere for “${text.trim()}”` }]
					: [{ type: "header", label: "Results" }],
		});
		const m = opened(host);
		edit(m, "in:atlas zz");
		expect($(".jet-row")?.textContent).toContain("Search everywhere for “zz”");
		press(m, "Enter");
		expect(chips()).toEqual([]);
		expect(lastList(lists)).toMatchObject({ text: "zz", where: "everywhere" });
	});

	it("⇧↵ creates the note in the first scope, named by the words", () => {
		const { host, created } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas in:health new idea");
		press(m, "Enter", ["Shift"]);
		expect(created).toEqual([["new idea", "atlas"]]);
	});
});
