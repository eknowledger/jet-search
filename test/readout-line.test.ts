import "./obsidian-mock";
import { afterEach, describe, expect, it } from "vitest";
import { readout } from "../src/query/readout";
import { ReadoutLine } from "../src/modal/readout-line";
import { read } from "./query-fixture";

afterEach(() => document.body.replaceChildren());

/** The left side as it reads: each token, joiner, bracket and label, in order. */
const said = (line: ReadoutLine): string[] =>
	[...line.el.querySelectorAll(".jet-rl-say > *")].map((e) =>
		e.classList.contains("jet-rl-tk") ? `[${e.textContent}]` : (e.textContent ?? ""),
	);
const keys = (line: ReadoutLine): string[] =>
	[...line.el.querySelectorAll(".jet-rl-keys > .jet-rl-hint")].map((h) =>
		[...h.childNodes].map((n) => (n.nodeName === "KBD" ? `${n.textContent}:` : n.textContent)).join(""),
	);
const make = () => new ReadoutLine(document.body);

describe("the line under the box", () => {
	it("icons: what must hold after Only, joined, a group in brackets, then the words that rank", () => {
		const line = make();
		line.draw(read("#home and (status:draft or edited:2025) tiles"), "icons", []);
		expect(said(line)).toEqual([
			"Only",
			"[home]",
			"and",
			"(",
			"[status draft]",
			"or",
			"[edited 2025]",
			")",
			"· ranked by",
			"[tiles]",
		]);
		// Each token has its kind's icon.
		expect([...line.el.querySelectorAll(".jet-rl-tk .jet-rl-ic")].map((i) => i.getAttribute("data-icon"))).toEqual([
			"hash",
			"list",
			"calendar",
			"whole-word",
		]);
	});

	it("text: the same in words", () => {
		const line = make();
		line.draw(read("#home and (status:draft or edited:2025) tiles"), "text", []);
		expect(line.el.querySelector(".jet-rl-say")?.textContent).toBe(
			"Only tagged #home and (status draft or edited 2025) · ranked by tiles",
		);
	});

	it("words alone are Ranked by; one choice alone is Only, with no brackets", () => {
		const line = make();
		line.draw(read("kitchen tiles"), "icons", []);
		expect(said(line)).toEqual(["Ranked by", "[kitchen]", "[tiles]"]);
		line.draw(read("#home or status:draft"), "icons", []);
		expect(said(line)).toEqual(["Only", "[home]", "or", "[status draft]"]);
		line.draw(read("kitchen tiles"), "text", []);
		expect(line.el.querySelector(".jet-rl-say")?.textContent).toBe("Ranked by kitchen tiles");
	});

	it("a left-out word is with what must hold, in every style (#135)", () => {
		const line = make();
		line.draw(read("tomatoes -cherokee"), "icons", []);
		expect(said(line)).toEqual(["Only", "[-cherokee]", "· ranked by", "[tomatoes]"]);
		line.draw(read("#home tomatoes -cherokee"), "text", []);
		expect(line.el.querySelector(".jet-rl-say")?.textContent).toBe(
			"Only tagged #home and without cherokee · ranked by tomatoes",
		);
		line.draw(read("-draft"), "text", []);
		expect(line.el.querySelector(".jet-rl-say")?.textContent).toBe("Only without draft");
	});

	it("a dotted joiner is a word, drawn dashed", () => {
		const line = make();
		line.draw(read("invoice or receipt"), "icons", []);
		expect(said(line)).toEqual(["Ranked by", "[invoice]", "[or]", "[receipt]"]);
		expect(line.el.querySelector(".jet-rl-tk.is-offer")?.textContent).toBe("or");
		// The line goes under the word only, not its icon.
		expect(line.el.querySelector(".jet-rl-tk.is-offer .jet-rl-v")?.textContent).toBe("or");
	});

	it("a date that does not read: a small red ✕ and the words, in every style", () => {
		for (const style of ["icons", "text", "none"] as const) {
			const line = make();
			line.draw(read("kitchen created:past 2024 "), style, []);
			expect(line.el.querySelector(".jet-rl-bad .jet-rl-ic")?.getAttribute("data-icon")).toBe("x");
			expect(line.el.querySelector(".jet-rl-miss")?.textContent).toBe(
				"“created:past 2024” isn't a date Jet reads",
			);
		}
	});

	it("None: no readout; the keys on the right stay", () => {
		const line = make();
		line.draw(read("#home tiles"), "none", [{ key: "⇥", text: "Fix to status:" }]);
		expect(said(line)).toEqual([]);
		expect(keys(line)).toEqual(["⇥:Fix to status:"]);
	});

	it("the keys: what ⇥ does, and what a dotted joiner would join", () => {
		const join = readout(read("(kitchen invoice or receipt)"))?.must[0];
		if (!join) throw new Error("no join");
		const line = make();
		line.draw(read("kitchen invoice or receipt"), "icons", [{ key: "⇥", join }]);
		expect(
			[...line.el.querySelectorAll(".jet-rl-hint.is-join .jet-rl-join > *")].map((e) =>
				e.classList.contains("jet-rl-tk") ? `[${e.textContent}]` : e.textContent,
			),
		).toEqual(["join:", "(", "[kitchen]", "and", "[invoice]", ")", "or", "[receipt]"]);
		line.draw(read("kitchen invoice or receipt"), "text", [{ key: "⇥", join }]);
		expect(keys(line)).toEqual(["⇥:join: (kitchen and invoice) or receipt"]);
		// In words too the preview is the part that gives way (with an ellipsis).
		expect(line.el.querySelector(".jet-rl-hint.is-join .jet-rl-join")?.textContent).toBe(
			"join: (kitchen and invoice) or receipt",
		);
	});

	it("writes in place: a part that stays keeps its node, and only the words that changed are written", () => {
		const line = make();
		line.draw(read("#home kitchen til"), "icons", []);
		const [tag, word] = [...line.el.querySelectorAll<HTMLElement>(".jet-rl-tk")];
		const icon = tag?.querySelector("svg, .jet-rl-ic");
		line.draw(read("#home kitchen tile"), "icons", []);
		const now = [...line.el.querySelectorAll<HTMLElement>(".jet-rl-tk")];
		expect(now[0]).toBe(tag);
		expect(now[0]?.querySelector("svg, .jet-rl-ic")).toBe(icon);
		expect(now[1]).toBe(word);
		expect(said(line)).toEqual(["Only", "[home]", "· ranked by", "[kitchen]", "[tile]"]);
		// A part of another sort takes a new node; the parts after it go when there are fewer.
		line.draw(read("#home"), "icons", []);
		expect(said(line)).toEqual(["Only", "[home]"]);
		expect(line.el.querySelector(".jet-rl-tk")).toBe(tag);
	});

	it("is marked blank while it says nothing on either side, so it takes the window's own background", () => {
		const line = make();
		line.draw(null, "icons", []);
		expect(line.el.hasClass("is-blank")).toBe(true);
		line.draw(read("tiles"), "icons", []);
		expect(line.el.hasClass("is-blank")).toBe(false);
		// A hint on the right alone is something to say.
		line.draw(null, "icons", [{ key: "⇥", text: "Fix to status:" }]);
		expect(line.el.hasClass("is-blank")).toBe(false);
		// With the line turned off, the words are not drawn: blank unless a hint shows.
		line.draw(read("tiles"), "none", []);
		expect(line.el.hasClass("is-blank")).toBe(true);
		line.draw(read("tiles"), "icons", []);
		line.draw(null, "icons", []);
		expect(line.el.hasClass("is-blank")).toBe(true);
	});

	it("keeps its place when empty, and draws nothing again for the same reading", () => {
		const line = make();
		line.draw(null, "icons", []);
		expect(line.el.isConnected).toBe(true);
		expect(said(line)).toEqual([]);
		line.draw(read("#home tiles"), "icons", []);
		const first = line.el.querySelector(".jet-rl-tk");
		line.draw(read("#home tiles"), "icons", []);
		expect(line.el.querySelector(".jet-rl-tk")).toBe(first);
	});
});
