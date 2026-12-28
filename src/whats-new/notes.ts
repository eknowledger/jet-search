/**
 * What's new: the text of every release, from CHANGELOG.md, built into the plugin
 * (scripts/whats-new-data.mjs). It is a string until the window opens, and parsed then.
 */
import { DATA, HEAD } from "whats-new:data";

export { HEAD };

export type ChangeKind = "New" | "Changed" | "Fixed";

/** A recording (an MP4) or a screenshot (a WebP), a file in Jet's repository. */
export type Media = {
	file: string;
	kind: "rec" | "shot";
	w: number;
	h: number;
	bytes: number;
	/** The file's SHA-256, in hex: a download is this file, from whichever place it came. */
	sha256: string;
	/** A recording's still, shown while it downloads and when motion is reduced. */
	poster?: { file: string; bytes: number; sha256: string };
	/** A still's parts you can point at (at most five): each its name, what it does, and its place on the still. */
	parts?: Part[];
};

/** A part of a still: `box` is its left, top, width and height, as fractions of the still. */
export type Part = { part: string; what: string; box: [number, number, number, number] };

export type Change = {
	kind: ChangeKind;
	name: string;
	/** The changelog's sentence, with a capital. */
	sentence: string;
	/** The lines under it in the changelog, or "". */
	detail: string;
	/** Its page's own text, written for the window: one sentence, then its points (a bold name and what it does). */
	lead?: string;
	points?: string[];
	/** The guide's section for it, an anchor in docs/guide.md. */
	guide?: string;
	/** Its recordings and screenshots, in order. */
	media?: Media[];
};

export type Release = {
	version: string;
	/** As the changelog writes it: 2026-12-22. */
	date: string;
	/** The version's heading in CHANGELOG.md, on GitHub. */
	anchor: string;
	/** New, then Changed, then Fixed, each in the changelog's order. */
	changes: Change[];
};

/** A change on a page of its own, or a release's other changes together on one page at its end. */
export type Page =
	| { type: "change"; change: Change }
	| {
			type: "more";
			/** "More in 0.9.0", or "What changed in 0.9.2" when the release has no other page. */
			title: string;
			/** How many changes it lists. */
			count: number;
			/** New, Changed, Fixed: only the kinds it has. */
			groups: Array<{ kind: ChangeKind; changes: Change[] }>;
	  };

/** A recording or a screenshot, or text written for the window: something a page of its own can show. */
const ownPage = (c: Change): boolean => !!c.media?.length || !!c.lead;

/** A release's pages, in order: each change with a page of its own, then one page with the rest. */
export const pagesOf = (r: Release): Page[] => {
	const pages: Page[] = r.changes.filter(ownPage).map((change) => ({ type: "change", change }));
	const rest = r.changes.filter((c) => !ownPage(c));
	if (!rest.length) return pages;
	const groups = (["New", "Changed", "Fixed"] as const)
		.map((kind) => ({ kind, changes: rest.filter((c) => c.kind === kind) }))
		.filter((g) => g.changes.length);
	const title = pages.length ? `More in ${r.version}` : `What changed in ${r.version}`;
	return [...pages, { type: "more", title, count: rest.length, groups }];
};

/** Every release, newest first. The first is the one installed. */
export const releases = (): Release[] => JSON.parse(DATA) as Release[];

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

/** 2026-12-22 as "22 December 2026", or "22 December". */
export const dateText = (iso: string, year = true): string => {
	const [y, m, d] = iso.split("-").map(Number);
	const day = `${d ?? ""} ${MONTHS[(m ?? 1) - 1] ?? ""}`;
	return year ? `${day} ${y ?? ""}` : day;
};

/** "11 new, 3 changed, 4 fixed". */
export const counts = (r: Release): string =>
	(["New", "Changed", "Fixed"] as const)
		.map((k) => [k, r.changes.filter((c) => c.kind === k).length] as const)
		.filter(([, n]) => n > 0)
		.map(([k, n]) => `${n} ${k.toLowerCase()}`)
		.join(", ");
