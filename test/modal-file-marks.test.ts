/**
 * A file row's preview: the drawn page is given the words the list's line was marked with (the search's terms,
 * and the word still being typed of the text the search ran with), and is drawn again when they change.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { typingWord } from "../src/engine/query";
import { findFilters } from "../src/filters/filter";
import { edit } from "./box";

const PDF = "Projects/Kitchen/Quote.pdf";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fileRow = (terms: string[]): Entry => ({
	type: "item",
	path: PDF,
	title: "Quote",
	titleRanges: [],
	crumb: "Projects/Kitchen",
	meta: "Nov 30",
	icon: "file-text",
	badge: "PDF",
	hit: { terms },
	file: { kind: "pdf", pages: 2, page: 2, units: [{ n: 2, label: "page 2", text: "do lava-loiça", marks: [] }] },
});

const setup = () => {
	const app = new App();
	app.vault.files.set(PDF, new TFile(PDF));
	const asked: Array<{ query: string; terms?: readonly string[] }> = [];
	/** The texts the list was asked to search. */
	const listed: string[] = [];
	const host: ModalHost = {
		placeholder: "",
		// The same row, with the same line, for every text: only its terms follow the words.
		list: (t, paint) => (
			listed.push(t),
			paint([
				fileRow(
					t.trim()
						? t
								.trim()
								.split(/\s+/u)
								.map((w) => w.toLowerCase())
						: [],
				),
			])
		),
		open: () => {},
		hints: () => [],
		closed: () => {},
		previewOn: () => true,
		setPreviewOn: () => {},
		actions: () => [],
		act: () => false,
		filters: {
			find: (t) => findFilters(t, () => true),
			known: () => true,
			values: () => [],
			tags: () => [],
			keys: () => [],
			scopes: () => [],
			complete: () => null,
			fix: () => null,
			preview: () => [],
		},
		files: {
			layout: () => "block",
			setLayout: () => {},
			text: async (query: string, _p: string, _n: number, terms?: readonly string[]) => {
				asked.push({ query, ...(terms ? { terms } : {}) });
				return null;
			},
		} as never,
	};
	const m = new JetModal(app as never, host, "");
	m.open();
	const preview = (m as unknown as { preview: { path: string | null; showFile: (...a: unknown[]) => void } }).preview;
	const shown: Array<{ terms?: readonly string[]; typing?: string }> = [];
	vi.spyOn(preview, "showFile").mockImplementation((file, f) => {
		preview.path = (file as TFile).path;
		const o = f as { terms?: readonly string[]; typing?: string; more?: (n: number) => Promise<unknown> };
		shown.push({ terms: o.terms, ...(o.typing ? { typing: o.typing } : {}) });
		void o.more?.(2);
	});
	return { m, shown, asked, listed };
};

describe("the words a file row's drawn page is marked with", () => {
	afterEach(() => {
		document.body.replaceChildren();
		vi.restoreAllMocks();
	});

	it("gives it the word still being typed, and draws it again when that word is done", async () => {
		const { m, shown } = setup();
		edit(m, "lava");
		await wait(200);
		expect(shown.at(-1)).toEqual({ terms: ["lava"], typing: "lava" });
		// A space ends the word: the row's line is the same, but the page is marked again.
		edit(m, "lava ");
		await wait(200);
		expect(shown.at(-1)).toEqual({ terms: ["lava"] });
		expect(shown).toHaveLength(2);
	});

	it("tells the word being typed from the text the search ran with, not a filter still being typed", async () => {
		const { m, shown, listed } = setup();
		edit(m, "lava status:dra");
		await wait(200);
		// The list searched without the filter being typed, so its line takes "lava" as the word being typed.
		expect(listed.at(-1)).not.toContain("status:");
		expect(shown.at(-1)?.typing).toBe(typingWord(listed.at(-1) ?? ""));
		expect(shown.at(-1)?.typing).not.toBe("dra");
	});

	it("asks for the page's text with the search's own terms, as the row's line was marked", async () => {
		const { m, asked } = setup();
		edit(m, "lava loiça");
		await wait(200);
		expect(asked.at(-1)).toEqual({ query: "lava loiça", terms: ["lava", "loiça"] });
	});
});
