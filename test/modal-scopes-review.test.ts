/**
 * Scopes keep working after Esc, ⌫ and a chip in the text, and several scopes in one search: the text is the
 * search, so nothing the window keeps beside it can go stale.
 */
import { afterEach, describe, expect, it } from "vitest";
import { edit } from "./box";
import { lastList, opened, press, scopeHost } from "./scope-host";

const chips = (): string[] =>
	[...document.querySelectorAll<HTMLElement>('.jet-in .jet-ichip[data-kind="scope"]')].map(
		(c) => c.getAttribute("aria-label") ?? "",
	);

afterEach(() => document.body.replaceChildren());

describe("scopes keep working after Esc, ⌫ and a chip", () => {
	it("an Auto name kept as a word comes back as the scope when typed bare again", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "cobalt ");
		press(m, "Backspace");
		press(m, "Backspace");
		expect(lastList(lists)?.where).toBe("everywhere");
		edit(m, "cobalt tiles");
		expect(lastList(lists)?.where).toBe("cobalt");
	});

	it("with a chip on, @name adds that scope; typed and Auto never take the chip out", () => {
		const { host, lists } = scopeHost({ another: "switch" });
		const m = opened(host);
		edit(m, "in:atlas @health ");
		expect(chips()).toEqual(["in Atlas", "in Health"]);
		expect(lastList(lists)?.where).toBe("atlas|health");
		edit(m, "in:atlas cobalt ");
		expect(lastList(lists)?.where).toBe("atlas|cobalt");
	});

	it("after Esc clears the text, typing a scope works as on a fresh open", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas tiles");
		press(m, "Escape");
		expect(m.box.text).toBe("");
		edit(m, "in:health grout");
		expect(lastList(lists)).toMatchObject({ text: "grout", where: "health" });
	});
});

describe("several scopes in one search", () => {
	it("side by side: notes in either, said so in the header; with the setting at all, in both", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas in:health tiles");
		expect(lastList(lists)?.where).toBe("atlas|health");
		expect(document.querySelector(".jet-hscope")?.textContent).toBe("· in Atlas or Health");
		const all = scopeHost({ join: "all" });
		const n = opened(all.host);
		edit(n, "in:atlas in:health tiles");
		expect(lastList(all.lists)?.where).toBe("all:atlas|health");
	});

	it("⌫ selects the last chip, ⌫ again turns it back into text; × takes out any one with its joiner", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas and in:health ");
		press(m, "Backspace");
		press(m, "Backspace");
		expect(chips()).toEqual(["in Atlas"]);
		edit(m, "in:atlas and in:health ");
		const xs = m.box.view.contentDOM.querySelectorAll(".jet-chx");
		xs[0]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
		expect(m.box.text).toBe("in:health ");
		expect(lastList(lists)?.where).toBe("health");
	});

	it("⇧↵ creates in the first; ⇧⇧ widens and puts both back", () => {
		const { host, created, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:health in:atlas plan");
		m.widen();
		expect(chips()).toEqual([]);
		m.widen();
		expect(chips()).toEqual(["in Health", "in Atlas"]);
		expect(lastList(lists)?.where).toBe("health|atlas");
		press(m, "Enter", ["Shift"]);
		expect(created.at(-1)).toEqual(["plan", "health"]);
	});

	it("a scope named again stays one scope, the first stays first", () => {
		const { host, lists, created } = scopeHost();
		const m = opened(host);
		edit(m, "in:health in:atlas in:health plan");
		expect(lastList(lists)?.where).toBe("health|atlas");
		press(m, "Enter", ["Shift"]);
		expect(created.at(-1)).toEqual(["plan", "health"]);
	});
});
