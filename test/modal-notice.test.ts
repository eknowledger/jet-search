import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";

const host = (entries: Entry[], explain = true): ModalHost => ({
	placeholder: "Search notes…",
	list: (_t, paint) => paint(entries),
	open: () => {},
	hints: () => [["↵", "Open"]],
	closed: () => {},
	previewOn: () => true,
	setPreviewOn: () => {},
	...(explain
		? {
				explain: {
					run: () =>
						Promise.resolve({
							search: null,
							note: null,
							lines: () => [],
						}) as never,
					find: () => [],
					keep: () => {},
				},
			}
		: {}),
});

/** The notice as drawn, after the words are typed. */
const drawn = (entry: Entry, explain = true) => {
	document.body.replaceChildren();
	const m = new JetModal(new App() as never, host([entry], explain));
	m.open();
	m.inputEl.value = "zebra";
	m.inputEl.dispatchEvent(new Event("input"));
	const el = document.querySelector<HTMLElement>(".jet-notice");
	return {
		cls: el?.className,
		icon: el?.querySelector(".jet-ic")?.getAttribute("data-icon"),
		title: el?.querySelector(".jet-nt")?.textContent,
		why: el?.querySelector(".jet-nwhy")?.textContent ?? null,
	};
};

afterEach(() => document.body.replaceChildren());

describe("a notice in the list: nothing found is never shown as an error", () => {
	const nothing = [
		"No results for “zebra”",
		"No results for “zebra” in Atlas",
		"No notes match these filters",
		"Nothing near “zebra” yet",
		"No files match",
		"Woodworking holds no note",
		"No note is in Woodworking or Pottery",
	];

	it.each(nothing)("%s: an info icon, no red, and Why? with the Explain key", (title) => {
		expect(drawn({ type: "notice", title })).toEqual({
			cls: "jet-notice",
			icon: "info",
			title,
			why: "Why? ⌘⇧E",
		});
	});

	it("a line under it stays", () => {
		const m = new JetModal(
			new App() as never,
			host([
				{
					type: "notice",
					title: "Woodworking holds no note",
					detail: "Search everywhere.",
				},
			]),
		);
		m.open();
		expect(document.querySelector(".jet-notice .jet-nd")?.textContent).toBe("Search everywhere.");
	});

	it.each(["Searching files…", "No files match yet", "The first 100 of 240 lines", "Type to search this note"])(
		"%s: says how the search stands, the same look, and no Why?",
		(title) => {
			expect(drawn({ type: "notice", title, status: true })).toEqual({
				cls: "jet-notice",
				icon: "info",
				title,
				why: null,
			});
		},
	);

	it("no Explain, as in the search in a note: no Why?, and still not red", () => {
		for (const title of ["No results for “zebra”", "No lines with “zebra” in this note"])
			expect(drawn({ type: "notice", title }, false)).toEqual({
				cls: "jet-notice",
				icon: "info",
				title,
				why: null,
			});
	});

	it("scopes joined by and with no note in all of them: the same calm look, with Why?, and ⌫ for the notes in either", () => {
		const m = new JetModal(new App() as never, host([{ type: "join-empty", names: ["Home", "Cooking"] }]));
		m.open();
		const el = document.querySelector<HTMLElement>(".jet-notice");
		expect({
			icon: el?.querySelector(".jet-ic")?.getAttribute("data-icon"),
			title: el?.querySelector(".jet-nt")?.textContent,
			names: [...(el?.querySelectorAll(".jet-nt b") ?? [])].map((b) => b.textContent),
			key: el?.querySelector(".jet-nd")?.textContent,
			why: el?.querySelector(".jet-nwhy")?.textContent,
			red: el?.classList.contains("is-error"),
		}).toEqual({
			icon: "info",
			title: "No note is in both Home and Cooking",
			names: ["Home", "Cooking"],
			key: "⌫Notes in either",
			why: "Why? ⌘⇧E",
			red: false,
		});
	});

	it("scopes joined by and, one of them deleted: the line names those left and counts the one deleted", () => {
		const row = (e: Entry) => {
			document.body.replaceChildren();
			new JetModal(new App() as never, host([e])).open();
			const el = document.querySelector(".jet-notice");
			return `${el?.querySelector(".jet-nt")?.textContent} · ${el?.querySelector(".jet-nd")?.textContent}`;
		};
		expect(row({ type: "join-empty", names: ["Atlas"], gone: 1 })).toBe(
			"No note is in both Atlas and a deleted scope · ⌫Notes in either",
		);
		expect(row({ type: "join-empty", names: ["Atlas", "Woodworking"], gone: 1 })).toBe(
			"No note is in all of Atlas, Woodworking and a deleted scope · ⌫Notes in any of them",
		);
	});

	it("the styles hold no red notice", () => {
		const css = readFileSync("styles.css", "utf8");
		expect(/\.jet-notice[^{]*\{[^}]*--text-error/u.test(css)).toBe(false);
		expect(css.includes("is-error")).toBe(false);
	});
});
