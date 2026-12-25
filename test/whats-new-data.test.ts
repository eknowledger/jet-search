import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error The script is plain JavaScript, run by the build too.
import { guideAnchors, rowLine, whatsNewData, whatsNewModule } from "../scripts/whats-new-data.mjs";
// @ts-expect-error The script is plain JavaScript, run by the release workflow too.
import { parseChangelog } from "../scripts/release-notes.mjs";

type Media = { file: string; kind: string; w: number; h: number; bytes: number };
type Change = { kind: string; name: string; sentence: string; detail: string; guide?: string; media?: Media[] };
type Release = { version: string; date: string; anchor: string; changes: Change[] };

const changelog = readFileSync("CHANGELOG.md", "utf8");
const manifest = JSON.parse(readFileSync("manifest.json", "utf8")) as { version: string };
const extras = JSON.parse(readFileSync("docs/media/whats-new/whats-new.json", "utf8")) as Record<
	string,
	Record<string, { guide?: string; media?: Array<Media & { from?: string }> }>
>;
const guide = readFileSync("docs/guide.md", "utf8");

const SAMPLE = `# Changelog

## 2.1.0 - 2030-02-03

### Added
- **Reset button**: puts the inputs back where they started.
  It also clears the \`draft\` field.
- **Share a link**: copies the address with the inputs in it.
- **Dark labels**: labels follow the theme.

### Fixed
- **Readable labels**: labels are the same size on a phone.

## 2.0.1 - 2030-01-02

### Fixed
- **Obsidian menus**: the menu opens where you click.
`;

describe("what's new: the changelog's text for the plugin", () => {
	it("lists every release newest first, with its date, its changelog anchor and its changes in order", () => {
		const data = whatsNewData(SAMPLE, {}) as Release[];
		expect(data.map((r) => [r.version, r.date, r.anchor])).toEqual([
			["2.1.0", "2030-02-03", "210---2030-02-03"],
			["2.0.1", "2030-01-02", "201---2030-01-02"],
		]);
		expect(data[0]?.changes.map((c) => [c.kind, c.name])).toEqual([
			["New", "Reset button"],
			["New", "Share a link"],
			["New", "Dark labels"],
			["Fixed", "Readable labels"],
		]);
	});

	it("starts each sentence with a capital, and keeps the detail lines", () => {
		const [first] = (whatsNewData(SAMPLE, {}) as Release[])[0]?.changes ?? [];
		expect(first?.sentence).toBe("Puts the inputs back where they started.");
		expect(first?.detail).toBe("It also clears the `draft` field.");
	});

	it("adds a change's guide anchor from the extras, keyed by heading and name", () => {
		const data = whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { guide: "share" } } }) as Release[];
		expect(data[0]?.changes.map((c) => c.guide ?? null)).toEqual([null, "share", null, null]);
	});

	it("adds a change's recordings and screenshots, without where they were made from", () => {
		const media = [{ from: "share.webp", file: "share.mp4", kind: "rec", w: 560, h: 362, bytes: 4321 }];
		const data = whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { media } } }) as Release[];
		expect(data[0]?.changes[1]?.media).toEqual([{ file: "share.mp4", kind: "rec", w: 560, h: 362, bytes: 4321 }]);
		expect(data[0]?.changes[0]?.media).toBeUndefined();
	});

	it("carries a recording's poster, its file and size", () => {
		const media = [
			{
				from: "share.webp",
				file: "share.mp4",
				kind: "rec",
				w: 1280,
				h: 800,
				bytes: 4321,
				poster: "share.poster.webp",
				posterBytes: 321,
			},
		];
		const data = whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { media } } }) as Release[];
		expect(data[0]?.changes[1]?.media).toEqual([
			{
				file: "share.mp4",
				kind: "rec",
				w: 1280,
				h: 800,
				bytes: 4321,
				poster: { file: "share.poster.webp", bytes: 321 },
			},
		]);
	});

	it("refuses media the script has not measured yet", () => {
		expect(() =>
			whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { media: [{ file: "share.mp4" }] } } }),
		).toThrow(/2\.1\.0 Added\/Share a link: share\.mp4 is not measured yet/);
	});

	it("refuses a poster the script has not measured yet", () => {
		const media = [{ file: "share.mp4", kind: "rec", w: 1280, h: 800, bytes: 4321, poster: "share.poster.webp" }];
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { media } } })).toThrow(
			/share\.poster\.webp is not measured yet/,
		);
	});

	it("refuses extras for a change the changelog does not have", () => {
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Fixed/Share a link": { guide: "x" } } })).toThrow(
			/2\.1\.0 Fixed\/Share a link/,
		);
		expect(() => whatsNewData(SAMPLE, { "9.0.0": {} })).toThrow(/9\.0\.0/);
	});

	it("gives the same module text every time, so a release can be rebuilt and compared", () => {
		expect(whatsNewModule(SAMPLE, {}, "2.1.0")).toBe(whatsNewModule(SAMPLE, {}, "2.1.0"));
	});

	it("refuses a version the changelog has no section for", () => {
		expect(() => whatsNewModule(SAMPLE, {}, "3.0.0")).toThrow(/3\.0\.0/);
	});
});

describe("what's new: the row's line", () => {
	const data = whatsNewData(SAMPLE, {}) as Release[];

	it("names the first two changes of the first group, the second in lower case, and counts the rest of it", () => {
		expect(rowLine(data[0])).toEqual({ version: "Jet 2.1", line: "Reset button, share a link, and 1 more" });
	});

	it("names one change alone, and keeps a proper name's capital", () => {
		expect(rowLine(data[1])).toEqual({ version: "Jet 2.0.1", line: "Obsidian menus" });
	});

	it("joins exactly two with and", () => {
		const two = whatsNewData(SAMPLE.replace(/- \*\*Dark labels.*\n/, ""), {}) as Release[];
		expect(rowLine(two[0]).line).toBe("Reset button and share a link");
	});

	it("reads well for every release in the changelog", () => {
		expect(
			(whatsNewData(changelog, extras) as Release[]).map((r) => {
				const l = rowLine(r);
				return `${l.version} · ${l.line}`;
			}),
		).toMatchInlineSnapshot(`
			[
			  "Jet 0.9.2 · Double Shift with Doubleshift",
			  "Jet 0.9.1 · Plugin directory checks",
			  "Jet 0.9 · Files, the page itself in the preview, and 9 more",
			  "Jet 0.8 · Report issue, open on GitHub, and 2 more",
			  "Jet 0.7.1 · Same build every time",
			  "Jet 0.7 · Words in order, Jet on mobile, and 2 more",
			  "Jet 0.6 · Answers, words and meaning together, and 4 more",
			  "Jet 0.5 · Search by meaning",
			  "Jet 0.4 · Action panel and Obsidian search hand-off",
			  "Jet 0.3 · Scopes, filters, and 2 more",
			  "Jet 0.2 · Search as you type, names first, and 4 more",
			  "Jet 0.1 · Search engine, background worker, and 1 more",
			]
		`);
	});
});

describe("what's new: the real changelog", () => {
	it("has every change's extras pointing at a change that exists", () => {
		expect(() => whatsNewData(changelog, extras)).not.toThrow();
	});

	it("points every guide link at a heading of the guide", () => {
		const anchors = new Set(guideAnchors(guide) as string[]);
		for (const [version, changes] of Object.entries(extras))
			for (const [key, x] of Object.entries(changes))
				if (x.guide) expect(anchors.has(x.guide), `${version} ${key}: #${x.guide}`).toBe(true);
	});

	it("has every recording, poster and still it names, at the size it says, each in one release only, and no other file", () => {
		const named = new Set<string>();
		// One folder holds every release's files, so a name in two releases would be one file for both.
		const releaseOf = new Map<string, string>();
		const once = (file: string, version: string) => {
			expect(releaseOf.get(file) ?? version, `${file} is named in ${version} and ${releaseOf.get(file)}`).toBe(
				version,
			);
			releaseOf.set(file, version);
		};
		for (const [version, changes] of Object.entries(extras))
			for (const [key, x] of Object.entries(changes))
				for (const m of (x.media ?? []) as Array<Media & { poster?: string; posterBytes?: number }>) {
					named.add(m.file);
					once(m.file, version);
					const where = `${version} ${key}: ${m.file}`;
					expect(existsSync(`docs/media/whats-new/${m.file}`), `${where} is missing`).toBe(true);
					expect(statSync(`docs/media/whats-new/${m.file}`).size, where).toBe(m.bytes);
					expect(m.file.endsWith(m.kind === "rec" ? ".mp4" : ".webp"), where).toBe(true);
					expect([m.w, m.h], where).toEqual([1280, 800]);
					if (m.kind !== "rec") continue;
					expect(m.poster, where).toBe(m.file.replace(/\.mp4$/, ".poster.webp"));
					named.add(m.poster as string);
					once(m.poster as string, version);
					expect(existsSync(`docs/media/whats-new/${m.poster}`), `${where}: ${m.poster} is missing`).toBe(
						true,
					);
					expect(statSync(`docs/media/whats-new/${m.poster}`).size, where).toBe(m.posterBytes);
				}
		expect(named.size).toBeGreaterThan(30);
		const files = readdirSync("docs/media/whats-new").filter((f) => f !== "whats-new.json");
		expect(files.filter((f) => !named.has(f))).toEqual([]);
	});

	it("keeps the text it adds to main.js under 32 KB", () => {
		const text = whatsNewModule(changelog, extras, manifest.version) as string;
		expect(text.length).toBeLessThan(32 * 1024);
	});

	it("carries every entry the changelog has", () => {
		const entries = (parseChangelog(changelog) as { groups: Record<string, unknown[]> }[]).reduce(
			(n, v) => n + Object.values(v.groups).flat().length,
			0,
		);
		const changes = (whatsNewData(changelog, extras) as Release[]).reduce((n, r) => n + r.changes.length, 0);
		expect(changes).toBe(entries);
	});
});

describe("what's new: the guide's anchors", () => {
	it("are GitHub's: lower case, punctuation dropped, spaces as hyphens, a repeat numbered", () => {
		expect(
			guideAnchors("## Open and close\n### Turn it on\n### `in:` and `@`\n### Did you mean…?\n### Turn it on\n"),
		).toEqual(["open-and-close", "turn-it-on", "in-and-", "did-you-mean", "turn-it-on-1"]);
	});
});
