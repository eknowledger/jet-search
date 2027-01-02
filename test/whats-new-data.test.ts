import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error The script is plain JavaScript, run by the build too.
import { guideAnchors, rowLine, whatsNewData, whatsNewModule } from "../scripts/whats-new-data.mjs";
// @ts-expect-error The script is plain JavaScript, run by the release workflow too.
import { parseChangelog } from "../scripts/release-notes.mjs";

type Media = {
	file: string;
	kind: string;
	w: number;
	h: number;
	bytes: number;
	sha256: string;
	ref?: string;
	parts?: Array<{ part: string; what: string; box: number[] }>;
};
type Change = {
	kind: string;
	name: string;
	sentence: string;
	detail: string;
	lead?: string;
	points?: string[];
	guide?: string;
	media?: Media[];
};
type Release = { version: string; date: string; anchor: string; changes: Change[] };

const changelog = readFileSync("CHANGELOG.md", "utf8");
const manifest = JSON.parse(readFileSync("manifest.json", "utf8")) as { version: string };
const extras = JSON.parse(readFileSync("docs/media/whats-new/whats-new.json", "utf8")) as Record<
	string,
	Record<string, { guide?: string; lead?: string; points?: string[]; media?: Array<Media & { from?: string }> }>
>;
const guide = readFileSync("docs/guide.md", "utf8");
const reference = readFileSync("docs/reference.md", "utf8");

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

/** A page's written text, for the extras of a change with media. */
const T = { lead: "Puts the inputs back.", points: ["**Reset:** clears the inputs.", "**R:** does the same."] };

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
		const media = [
			{ from: "share.webp", file: "share.mp4", kind: "rec", w: 560, h: 362, bytes: 4321, sha256: "h4321" },
		];
		const data = whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { ...T, media } } }) as Release[];
		expect(data[0]?.changes[1]?.media).toEqual([
			{ file: "share.mp4", kind: "rec", w: 560, h: 362, bytes: 4321, sha256: "h4321" },
		]);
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
				sha256: "h4321",
				poster: "share.poster.webp",
				posterBytes: 321,
				posterSha256: "h321",
			},
		];
		const data = whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { ...T, media } } }) as Release[];
		expect(data[0]?.changes[1]?.media).toEqual([
			{
				file: "share.mp4",
				kind: "rec",
				w: 1280,
				h: 800,
				bytes: 4321,
				sha256: "h4321",
				poster: { file: "share.poster.webp", bytes: 321, sha256: "h321" },
			},
		]);
	});

	it("refuses media the script has not measured yet", () => {
		expect(() =>
			whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { ...T, media: [{ file: "share.mp4" }] } } }),
		).toThrow(/2\.1\.0 Added\/Share a link: share\.mp4 is not measured yet/);
	});

	it("refuses media measured before the manifest recorded each file's SHA-256", () => {
		const media = [{ file: "share.mp4", kind: "rec", w: 1280, h: 800, bytes: 4321 }];
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { ...T, media } } })).toThrow(
			/share\.mp4 is not measured yet/,
		);
		const poster = [{ ...media[0], sha256: "h4321", poster: "share.poster.webp", posterBytes: 321 }];
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { ...T, media: poster } } })).toThrow(
			/share\.poster\.webp is not measured yet/,
		);
	});

	it("refuses a poster the script has not measured yet", () => {
		const media = [
			{
				file: "share.mp4",
				kind: "rec",
				w: 1280,
				h: 800,
				bytes: 4321,
				sha256: "h4321",
				poster: "share.poster.webp",
			},
		];
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Added/Share a link": { ...T, media } } })).toThrow(
			/share\.poster\.webp is not measured yet/,
		);
	});

	it("refuses extras for a change the changelog does not have", () => {
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Fixed/Share a link": { guide: "x" } } })).toThrow(
			/2\.1\.0 Fixed\/Share a link/,
		);
		expect(() => whatsNewData(SAMPLE, { "9.0.0": {} })).toThrow(/9\.0\.0/);
	});

	it("gives a still's parts the words of their rows in the table under its image in the reference, as text", () => {
		const ref = `## Reset

![The reset button](media/ref-reset.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Reset** | Puts the inputs back; **R** does the same. |
| 2 | **Draft** | Kept as \`draft\`, see [Drafts](#drafts) and *the list*. |

![Another](media/ref-other.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Labels** | Their size. | Small |
`;
		const media = [
			{
				file: "reset.still.webp",
				ref: "ref-reset.webp",
				kind: "shot",
				w: 1120,
				h: 700,
				bytes: 99,
				sha256: "h99",
				n: 2,
				parts: [
					{ row: 2, box: [0.5, 0.1, 0.25, 0.2] },
					{ row: 1, box: [0, 0, 0.1, 0.1], text: "Puts the inputs back." },
				],
			},
		];
		const other = [
			{
				file: "other.still.webp",
				ref: "ref-other.webp",
				kind: "shot",
				w: 1120,
				h: 700,
				bytes: 9,
				sha256: "h9",
				n: 1,
				parts: [{ row: 1, box: [0.2, 0.2, 0.6, 0.6] }],
			},
		];
		const data = whatsNewData(
			SAMPLE,
			{ "2.1.0": { "Added/Reset button": { ...T, media }, "Added/Share a link": { ...T, media: other } } },
			ref,
		) as Release[];
		// In the order the still lists them, numbered from 1 there; a part's own text in place of its row's.
		expect(data[0]?.changes[0]?.media).toEqual([
			{
				file: "reset.still.webp",
				kind: "shot",
				w: 1120,
				h: 700,
				bytes: 99,
				sha256: "h99",
				parts: [
					{ part: "Draft", what: "Kept as `draft`, see Drafts and the list.", box: [0.5, 0.1, 0.25, 0.2] },
					{ part: "Reset", what: "Puts the inputs back.", box: [0, 0, 0.1, 0.1] },
				],
			},
		]);
		// A settings table's default is left out.
		expect(data[0]?.changes[1]?.media?.[0]?.parts).toEqual([
			{ part: "Labels", what: "Their size.", box: [0.2, 0.2, 0.6, 0.6] },
		]);
	});

	it("reads what a part does from the column so named, wherever the table puts it, and a \\| as a bar", () => {
		const ref = `![Keys](media/ref-keys.webp)

| # | Key | Default | What it does |
|---|---|---|---|
| 1 | **Open** | ↵ | Opens the note; \\| splits a pane. |
`;
		const media = [
			{
				file: "keys.still.webp",
				ref: "ref-keys.webp",
				kind: "shot",
				w: 1120,
				h: 700,
				bytes: 9,
				sha256: "h9",
				n: 1,
				parts: [{ row: 1, box: [0, 0, 1, 1] }],
			},
		];
		const data = whatsNewData(SAMPLE, { "2.1.0": { "Added/Reset button": { ...T, media } } }, ref) as Release[];
		expect(data[0]?.changes[0]?.media?.[0]?.parts).toEqual([
			{ part: "Open", what: "Opens the note; | splits a pane.", box: [0, 0, 1, 1] },
		]);
		const none = "![Keys](media/ref-keys.webp)\n\n| # | Key | Default |\n|---|---|---|\n| 1 | Open | ↵ |\n";
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Added/Reset button": { ...T, media } } }, none)).toThrow(
			/no numbered table under ref-keys\.webp/,
		);
	});

	it("refuses a still with no part, more than five, a box outside it, or a row its table does not have", () => {
		const ref =
			"![Reset](media/ref-reset.webp)\n\n| # | Part | What it does |\n|---|---|---|\n| 1 | A | a |\n| 2 | B | b |\n";
		const still = {
			file: "reset.still.webp",
			ref: "ref-reset.webp",
			kind: "shot",
			w: 1120,
			h: 700,
			bytes: 9,
			sha256: "h9",
			n: 2,
		};
		const run = (parts: unknown) =>
			whatsNewData(SAMPLE, { "2.1.0": { "Added/Reset button": { ...T, media: [{ ...still, parts }] } } }, ref);
		const box = [0.1, 0.1, 0.2, 0.2];
		expect(() => run([{ row: 1, box }])).not.toThrow();
		expect(() => run(undefined)).toThrow(/2\.1\.0 Added\/Reset button: reset\.still\.webp has no parts/);
		expect(() => run([])).toThrow(/has no parts/);
		expect(() => run(Array.from({ length: 6 }, () => ({ row: 1, box })))).toThrow(/6 parts; at most 5/);
		expect(() => run([{ row: 3, box }])).toThrow(
			/part 1: row 3, which the table under ref-reset\.webp does not have/,
		);
		expect(() => run([{ row: 1, box: [0.9, 0, 0.2, 0.1] }])).toThrow(/part 1: its box is not inside the still/);
		expect(() => run([{ row: 1, box: [0, -0.1, 0.2, 0.1] }])).toThrow(/its box is not inside/);
		expect(() => run([{ row: 1, box: [0, 0, 0, 0.1] }])).toThrow(/its box is not inside/);
		expect(() => run([{ row: 1 }])).toThrow(/its box is not inside/);
		expect(() =>
			run([
				{ row: 1, box },
				{ row: 1, box },
			]),
		).toThrow(/part 2: row 1 is named twice/);
		expect(() => run([{ row: 1, box, text: "" }])).toThrow(/part 1: its text is words/);
		expect(() => run([{ row: 1, box, text: 3 }])).toThrow(/its text is words/);
		expect(() => run([null])).toThrow(/part 1: a name and its words, or a row/);
	});

	it("takes a part of its own on a still that is not from the reference: a name and its words", () => {
		const still = { file: "own.webp", kind: "shot", w: 1120, h: 700, bytes: 9, sha256: "h9" };
		const run = (parts: unknown) =>
			whatsNewData(SAMPLE, {
				"2.1.0": { "Added/Reset button": { ...T, media: [{ ...still, parts }] } },
			}) as Release[];
		const box = [0.1, 0.1, 0.2, 0.2];
		expect(run([{ title: "The button", text: "Puts the inputs back.", box }])[0]?.changes[0]?.media?.[0]).toEqual({
			...still,
			parts: [{ part: "The button", what: "Puts the inputs back.", box }],
		});
		expect(() => run([{ title: "The button", box }])).toThrow(/part 1: a name and its words, or a row/);
		expect(() => run([{ row: 1, box }])).toThrow(/part 1: a name and its words, or a row/);
		// Parts belong to a still: on a recording they would be lost, so the build stops.
		const rec = {
			file: "own.mp4",
			kind: "rec",
			w: 1280,
			h: 800,
			bytes: 9,
			sha256: "h9",
			poster: "own.poster.webp",
			posterBytes: 2,
			posterSha256: "h2",
		};
		expect(() =>
			whatsNewData(SAMPLE, { "2.1.0": { "Added/Reset button": { ...T, media: [{ ...rec, parts: [] }] } } }),
		).toThrow(/own\.mp4: only a still has parts/);
		// A still with no parts is a plain picture.
		expect(run(undefined)[0]?.changes[0]?.media?.[0]).toEqual(still);
	});

	it("gives a change its written lead and points, and refuses them in another shape", () => {
		const run = (x: object) =>
			whatsNewData(SAMPLE, { "2.1.0": { "Added/Reset button": x, "Fixed/Readable labels": {} } });
		const ok = {
			lead: "Puts the inputs back where they started.",
			points: ["**Reset:** clears `draft`.", "**R:** does the same."],
		};
		const c = (run(ok) as Release[])[0]?.changes[0];
		expect([c?.lead, c?.points]).toEqual([ok.lead, ok.points]);
		expect(() => run({ ...ok, lead: "No full stop" })).toThrow(
			/2\.1\.0 Added\/Reset button: its lead is one sentence/,
		);
		expect(() => run({ ...ok, lead: `${"x".repeat(140)}.` })).toThrow(/its lead is one sentence/);
		expect(() => run({ ...ok, lead: "Puts them back. Then it saves." })).toThrow(/its lead is one sentence/);
		expect(() => run({ ...ok, lead: "Puts the inputs, e.g. a draft, back." })).not.toThrow();
		expect(() => run({ ...ok, points: ["**One:** only."] })).toThrow(
			/2 to 4 points for a new or changed change, 1 or 2 for a fix/,
		);
		expect(() => run({ ...ok, points: Array(5).fill("**A:** b.") })).toThrow(/2 to 4 points/);
		expect(() => run({ ...ok, points: ["Starts plain.", "**B:** b."] })).toThrow(
			/point 1: starts with its bold name/,
		);
		expect(() => run({ ...ok, points: ["**Use `x`:** b.", "**B:** b."] })).toThrow(
			/point 1: starts with its bold name/,
		);
		expect(() => run({ ...ok, points: [`**A:** ${"b".repeat(160)}.`, "**B:** b."] })).toThrow(
			/point 1: .*under 160/,
		);
		expect(() => run({ lead: ok.lead })).toThrow(/2 to 4 points/);
		expect(() => run({ points: ok.points })).toThrow(/its lead is one sentence/);
		const fix = whatsNewData(SAMPLE, {
			"2.1.0": {
				"Fixed/Readable labels": {
					lead: "Labels read the same everywhere.",
					points: ["**Phones:** same size."],
				},
			},
		}) as Release[];
		expect(fix[0]?.changes[3]?.points).toEqual(["**Phones:** same size."]);
	});

	it("refuses a recording or a screenshot on a change with no written lead", () => {
		const media = [
			{
				file: "reset.mp4",
				kind: "rec",
				w: 1280,
				h: 800,
				bytes: 9,
				sha256: "h9",
				poster: "reset.poster.webp",
				posterBytes: 2,
				posterSha256: "h2",
			},
		];
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Added/Reset button": { media } } })).toThrow(
			/2\.1\.0 Added\/Reset button: a page with a recording or a screenshot needs its lead and points/,
		);
	});

	it("refuses a still whose numbered list has another length than the one measured with it", () => {
		const ref =
			"![Reset](media/ref-reset.webp)\n\n| # | Part | What it does |\n|---|---|---|\n| 1 | A | a |\n| 2 | B | b |\n";
		const still = {
			file: "reset.still.webp",
			ref: "ref-reset.webp",
			kind: "shot",
			w: 1120,
			h: 700,
			bytes: 99,
			sha256: "h99",
			parts: [{ row: 1, box: [0, 0, 0.5, 0.5] }],
		};
		const extras = (n: number) => ({ "2.1.0": { "Added/Reset button": { ...T, media: [{ ...still, n }] } } });
		expect(() => whatsNewData(SAMPLE, extras(2), ref)).not.toThrow();
		expect(() => whatsNewData(SAMPLE, extras(3), ref)).toThrow(
			/2\.1\.0 Added\/Reset button: docs\/reference\.md lists 2 parts under ref-reset\.webp, and the still was measured with 3/,
		);
	});

	it("refuses a still from the reference whose numbered list was not counted when it was measured", () => {
		const ref = "![Reset](media/ref-reset.webp)\n\n| # | Part | What it does |\n|---|---|---|\n| 1 | A | a |\n";
		const media = [
			{ file: "ref-reset.webp", ref: "ref-reset.webp", kind: "shot", w: 1120, h: 700, bytes: 99, sha256: "h99" },
		];
		expect(() => whatsNewData(SAMPLE, { "2.1.0": { "Added/Reset button": { ...T, media } } }, ref)).toThrow(
			/ref-reset\.webp is not measured yet/,
		);
	});

	it("refuses a still whose image has no numbered list in the reference", () => {
		const media = [
			{
				file: "ref-reset.webp",
				ref: "ref-reset.webp",
				kind: "shot",
				w: 1120,
				h: 700,
				bytes: 99,
				sha256: "h99",
				n: 1,
			},
		];
		const extras = { "2.1.0": { "Added/Reset button": { ...T, media } } };
		expect(() => whatsNewData(SAMPLE, extras, "![x](media/ref-other.webp)\n")).toThrow(
			/2\.1\.0 Added\/Reset button: docs\/reference\.md has no numbered table under ref-reset\.webp/,
		);
		expect(() => whatsNewData(SAMPLE, extras, "![x](media/ref-reset.webp)\n\nSome text.\n")).toThrow(
			/no numbered table under ref-reset\.webp/,
		);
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
			(whatsNewData(changelog, extras, reference) as Release[]).map((r) => {
				const l = rowLine(r);
				return `${l.version} · ${l.line}`;
			}),
		).toMatchInlineSnapshot(`
			[
			  "Jet 0.10.2 · A full-screen window on phones, a search icon in the navigation bar, and 4 more",
			  "Jet 0.10.1 · Folders left out stay out, the selection starts on the first result, and 3 more",
			  "Jet 0.10 · Filters you can see and edit, search for this or that, and 9 more",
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
		expect(() => whatsNewData(changelog, extras, reference)).not.toThrow();
	});

	it("points every guide link at a heading of the guide", () => {
		const anchors = new Set(guideAnchors(guide) as string[]);
		for (const [version, changes] of Object.entries(extras))
			for (const [key, x] of Object.entries(changes))
				if (x.guide) expect(anchors.has(x.guide), `${version} ${key}: #${x.guide}`).toBe(true);
	});

	it("has 1 to 5 parts on every still, each named from the reference's table, and a lead and points on every page with media", () => {
		const data = whatsNewData(changelog, extras, reference) as Release[];
		const stills = data.flatMap((r) =>
			r.changes.flatMap((c) =>
				(c.media ?? []).filter((m) => m.kind === "shot").map((m) => [r.version, c.name, m]),
			),
		) as Array<[string, string, Media]>;
		expect(stills.map(([v, n, m]) => `${v} ${n}: ${m.file}`)).toEqual([
			"0.9.0 Files in the window: files.still.webp",
			"0.9.0 Settings → Meaning: settings-meaning.still.webp",
			"0.8.0 Explain: explain.still.webp",
			"0.7.0 Jet on mobile: narrow.still.webp",
			"0.6.0 Choose your keys: settings-keys.still.webp",
			"0.4.0 Action panel: actions.still.webp",
			"0.3.0 Filters: filters-bar.still.webp",
			"0.2.0 Settings page: settings-open.still.webp",
		]);
		for (const [v, n, m] of stills) {
			expect(m.parts?.length, `${v} ${n}`).toBeGreaterThanOrEqual(1);
			expect(m.parts?.length, `${v} ${n}`).toBeLessThanOrEqual(5);
		}
		const text = JSON.stringify(stills.map(([, , m]) => m.parts));
		expect(text).not.toMatch(/\*\*|\]\(#/);
		for (const r of data)
			for (const c of r.changes)
				if (c.media?.length)
					expect([!!c.lead, (c.points?.length ?? 0) > 0], `${r.version} ${c.name}`).toEqual([true, true]);
	});

	it("has every recording, poster and still it names, at the size and SHA-256 it says, each in one release only, and no other file", () => {
		const sha = (file: string) =>
			createHash("sha256")
				.update(readFileSync(`docs/media/whats-new/${file}`))
				.digest("hex");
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
				for (const m of (x.media ?? []) as Array<
					Media & { poster?: string; posterBytes?: number; posterSha256?: string }
				>) {
					named.add(m.file);
					once(m.file, version);
					const where = `${version} ${key}: ${m.file}`;
					expect(existsSync(`docs/media/whats-new/${m.file}`), `${where} is missing`).toBe(true);
					expect(statSync(`docs/media/whats-new/${m.file}`).size, where).toBe(m.bytes);
					expect(sha(m.file), where).toBe(m.sha256);
					expect(m.file.endsWith(m.kind === "rec" ? ".mp4" : ".webp"), where).toBe(true);
					if (m.kind !== "rec") {
						// A reference image's scene shot again without its numbers, named for it, 1280 px wide.
						expect(`ref-${m.file.replace(/\.still\.webp$/, ".webp")}`, where).toBe(m.ref);
						expect(m.w, where).toBe(1280);
						expect(m.h, where).toBeGreaterThan(0);
						continue;
					}
					expect([m.w, m.h], where).toEqual([1280, 800]);
					expect(m.poster, where).toBe(m.file.replace(/\.mp4$/, ".poster.webp"));
					named.add(m.poster as string);
					once(m.poster as string, version);
					expect(existsSync(`docs/media/whats-new/${m.poster}`), `${where}: ${m.poster} is missing`).toBe(
						true,
					);
					expect(statSync(`docs/media/whats-new/${m.poster}`).size, where).toBe(m.posterBytes);
					expect(sha(m.poster as string), where).toBe(m.posterSha256);
				}
		expect(named.size).toBeGreaterThan(30);
		const files = readdirSync("docs/media/whats-new").filter((f) => f !== "whats-new.json");
		expect(files.filter((f) => !named.has(f))).toEqual([]);
	});

	it("keeps the text it adds to main.js under 80 KB, the pages' own text and the stills' parts with it", () => {
		const text = whatsNewModule(changelog, extras, manifest.version, reference) as string;
		expect(text.length).toBeLessThan(80 * 1024);
	});

	it("carries every entry the changelog has", () => {
		const entries = (parseChangelog(changelog) as { groups: Record<string, unknown[]> }[]).reduce(
			(n, v) => n + Object.values(v.groups).flat().length,
			0,
		);
		const changes = (whatsNewData(changelog, extras, reference) as Release[]).reduce(
			(n, r) => n + r.changes.length,
			0,
		);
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
