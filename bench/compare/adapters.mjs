// How to drive and read each search tool. All of them are measured through their real window, with real key events.
// `rows` runs in the page and returns the path-like key of each visible result, best first.
const mdKey = (s) => (s.endsWith(".md") ? s : s + ".md");
export const ADAPTERS = {
	core: {
		label: "Obsidian Search",
		open: "global-search:open",
		input: '.workspace-leaf-content[data-type="search"] input[type="search"]',
		root: '.workspace-leaf-content[data-type="search"] .search-result-container',
		closeKey: null, // a pane: the input is cleared, not closed
		rows: `[...document.querySelectorAll('.workspace-leaf-content[data-type="search"] .search-result .search-result-file-title .tree-item-inner')].map((e) => e.textContent.trim() + ".md")`,
		indexed: false,
		kind: "content",
	},
	"core-switcher": {
		label: "Obsidian Quick Switcher",
		plugin: "core",
		open: "switcher:open",
		input: ".prompt .prompt-input",
		root: ".prompt .prompt-results",
		rows: `[...document.querySelectorAll('.prompt .prompt-results .suggestion-item')].map((r) => { const n = r.querySelector('.suggestion-note'); return ((n ?? r.querySelector('.suggestion-title'))?.textContent ?? '').trim() + '.md'; })`,
		indexed: false,
		kind: "names",
	},
	"qs-plus": {
		label: "Quick Switcher++",
		open: "darlal-switcher-plus:switcher-plus:open",
		input: ".prompt .prompt-input",
		root: ".prompt .prompt-results",
		rows: `[...document.querySelectorAll('.prompt .prompt-results .suggestion-item')].map((r) => (r.querySelector('.qsp-breadcrumb')?.textContent ?? r.querySelector('.suggestion-title')?.textContent ?? '').trim())`,
		indexed: false,
		kind: "names",
	},
	aqs: {
		label: "Another Quick Switcher",
		open: "obsidian-another-quick-switcher:search-command_file-name-fuzzy-search",
		input: ".another-quick-switcher__modal-prompt .prompt-input",
		root: ".another-quick-switcher__modal-prompt .prompt-results",
		rows: `[...document.querySelectorAll('.another-quick-switcher__modal-prompt .prompt-results .suggestion-item')].map((r) => { const d = r.querySelector('.another-quick-switcher__item__directory')?.textContent.trim() ?? ''; const t = r.querySelector('.another-quick-switcher__item__title')?.textContent.trim() ?? ''; return (d ? d + '/' : '') + t + '.md'; })`,
		indexed: false,
		kind: "names",
	},
	omnisearch: {
		label: "Omnisearch",
		open: "omnisearch:show-modal",
		input: ".omnisearch-modal .prompt-input",
		root: ".omnisearch-modal .prompt-results",
		rows: `[...document.querySelectorAll('.omnisearch-modal .omnisearch-result')].map((r) => r.getAttribute('data-result-id') ?? '')`,
		indexed: true,
		kind: "content",
	},
	jet: {
		label: "Jet",
		open: "jet-search:open",
		input: ".jet-modal .jet-q",
		root: ".jet-modal .jet-list",
		editor: true, // a CodeMirror box: cleared with select all and delete (measure.mjs)
		rows: `[...document.querySelectorAll('.jet-modal .jet-row')].map((r) => { const t = r.querySelector('.jet-rt')?.textContent.trim() ?? ''; const f = (r.querySelector('.jet-cr')?.textContent ?? '').replace(/ \\/ /g, '/').trim(); return (f ? f + '/' : '') + t + '.md'; })`,
		indexed: true,
		kind: "content",
	},
	// Fast Find 10K: the list is .ff10k-results (its preview and similar-notes panel sit beside it). A row shows a
	// shortened folder, so its full path is read from the row's tooltip, whose first line is the path.
	"fast-find": {
		label: "Fast Find 10K",
		open: "fast-find:search",
		input: ".ff10k-modal .ff10k-input",
		root: ".ff10k-modal .ff10k-results",
		rows: `[...document.querySelectorAll('.ff10k-modal .ff10k-results .ff10k-row')].map((r) => (r.getAttribute('title') ?? '').split('\\n')[0])`,
		indexed: true,
		kind: "content",
		// Start mode: it reads its notes back from its own cache at every start, so it is searchable from the first batch
		// and full once its indexer says done with every note in.
		start: {
			id: "fast-find",
			searchable: "(p.indexer?.status.indexed ?? 0) > 0",
			full: "p.indexer?.status.done && p.indexer.status.indexed >= window.app.vault.getMarkdownFiles().length",
		},
	},
};
// Jet opens its saved index on the first search of a session; the start mode asks for it as soon as Jet has loaded.
ADAPTERS.jet.start = {
	id: "jet-search",
	kick: "p.feeder.ensure().catch(() => {});",
	full: "p.feeder.live && !p.feeder.progress",
};
// The plugin each tool needs enabled (prep.mjs), by adapter name.
// Smart Connections has no typed-search window in this version: its lookup is read through the plugin's own API,
// so only the quality of its results is compared, not the time on screen.
ADAPTERS["smart-connections"] = {
	label: "Smart Connections",
	kind: "meaning",
	api: (
		q,
	) => `const ss = app.plugins.plugins["smart-connections"].env.smart_sources; const r = await ss.lookup({ hypotheticals: [${JSON.stringify(q)}], filter: { limit: 30 } });
	  const seen = []; for (const x of r) { const p = (x.item?.key ?? x.key).split("#")[0]; if (!seen.includes(p)) seen.push(p); } return seen.slice(0, 10);`,
};
ADAPTERS["jet-meaning"] = { ...ADAPTERS.jet, label: "Jet (search by meaning on)" };
// Files: the same windows, with the vault's other files searched too. A file row is read as its folder and
// name without the extension, after "file:" (Jet shows the kind as a badge, not the extension).
const JET_BADGES = ["by meaning", "both", "also by meaning", "by words"];
ADAPTERS["jet-files"] = {
	...ADAPTERS.jet,
	label: "Jet with Files",
	files: true,
	rows: `[...document.querySelectorAll('.jet-modal .jet-row:not(.fx-sub):not(.jet-sugg):not(.jet-more)')].map((r) => { const t = r.querySelector('.jet-rt')?.textContent.trim() ?? ''; const f = (r.querySelector('.jet-cr')?.textContent ?? '').replace(/ \\/ /g, '/').trim(); const b = r.querySelector('.jet-bdg')?.textContent.trim() ?? ''; const file = b && !${JSON.stringify(JET_BADGES)}.includes(b); return (file ? 'file:' : '') + (f ? f + '/' : '') + t + (file ? '' : '.md'); })`,
};
ADAPTERS["jet-files-text"] = { ...ADAPTERS["jet-files"], label: "Jet with Files, scans and images off" };
ADAPTERS["omnisearch-files"] = {
	...ADAPTERS.omnisearch,
	label: "Omnisearch with Text Extractor",
	files: true,
	rows: `[...document.querySelectorAll('.omnisearch-modal .omnisearch-result')].map((r) => { const p = r.getAttribute('data-result-id') ?? ''; return p.endsWith('.md') ? p : 'file:' + p.replace(/\\.[^./]+$/, ''); })`,
};
export const PLUGIN_FOR = {
	"smart-connections": "smart-connections",
	"jet-meaning": "jet",
	core: "core",
	"core-switcher": "core",
	"qs-plus": "qs-plus",
	aqs: "aqs",
	omnisearch: "omnisearch",
	jet: "jet",
	"jet-files": "jet-files",
	"jet-files-text": "jet-files-text",
	"omnisearch-files": "omnisearch-files",
	"fast-find": "fast-find",
};
export { mdKey };
