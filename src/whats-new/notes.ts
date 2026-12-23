/**
 * What's new: the text of every release, from CHANGELOG.md, built into the plugin
 * (scripts/whats-new-data.mjs). It is a string until the window opens, and parsed then.
 */
import { DATA, HEAD } from "whats-new:data";

export { HEAD };

export type ChangeKind = "New" | "Changed" | "Fixed";

/** A recording (an MP4) or a screenshot (a WebP), attached to its release on GitHub. */
export type Media = {
	file: string;
	kind: "rec" | "shot";
	w: number;
	h: number;
	bytes: number;
	/** A recording's still, shown while it downloads and when motion is reduced. */
	poster?: { file: string; bytes: number };
};

export type Change = {
	kind: ChangeKind;
	name: string;
	/** The changelog's sentence, with a capital. */
	sentence: string;
	/** The lines under it in the changelog, or "". */
	detail: string;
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
