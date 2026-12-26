/**
 * Typing a scope in the window: the box's reader reads it in the text, the chip is drawn in place as a filter's
 * is, the line says where the search runs, the card shows on hover and on a click, and closing remembers the text.
 */
import { afterEach, describe, expect, it } from "vitest";
import { edit, layOut, moveCaret } from "./box";
import { item, lastList, opened, press, scopeHost } from "./scope-host";

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const chips = (): string[] =>
	[...document.querySelectorAll<HTMLElement>('.jet-in .jet-ichip[data-kind="scope"]')].map(
		(c) => c.getAttribute("aria-label") ?? "",
	);
const line = (): string => $(".jet-rl-say")?.textContent ?? "";

afterEach(() => document.body.replaceChildren());

describe("typing a scope in the window", () => {
	it("in: and @ make a chip in place once finished, searched there; the header and the line say it", () => {
		const { host, lists, hints } = scopeHost();
		const m = opened(host);
		edit(m, "in:atl");
		expect(chips()).toEqual([]);
		edit(m, "in:atlas tiles");
		expect(chips()).toEqual(["in Atlas"]);
		expect(m.box.text).toBe("in:atlas tiles");
		expect(lastList(lists)).toMatchObject({ text: "tiles", where: "atlas" });
		expect($(".jet-hscope")?.textContent).toBe("· in Atlas");
		expect(line()).toContain("Only");
		expect(line()).toContain("Atlas");
		expect(hints.at(-1)).toEqual({ chip: "Atlas", esc: "Clear" });
		edit(m, "@amber studio grout");
		expect(chips()).toEqual(["in Amber Studio"]);
		expect(lastList(lists)).toMatchObject({ text: "grout", where: "amber-studio" });
	});

	it("an Auto name is the scope once a space follows it, wherever it is, as typed or pasted", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "tiles cobalt");
		expect(chips()).toEqual([]);
		edit(m, "tiles cobalt ");
		expect(chips()).toEqual(["in Cobalt"]);
		expect(lastList(lists)?.where).toBe("cobalt");
		// The caret moved on: the piece is finished.
		edit(m, "cobalt tiles");
		moveCaret(m, 0);
		expect(chips()).toEqual(["in Cobalt"]);
	});

	it("a Suggest name stays words, searched everywhere; nothing above the rows moves", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "atlas tiles");
		expect(chips()).toEqual([]);
		expect(lastList(lists)).toMatchObject({ text: "atlas tiles", where: "everywhere" });
		expect($(".jet-hscope")?.textContent).toBe("· everywhere");
		expect($(".jet-ban")).toBeNull();
		expect($(".jet-chip")).toBeNull();
		expect($(".jet-ihint")).toBeNull();
	});

	it("the placeholder stays the window's: a scope on is in the text, so the box is not empty", () => {
		const { host } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas ");
		expect(m.box.placeholder).toBe("Search notes…");
	});

	it("an in: that names no scope is said on the line and searched as text", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:zzz tiles");
		expect(chips()).toEqual([]);
		expect(line()).toContain("isn't a scope");
		expect(lastList(lists)).toMatchObject({ where: "everywhere" });
	});

	it("an in-only scope is read after in: only", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "nebula plans");
		expect(chips()).toEqual([]);
		edit(m, "in:nebula plans");
		expect(chips()).toEqual(["in Nebula"]);
		expect(lastList(lists)?.where).toBe("nebula");
	});

	it("the chip's card: on hover and on a click, under the chip; Edit scope goes to its settings", async () => {
		const { host, edited } = scopeHost();
		const m = opened(host);
		edit(m, "tiles in:atlas ");
		layOut(m);
		const chip = $('.jet-in .jet-ichip[data-kind="scope"]') as HTMLElement;
		chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect($(".jet-card")?.textContent).toContain("Atlas/ and below");
		m.box.view.measure();
		// Under the chip, where it is drawn (from its place in the text).
		expect($(".jet-card")?.style.left).toBe(`${120 + 9 * 6 - 100 - 4}px`);
		chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect($(".jet-card")).toBeNull();
		chip.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		await new Promise((r) => setTimeout(r, 300));
		expect($(".jet-card")).not.toBeNull();
		$(".jet-card .jet-ce")?.click();
		expect(edited).toEqual(["atlas"]);
		expect(m.isOpen).toBe(false);
	});

	it("× on the chip takes it out with its joiner, the rest stays", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas tiles");
		m.box.view.contentDOM
			.querySelector(".jet-chx")
			?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
		expect(m.box.text).toBe("tiles");
		expect(lastList(lists)).toMatchObject({ text: "tiles", where: "everywhere" });
	});

	it("↵ opens, never applies a name; Esc clears the text with its scopes, then closes", () => {
		const { host, closed } = scopeHost();
		const m = opened(host);
		edit(m, "atlas tiles");
		press(m, "Enter");
		expect(m.isOpen).toBe(false);
		expect(closed.at(-1)).toMatchObject({ text: "atlas tiles", opened: true });
		const n = opened(host);
		edit(n, "in:atlas tiles");
		press(n, "Escape");
		expect(n.box.text).toBe("");
		press(n, "Escape");
		expect(n.isOpen).toBe(false);
	});

	it("closing tells the host the text as written, scopes in it, and the filters with them", () => {
		const { host, closed } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas status:draft tiles");
		m.close();
		expect(closed.at(-1)).toEqual({
			text: "in:atlas status:draft tiles",
			opened: false,
			filters: "in:atlas status:draft",
			scopes: ["atlas"],
		});
	});

	it("a recent search with scopes, chosen, is the same chips and the same search", () => {
		const { host, lists } = scopeHost({
			paint: (text, w) =>
				!text.trim() && !w ? [{ type: "search", query: 'in:Atlas or in:"Amber Studio"' }] : [item("x.md")],
		});
		const m = opened(host);
		press(m, "Enter");
		expect(m.box.text).toBe('in:Atlas or in:"Amber Studio"');
		expect(chips()).toEqual(["in Atlas", "in Amber Studio"]);
		expect(lastList(lists)?.where).toBe("atlas|amber-studio");
	});
});
