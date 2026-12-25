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
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GROUPS, headingAnchor, parseChangelog } from "./release-notes.mjs";

/** First words that keep their capital in the middle of the row's line. */
const PROPER = new Set(["Jet", "Obsidian", "GitHub", "Doubleshift"]);

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Every release, newest first: its version, date, changelog anchor, and its changes as New, Changed, Fixed. */
export function whatsNewData(changelogText, extras) {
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
					if (m.poster && !m.posterBytes)
						throw new Error(
							`whats-new.json: ${v.version} ${key}: ${m.poster} is not measured yet (scripts/whats-new-media.mjs measure ${v.version})`,
						);
					if (!m.file || !m.bytes)
						throw new Error(
							`whats-new.json: ${v.version} ${key}: ${m.file ?? "a file"} is not measured yet (scripts/whats-new-media.mjs measure ${v.version})`,
						);
					return {
						file: m.file,
						kind: m.kind,
						w: m.w,
						h: m.h,
						bytes: m.bytes,
						...(m.poster ? { poster: { file: m.poster, bytes: m.posterBytes } } : {}),
					};
				});
				return {
					kind: g.title,
					name: e.name,
					sentence: capital(e.sentence),
					detail: e.detail,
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
export function whatsNewModule(changelogText, extras, version) {
	const data = whatsNewData(changelogText, extras);
	const current = data.find((r) => r.version === version);
	if (!current) throw new Error(`CHANGELOG.md has no section for ${version}`);
	return `export const DATA = ${JSON.stringify(JSON.stringify(data))};\nexport const HEAD = ${JSON.stringify(rowLine(current))};\n`;
}

/** The files the module is made from, under the repository's root. */
export const SOURCES = ["CHANGELOG.md", "docs/media/whats-new/whats-new.json", "manifest.json"];

/** The module's text, read from the repository at `root`. */
export function whatsNewModuleAt(root) {
	const read = (p) => readFileSync(join(root, p), "utf8");
	return whatsNewModule(
		read("CHANGELOG.md"),
		JSON.parse(read("docs/media/whats-new/whats-new.json")),
		JSON.parse(read("manifest.json")).version,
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
