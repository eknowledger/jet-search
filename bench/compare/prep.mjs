// Gives a vault in .work/vaults exactly one search tool: a clean .obsidian with that tool's files and nothing else.
// usage: node prep.mjs <vault> <tool> [--off]
//   tool = core | jet | jet-files | jet-files-text | omnisearch | omnisearch-files | qs-plus | aqs | smart-connections | fast-find
// jet-files copies the OCR packs from JET_OCR_PACKS (a folder of packs, as Jet keeps them) when it is set, so scans
// and images are read without a download. omnisearch-files also installs Text Extractor and turns on
// Omnisearch's PDF, image and Office indexing (everything else stays at its defaults).
// --off installs the tool's files but leaves it off, so Obsidian opens the vault with no plugin (build-time.mjs read).
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, WORK } from "./lib.mjs";

const [vault, tool, flag] = process.argv.slice(2);
const jet = { id: "jet-search", from: process.env.JET_REPO ?? REPO };
const omnisearch = { id: "omnisearch", from: join(WORK, "plugins/omnisearch") };
export const TOOLS = {
	core: [],
	jet: [jet],
	"jet-files": [{ ...jet, packs: true }],
	"jet-files-text": [jet],
	omnisearch: [omnisearch],
	"omnisearch-files": [
		// Enabled by files.mjs once Text Extractor has loaded: enabled at the same moment, Omnisearch would list
		// the vault's files before Text Extractor is there and leave them out.
		{ ...omnisearch, data: { PDFIndexing: true, officeIndexing: true, imagesIndexing: true }, later: true },
		{ id: "text-extractor", from: join(WORK, "plugins/text-extractor") },
	],
	"qs-plus": [{ id: "darlal-switcher-plus", from: join(WORK, "plugins/darlal-switcher-plus") }],
	aqs: [{ id: "obsidian-another-quick-switcher", from: join(WORK, "plugins/obsidian-another-quick-switcher") }],
	"smart-connections": [{ id: "smart-connections", from: join(WORK, "plugins/smart-connections") }],
	"fast-find": [{ id: "fast-find", from: join(WORK, "plugins/fast-find") }],
};
if (!(tool in TOOLS)) throw new Error(`unknown tool ${tool}`);
const plugins = TOOLS[tool];
for (const src of plugins)
	if (!existsSync(join(src.from, "main.js")))
		throw new Error(
			`${src.id} has no main.js in ${src.from}: run "npm run build" for Jet, or "node bench/compare/fetch.mjs" for the others`,
		);
const dir = join(WORK, "vaults", vault, ".obsidian");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "app.json"), "{}");
writeFileSync(join(dir, "appearance.json"), "{}");
writeFileSync(
	join(dir, "core-plugins.json"),
	JSON.stringify(["file-explorer", "global-search", "switcher", "command-palette"]),
);
writeFileSync(
	join(dir, "community-plugins.json"),
	JSON.stringify(flag === "--off" ? [] : plugins.filter((t) => !t.later).map((t) => t.id)),
);
for (const t of plugins) {
	const to = join(dir, "plugins", t.id);
	mkdirSync(to, { recursive: true });
	for (const f of ["main.js", "manifest.json", "styles.css"])
		if (existsSync(join(t.from, f))) cpSync(join(t.from, f), join(to, f));
	if (t.data) writeFileSync(join(to, "data.json"), JSON.stringify(t.data));
	if (t.packs && process.env.JET_OCR_PACKS)
		cpSync(process.env.JET_OCR_PACKS, join(to, "ocr-packs"), { recursive: true });
}
console.log(`${vault}: ${tool}`);
