/**
 * What's new in the plugin: the text of every release, read from CHANGELOG.md when the plugin is built,
 * and the line the window's row shows for the version being built.
 *
 * The build (esbuild.config.mjs) and the tests (vitest.config.mts) load it as the module `whats-new:data`:
 *
 *   export const DATA = "<every release as JSON>";   parsed only when What's new opens
 *   export const HEAD = { version: "Jet 0.10", line: "Pins, a wrong first letter, and 5 more" };
 *
 * docs/media/whats-new/whats-new.json adds to a change what the changelog does not say: the guide section it
 * links to, and its recordings, their posters and its stills (measured by scripts/whats-new-media.mjs, downloaded from the repository). Its keys are a version, then "Heading/Name" (one release can have the same name under two headings).
 *
 * A change with its own page has its text written for the window: `lead`, one sentence, and `points`, each a bold
 * name and what it does (2 to 4, or 1 or 2 for a fix); the changelog's sentence and detail stay for the list of a
 * release's other changes. A page with a recording or a screenshot needs them, and the build stops on another shape.
 *
 * A still has up to five `parts` the window lets you point at, each a `box` (left, top, width and height, as
 * fractions of the still) measured by the maintainers' screenshot tool. A still with `ref` is shot from one of
 * docs/reference.md's annotated images, without its numbers: a part names a `row` of the table under that image,
 * whose words are read here so they are written once (or carries its own `text`). Another still's part carries
 * its own `title` and `text`. The build stops on a part in another shape, on an image with no such table, and on a
 * table whose length is not the `n` measured with the still.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GROUPS, headingAnchor, parseChangelog } from "./release-notes.mjs";

/** First words that keep their capital in the middle of the row's line. */
const PROPER = new Set(["Jet", "Obsidian", "GitHub", "Doubleshift"]);

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** A table cell as plain text: links as their words, bold and italics as text, `code` kept for the window. */
const plain = (cell) =>
	cell
		.split("`")
		.map((part, i) =>
			i % 2
				? part
				: part
						.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
						.replace(/\*\*([^*]+)\*\*/g, "$1")
						.replace(/\*([^*\s][^*]*?)\*/g, "$1"),
		)
		.join("`")
		.trim();

/** A table row's cells, an escaped `\|` read as a bar. */
const cells = (line) =>
	line
		.split(/(?<!\\)\|/)
		.slice(1, -1)
		.map((c) => c.replaceAll("\\|", "|"));

/**
 * The numbered table under an image of the reference (`| # | Part | What it does |`, any other column, such as a
 * settings table's Default, left out): each row's part and what it does. Null when the image is not there or has
 * no such table under it.
 */
export function legendOf(reference, file) {
	const lines = reference.split("\n");
	const at = lines.findIndex((l) => l.includes(`](media/${file})`));
	if (at < 0) return null;
	let i = at + 1;
	while (i < lines.length && !lines[i].trim()) i++;
	const head = cells(lines[i] ?? "").map((c) => c.trim());
	const what = head.indexOf("What it does");
	if (head[0] !== "#" || what < 2 || !/^\|[\s|:-]+$/.test(lines[i + 1] ?? "")) return null;
	const out = [];
	for (i += 2; i < lines.length && lines[i].startsWith("|"); i++) {
		const row = cells(lines[i]);
		out.push({ part: plain(row[1] ?? ""), what: plain(row[what] ?? "") });
	}
	return out.length ? out : null;
}

/** At most this many parts on a still: more and none of them reads. */
export const MAX_PARTS = 5;

/** A still's parts, each its name, its words and its box; `where` names the still in an error. */
function partsOf(m, legend, where) {
	if (m.parts === undefined && !m.ref) return null;
	const parts = m.parts ?? [];
	if (!Array.isArray(parts) || !parts.length) throw new Error(`whats-new.json: ${where}: ${m.file} has no parts`);
	if (parts.length > MAX_PARTS)
		throw new Error(`whats-new.json: ${where}: ${m.file} has ${parts.length} parts; at most ${MAX_PARTS}`);
	const rows = new Set();
	return parts.map((p, i) => {
		const at = `whats-new.json: ${where}: ${m.file} part ${i + 1}`;
		if (!p || typeof p !== "object") throw new Error(`${at}: a name and its words, or a row of the reference's table`);
		if (p.text !== undefined && (typeof p.text !== "string" || !p.text.trim()))
			throw new Error(`${at}: its text is words`);
		const b = p.box;
		const inside =
			Array.isArray(b) &&
			b.length === 4 &&
			b.every((x) => typeof x === "number" && x >= 0 && x <= 1) &&
			b[2] > 0 &&
			b[3] > 0 &&
			b[0] + b[2] <= 1 + 1e-9 &&
			b[1] + b[3] <= 1 + 1e-9;
		if (!inside) throw new Error(`${at}: its box is not inside the still`);
		if (legend && p.row !== undefined) {
			const row = legend[p.row - 1];
			if (!Number.isInteger(p.row) || !row)
				throw new Error(`${at}: row ${p.row}, which the table under ${m.ref} does not have`);
			if (rows.has(p.row)) throw new Error(`${at}: row ${p.row} is named twice`);
			rows.add(p.row);
			return { part: row.part, what: p.text ?? row.what, box: b };
		}
		if (legend || typeof p.title !== "string" || typeof p.text !== "string" || !p.title || !p.text)
			throw new Error(`${at}: a name and its words, or a row of the reference's table`);
		return { part: p.title, what: p.text, box: b };
	});
}

/** The longest lead, and the longest point. */
const LEAD = 140;
const POINT = 160;

/** A change's written lead and points, checked; null when it has none. */
function textOf(x, kind, where) {
	if (x.lead === undefined && x.points === undefined) return null;
	const at = `whats-new.json: ${where}`;
	// One sentence: no full stop, question or exclamation mark followed by a new sentence ("e.g. a" is fine).
	const one = typeof x.lead === "string" && x.lead.endsWith(".") && !/[.!?]\s+\p{Lu}/u.test(x.lead);
	if (!one || x.lead.length > LEAD)
		throw new Error(`${at}: its lead is one sentence, under ${LEAD} characters, ending in a full stop`);
	const [lo, hi] = kind === "Fixed" ? [1, 2] : [2, 4];
	const points = x.points;
	if (!Array.isArray(points) || points.length < lo || points.length > hi)
		throw new Error(`${at}: 2 to 4 points for a new or changed change, 1 or 2 for a fix`);
	points.forEach((p, i) => {
		if (typeof p !== "string" || !/^\*\*[^*`]+\*\* \S/.test(p))
			throw new Error(`${at}: point ${i + 1}: starts with its bold name, with no code in it, then its words`);
		if (p.length > POINT) throw new Error(`${at}: point ${i + 1}: is ${p.length} characters; under ${POINT}`);
	});
	return { lead: x.lead, points };
}

/** Every release, newest first: its version, date, changelog anchor, and its changes as New, Changed, Fixed. */
export function whatsNewData(changelogText, extras, reference = "") {
	const versions = parseChangelog(changelogText);
	for (const [version, changes] of Object.entries(extras)) {
		const v = versions.find((x) => x.version === version);
		if (!v) throw new Error(`whats-new.json names ${version}, which CHANGELOG.md does not have`);
		for (const key of Object.keys(changes)) {
			const [heading, ...rest] = key.split("/");
			const name = rest.join("/");
			if (!(v.groups[heading] ?? []).some((e) => e.name === name))
				throw new Error(`whats-new.json names ${version} ${key}, which CHANGELOG.md does not have`);
		}
	}
	return versions.map((v) => ({
		version: v.version,
		date: v.date,
		anchor: headingAnchor(v.version, v.date),
		changes: GROUPS.flatMap((g) =>
			(v.groups[g.heading] ?? []).map((e) => {
				const key = `${g.heading}/${e.name}`;
				const x = extras[v.version]?.[key] ?? {};
				const media = (x.media ?? []).map((m) => {
					if (m.poster && (!m.posterBytes || !m.posterSha256))
						throw new Error(
							`whats-new.json: ${v.version} ${key}: ${m.poster} is not measured yet (scripts/whats-new-media.mjs measure ${v.version})`,
						);
					if (!m.file || !m.bytes || !m.sha256)
						throw new Error(
							`whats-new.json: ${v.version} ${key}: ${m.file ?? "a file"} is not measured yet (scripts/whats-new-media.mjs measure ${v.version})`,
						);
					const legend = m.ref ? legendOf(reference, m.ref) : null;
					if (m.ref && !legend)
						throw new Error(
							`whats-new.json: ${v.version} ${key}: docs/reference.md has no numbered table under ${m.ref}`,
						);
					// The still on the release is frozen; the list is read again at every build. The count measured
					// with the still keeps the two from drifting apart.
					if (legend && !m.n)
						throw new Error(
							`whats-new.json: ${v.version} ${key}: ${m.file} is not measured yet (scripts/whats-new-media.mjs measure ${v.version})`,
						);
					if (legend && legend.length !== m.n)
						throw new Error(
							`whats-new.json: ${v.version} ${key}: docs/reference.md lists ${legend.length} parts under ${m.ref}, and the still was measured with ${m.n} (shoot the still again, then scripts/whats-new-media.mjs measure ${v.version})`,
						);
					if (m.kind !== "shot" && m.parts !== undefined)
						throw new Error(`whats-new.json: ${v.version} ${key}: ${m.file}: only a still has parts`);
					const parts = m.kind === "shot" ? partsOf(m, legend, `${v.version} ${key}`) : null;
					return {
						file: m.file,
						kind: m.kind,
						w: m.w,
						h: m.h,
						bytes: m.bytes,
						sha256: m.sha256,
						...(m.poster ? { poster: { file: m.poster, bytes: m.posterBytes, sha256: m.posterSha256 } } : {}),
						...(parts ? { parts } : {}),
					};
				});
				const text = textOf(x, g.title, `${v.version} ${key}`);
				if (media.length && !text)
					throw new Error(
						`whats-new.json: ${v.version} ${key}: a page with a recording or a screenshot needs its lead and points`,
					);
				return {
					kind: g.title,
					name: e.name,
					sentence: capital(e.sentence),
					detail: e.detail,
					...(text ?? {}),
					...(x.guide ? { guide: x.guide } : {}),
					...(media.length ? { media } : {}),
				};
			}),
		),
	}));
}

/** The row's words for a release: "Jet 0.10" and its first changes, "Pins, a wrong first letter, and 5 more". */
export function rowLine(release) {
	const kind = release.changes[0]?.kind;
	const names = release.changes.filter((c) => c.kind === kind).map((c) => c.name);
	const later = (n) => (PROPER.has(n.split(" ")[0]) ? n : n.charAt(0).toLowerCase() + n.slice(1));
	const [a = "", b] = names;
	const more = names.length - 2;
	const line = b === undefined ? a : more > 0 ? `${a}, ${later(b)}, and ${more} more` : `${a} and ${later(b)}`;
	return { version: `Jet ${release.version.replace(/\.0$/, "")}`, line };
}

/** The module's text for a build of `version`. */
export function whatsNewModule(changelogText, extras, version, reference = "") {
	const data = whatsNewData(changelogText, extras, reference);
	const current = data.find((r) => r.version === version);
	if (!current) throw new Error(`CHANGELOG.md has no section for ${version}`);
	return `export const DATA = ${JSON.stringify(JSON.stringify(data))};\nexport const HEAD = ${JSON.stringify(rowLine(current))};\n`;
}

/** The files the module is made from, under the repository's root. */
export const SOURCES = ["CHANGELOG.md", "docs/media/whats-new/whats-new.json", "docs/reference.md", "manifest.json"];

/** The module's text, read from the repository at `root`. */
export function whatsNewModuleAt(root) {
	const read = (p) => readFileSync(join(root, p), "utf8");
	return whatsNewModule(
		read("CHANGELOG.md"),
		JSON.parse(read("docs/media/whats-new/whats-new.json")),
		JSON.parse(read("manifest.json")).version,
		read("docs/reference.md"),
	);
}

/** GitHub's anchors for the headings of a Markdown file, in order; a repeated one gets -1, -2. */
export function guideAnchors(markdown) {
	const seen = new Map();
	const out = [];
	for (const line of markdown.split("\n")) {
		const m = /^#{1,6} (.+)$/.exec(line);
		if (!m) continue;
		const slug = m[1]
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\s_-]/gu, "")
			.replace(/\s/g, "-");
		const n = seen.get(slug) ?? 0;
		seen.set(slug, n + 1);
		out.push(n ? `${slug}-${n}` : slug);
	}
	return out;
}
