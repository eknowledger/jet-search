// Builds the quality table from the results of "measure.mjs <tool> n239 quality".  usage: node report.mjs
// With "auto", the table of the generated searches (quality-auto) by group, for seed 7 or the one given:
//   node report.mjs auto [seed]
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WORK } from "./lib.mjs";
const j = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null);
const order = ["jet-meaning", "jet", "omnisearch", "smart-connections", "core", "core-switcher", "qs-plus", "aqs"];
const names = {
	"jet-meaning": "Jet, meaning on",
	jet: "Jet",
	omnisearch: "Omnisearch",
	"smart-connections": "Smart Connections",
	core: "Obsidian Search",
	"core-switcher": "Obsidian Quick Switcher",
	"qs-plus": "Quick Switcher++",
	aqs: "Another Quick Switcher",
};
const nameOnly = new Set(["core-switcher", "qs-plus", "aqs"]);
if (process.argv[2] === "auto") {
	const seed = Number(process.argv[3] ?? 7);
	const file = (t) => join(WORK, `out/${t}-n239-quality-auto${seed !== 7 ? `-s${seed}` : ""}.json`);
	const groups = [
		["title-exact", "Exact name"],
		["title-typo", "Name with a typo"],
		["title-prefix", "Start of a name"],
		["word", "One word"],
		["word-typo", "Word with a typo"],
		["two-words", "Two words"],
		["phrase", "A phrase"],
	];
	const tools = [...order, "fast-find"].filter((t) => j(file(t)));
	const label = { ...names, "fast-find": "Fast Find 10K" };
	let md = `Seed ${seed}. Found in the top 3:\n\n| Tool | ${groups.map(([, g]) => g).join(" | ")} | All |\n|---|${groups.map(() => "---:").join("|")}|---:|\n`;
	for (const t of tools) {
		const rs = j(file(t)).quality;
		const n = (g) => rs.filter((r) => r.group === g && r.pass).length;
		const cells = groups.map(([g]) => (rs.some((r) => r.group === g) ? String(n(g)) : "n/a"));
		const pass = rs.filter((r) => r.pass).length;
		md += `| ${label[t]} | ${cells.join(" | ")} | ${pass} of ${rs.length} (${((100 * pass) / rs.length).toFixed(1)}%) |\n`;
	}
	mkdirSync(join(WORK, "out"), { recursive: true });
	writeFileSync(join(WORK, `out/quality-auto-s${seed}.md`), md);
	console.log(md);
	process.exit(0);
}
const q = Object.fromEntries(order.map((t) => [t, j(join(WORK, `out/${t}-n239-quality.json`))?.quality]));
const cases = q.jet;
let md = "| Case | " + order.map((t) => names[t]).join(" | ") + " |\n|---|" + order.map(() => "---").join("|") + "|\n";
const tot = Object.fromEntries(order.map((t) => [t, 0]));
for (const [i, c] of cases.entries()) {
	md +=
		`| ${c.q} | ` +
		order
			.map((t) => {
				if (nameOnly.has(t) && c.group !== "names") return "n/a";
				const r = q[t]?.[i];
				if (!r) return "?";
				if (r.pass) tot[t]++;
				return r.pass ? `✓ ${r.rank}` : r.rank ? `${r.rank}` : "✗";
			})
			.join(" | ") +
		" |\n";
}
md +=
	"| **Found in the top 3** | " +
	order
		.map((t) => `${tot[t]} of ${nameOnly.has(t) ? cases.filter((c) => c.group === "names").length : cases.length}`)
		.join(" | ") +
	" |\n";
mkdirSync(join(WORK, "out"), { recursive: true });
writeFileSync(join(WORK, "out/quality.md"), md);
console.log(md);
