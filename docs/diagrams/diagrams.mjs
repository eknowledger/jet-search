// Diagram definitions. Add a diagram by building one with diagram(...) and
// listing it in the export at the bottom. See README.md.
import { diagram, box, cylinder, group, arrow, note } from "./lib.mjs";

// The whole plugin: what Obsidian gives it, the main thread, the three workers, and what is kept on disk.
const X = [40, 300, 560, 880, 1150, 1420];
const Y = [110, 260, 410, 560, 740, 890, 1080];
const system = diagram("system", { width: 1660, height: 1290, seed: 11 }, [
	group("g-obs", { label: "Obsidian", around: ["workspace", "vault"], pad: 26 }),
	group("g-main", { label: "Main thread: decides and draws", around: ["modal", "search", "names", "scopes", "feeder", "meaning", "fsearch", "dfeeder", "ocrrun"], pad: 26 }),
	group("g-work", { label: "Notes worker", around: ["engine", "router", "vectors"], pad: 26 }),
	group("g-doc", { label: "Doc worker: files index", around: ["drouter", "fengine", "pool"], pad: 26 }),
	group("g-ocr", { label: "OCR worker", around: ["ocr"], pad: 26 }),

	box("workspace", { x: X[0], y: Y[0], w: 190, h: 96, title: "Workspace", sub: ["Shift Shift, commands", "editor, settings"] }),
	box("vault", { x: X[0], y: Y[2], w: 190, h: 96, title: "Vault", sub: ["files, metadata cache", "change events"] }),

	box("modal", { x: X[1], y: Y[0], w: 190, h: 96, title: "Modal and host", sub: ["rows, keys, preview"], rounded: true }),
	box("names", { x: X[1], y: Y[1], w: 190, h: 96, title: "Names tier", sub: ["same frame as the key"] }),
	box("feeder", { x: X[1], y: Y[2], w: 190, h: 96, title: "Feeder", sub: ["reads notes in batches"] }),
	box("dfeeder", { x: X[1], y: Y[5], w: 190, h: 96, title: "Files feeder", sub: ["paths and stat only"] }),

	box("search", { x: X[2], y: Y[0], w: 190, h: 96, title: "Search", sub: ["merges both answers"], accent: true }),
	box("scopes", { x: X[2], y: Y[1], w: 190, h: 96, title: "Scopes, filters", sub: ["which notes may match"] }),
	box("meaning", { x: X[2], y: Y[3], w: 190, h: 96, title: "Meaning", sub: ["model, answers"] }),
	box("fsearch", { x: X[2], y: Y[4], w: 190, h: 96, title: "Files search", sub: ["asked with the notes"], accent: true }),
	box("ocrrun", { x: X[2], y: Y[6], w: 190, h: 96, title: "OCR run", sub: ["only while idle"] }),

	box("engine", { x: X[3], y: Y[0], w: 190, h: 96, title: "JetEngine", sub: ["words, typos, BM25"] }),
	box("router", { x: X[3], y: Y[1], w: 190, h: 96, title: "Router", sub: ["one message at a time"], accent: true }),
	box("vectors", { x: X[3], y: Y[2], w: 190, h: 96, title: "Vectors", sub: ["int8 vector per note"] }),

	box("drouter", { x: X[3], y: Y[4], w: 190, h: 96, title: "Doc router", sub: ["job table, short steps"], accent: true }),
	box("fengine", { x: X[4], y: Y[4], w: 190, h: 96, title: "Files engine", sub: ["pages as units"] }),
	box("pool", { x: X[3], y: Y[5], w: 190, h: 96, title: "Extraction pool", sub: ["1 to 3 nested workers"] }),

	box("ocr", { x: X[3], y: Y[6], w: 190, h: 96, title: "OCR engines", sub: ["Tesseract, PP-OCR"] }),

	cylinder("idb", { x: X[5], y: Y[1] - 17, w: 190, h: 130, title: "IndexedDB", sub: ["notes index, vectors"] }),
	cylinder("didb", { x: X[5], y: Y[4] - 17, w: 190, h: 130, title: "IndexedDB", sub: ["files index, text"] }),
	cylinder("ocache", { x: X[5], y: Y[6] - 17, w: 190, h: 130, title: "IndexedDB", sub: ["OCR results"] }),
	cylinder("folder", { x: X[0], y: Y[6] - 17, w: 190, h: 130, title: "Plugin folder", sub: ["data.json, model", "OCR packs"] }),

	arrow("workspace", "modal"),
	arrow("modal", "search", { label: "text" }),
	arrow("search", "names", { elbow: true, fromSide: "b", toSide: "t", fromAt: 0.2, toAt: 0.8, label: "sync", labelDx: 38 }),
	arrow("search", "router", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.5, toAt: 0.3, label: "query" }),
	arrow("scopes", "router", { toAt: 0.6, label: "allow" }),
	arrow("vault", "feeder"),
	arrow("feeder", "router", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.5, toAt: 0.85, bendX: 835, label: "batches" }),
	arrow("router", "engine"),
	arrow("router", "vectors"),
	arrow("meaning", "vectors", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.5, toAt: 0.7, dashed: true, label: "nearest" }),
	arrow("router", "idb", { dashed: true, label: "save" }),
	arrow("meaning", "folder", { elbow: true, fromSide: "l", toSide: "t", toAt: 0.7, dashed: true, label: "model" }),

	arrow("modal", "fsearch", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.85, bendX: 525 }),
	arrow("fsearch", "drouter", { fromSide: "r", toSide: "l", fromAt: 0.3, toAt: 0.3, label: "query" }),
	arrow("vault", "dfeeder", { elbow: true, fromSide: "b", toSide: "l", fromAt: 0.3 }),
	arrow("dfeeder", "drouter", { elbow: true, fromSide: "r", toSide: "l", toAt: 0.62, bendX: 810, label: "paths" }),
	arrow("drouter", "fengine", { label: "commit" }),
	arrow("drouter", "pool", { label: "jobs" }),
	arrow("fengine", "didb", { dashed: true, label: "save" }),
	arrow("folder", "ocrrun", { dashed: true, label: "packs" }),
	arrow("ocrrun", "ocr", { label: "pictures" }),
	arrow("ocrrun", "drouter", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.2, toAt: 0.88, bendX: 845 }),
	arrow("ocr", "ocache", { dashed: true, label: "keep" }),

	note("legend", { x: 830, y: 1250, text: "solid: the user waits for it, dashed: in the background. The Files parts run only while Files is on." }),
]);

// One keystroke: the files are asked first, names paint in the same frame, the two workers answer a few milliseconds later.
const KX = [40, 265, 490, 715, 940, 1165, 1390];
const keystroke = diagram("keystroke", { width: 1600, height: 900, seed: 5 }, [
	group("g-main", { label: "Main thread", x: 20, y: 62, w: 1560, h: 330 }),
	group("g-work", { label: "Notes worker", around: ["router", "engine"], pad: 26 }),
	group("g-doc", { label: "Doc worker", around: ["drouter", "fengine"], pad: 26 }),

	box("input", { x: KX[0], y: 120, w: 170, h: 84, title: "Key", sub: ["the box reads it"], rounded: true }),
	box("refresh", { x: KX[1], y: 120, w: 170, h: 84, title: "refresh", sub: ["reading, scope, seq"] }),
	box("fsearch", { x: KX[2], y: 120, w: 170, h: 84, title: "Files search", sub: ["files, then notes"], accent: true }),
	box("list", { x: KX[3], y: 120, w: 170, h: 84, title: "Search.list", sub: ["starts both tiers"], accent: true }),
	box("names", { x: KX[4], y: 120, w: 170, h: 84, title: "NameIndex", sub: ["names, paths"] }),
	box("compose", { x: KX[5], y: 120, w: 170, h: 84, title: "composeHits", sub: ["Titles, In text"] }),
	box("paint", { x: KX[6], y: 120, w: 170, h: 84, title: "Paint", sub: ["composeResults"], rounded: true }),
	box("excerpt", { x: KX[4], y: 280, w: 170, h: 84, title: "Lines", sub: ["notes, file pages"] }),

	box("router", { x: KX[3], y: 470, w: 170, h: 84, title: "Router", sub: ["latest query only"] }),
	box("engine", { x: KX[4], y: 470, w: 170, h: 84, title: "JetEngine", sub: ["words, typos, rank"] }),
	box("drouter", { x: KX[2], y: 650, w: 170, h: 84, title: "Doc router", sub: ["queries go first"] }),
	box("fengine", { x: KX[1], y: 650, w: 170, h: 84, title: "Files engine", sub: ["pages, best page"] }),

	arrow("input", "refresh"),
	arrow("refresh", "fsearch"),
	arrow("fsearch", "list", { label: "notes" }),
	arrow("list", "names", { label: "2" }),
	arrow("names", "compose", { label: "hits" }),
	arrow("compose", "paint", { label: "paint" }),
	arrow("fsearch", "drouter", { dashed: true, label: "1" }),
	arrow("drouter", "fengine"),
	arrow("list", "router", { dashed: true, fromAt: 0.8, toAt: 0.8, label: "3" }),
	arrow("router", "engine"),
	arrow("engine", "compose", { dashed: true, elbow: true, fromSide: "r", toSide: "b", fromAt: 0.5, toAt: 0.25, label: "4" }),
	arrow("drouter", "paint", { dashed: true, elbow: true, fromSide: "r", toSide: "b", fromAt: 0.5, toAt: 0.8, label: "5" }),
	arrow("excerpt", "paint", { elbow: true, fromSide: "r", toSide: "b", fromAt: 0.5, toAt: 0.3, label: "6" }),

	note("legend", { x: 40, y: 790, text: "1 the files are asked first, 2 names answer in the key's frame, 3 the query goes to the notes worker,\n4 note hits come back, 5 file hits come back, 6 a line for each row, from the notes and from the files' stored text.\nThe first paint waits at most 6 ms for a warm doc worker. After it, a file row never lands above the selected row." }),
]);

// The engine: from a note to terms, to a segment, to a ranked list.
const engine = diagram("engine", { width: 1300, height: 660, seed: 9 }, [
	group("g-build", { label: "Build: a note becomes a segment", around: ["raw", "fields", "analyzer", "segment", "store"], pad: 28 }),
	group("g-query", { label: "Query: words become a ranked list", around: ["expand", "score", "rank"], pad: 28 }),

	box("raw", { x: 40, y: 110, w: 200, h: 84, title: "RawNote", sub: ["text, headings, tags"], rounded: true }),
	box("fields", { x: 300, y: 110, w: 200, h: 84, title: "fieldsFromRaw", sub: ["name, h1, tags, body"] }),
	box("analyzer", { x: 560, y: 110, w: 200, h: 84, title: "tokenize", sub: ["one set of rules"], accent: true }),
	box("segment", { x: 820, y: 110, w: 200, h: 84, title: "buildSegment", sub: ["terms, postings"] }),
	cylinder("store", { x: 1080, y: 88, w: 170, h: 130, title: "Segments", sub: ["frozen, delta, dead"] }),

	box("stem", { x: 40, y: 400, w: 200, h: 84, title: "Stemmers", sub: ["nine languages"] }),
	box("typos", { x: 40, y: 530, w: 200, h: 84, title: "Typo walk", sub: ["sorted terms"] }),
	box("expand", { x: 330, y: 460, w: 200, h: 84, title: "expand", sub: ["forms, prefix, typos"], accent: true }),
	box("score", { x: 620, y: 460, w: 200, h: 84, title: "score", sub: ["weight x idf x field"] }),
	box("rank", { x: 910, y: 460, w: 200, h: 84, title: "rank", sub: ["matched, boosts, top k"], rounded: true }),

	arrow("raw", "fields"),
	arrow("fields", "analyzer"),
	arrow("analyzer", "segment"),
	arrow("segment", "store", { label: "freeze" }),
	arrow("stem", "expand", { dashed: true, toAt: 0.3 }),
	arrow("typos", "expand", { dashed: true, toAt: 0.7 }),
	arrow("expand", "score"),
	arrow("score", "rank"),
	arrow("store", "score", { elbow: true, fromSide: "b", toSide: "t", fromAt: 0.5, toAt: 0.5, dashed: true, label: "postings" }),
]);

// Getting notes and files in, and keeping them current.
const indexing = diagram("indexing", { width: 1700, height: 900, seed: 3 }, [
	group("g-main", { label: "Main thread", x: 12, y: 30, w: 1356, h: 192 }),
	group("g-work", { label: "Notes worker", around: ["router", "fields", "engine"], pad: 28 }),
	group("g-doc", { label: "Doc worker", around: ["drouter", "pool", "fengine"], pad: 28 }),

	box("events", { x: 40, y: 110, w: 200, h: 84, title: "Obsidian events", sub: ["modify, create, rename"], rounded: true }),
	box("feeder", { x: 300, y: 110, w: 200, h: 84, title: "Feeder", sub: ["dirty map, 100 ms"], accent: true }),
	box("gather", { x: 560, y: 110, w: 200, h: 84, title: "gather", sub: ["builds a RawNote"] }),
	box("client", { x: 820, y: 110, w: 200, h: 84, title: "JetClient", sub: ["ids, postMessage"] }),
	box("dfeeder", { x: 1140, y: 110, w: 200, h: 84, title: "Files feeder", sub: ["still for 1.5 s"], accent: true }),

	box("router", { x: 820, y: 320, w: 200, h: 84, title: "Router", sub: ["open, batch, upsert"], accent: true }),
	box("fields", { x: 560, y: 320, w: 200, h: 84, title: "fieldsFromRaw", sub: ["tokenize here"] }),
	box("engine", { x: 300, y: 320, w: 200, h: 84, title: "JetEngine", sub: ["upsertMany, merge"] }),
	cylinder("idb", { x: 315, y: 480, w: 170, h: 130, title: "IndexedDB", sub: ["base, sidecar"] }),

	box("drouter", { x: 1140, y: 320, w: 200, h: 84, title: "Doc router", sub: ["job table, batches"], accent: true }),
	box("pool", { x: 1460, y: 320, w: 200, h: 84, title: "Extraction pool", sub: ["reads bytes, budgets"] }),
	box("fengine", { x: 1140, y: 500, w: 200, h: 84, title: "Files engine", sub: ["segments of pages"] }),
	cylinder("didb", { x: 1155, y: 700, w: 170, h: 130, title: "IndexedDB", sub: ["jet-docs"] }),

	arrow("events", "feeder"),
	arrow("feeder", "gather", { label: "read" }),
	arrow("gather", "client"),
	arrow("client", "router", { label: "message" }),
	arrow("router", "fields"),
	arrow("fields", "engine"),
	arrow("engine", "idb", { dashed: true, label: "save after 2 s" }),
	arrow("engine", "feeder", { dashed: true, label: "mtimes at start" }),

	arrow("events", "dfeeder", { elbow: true, fromSide: "t", toSide: "t", fromAt: 0.5, toAt: 0.5, label: "the same events, paths only" }),
	arrow("dfeeder", "drouter", { label: "paths, stat" }),
	arrow("drouter", "pool", { both: true, label: "file, units" }),
	arrow("drouter", "fengine", { label: "batch" }),
	arrow("fengine", "didb", { dashed: true, label: "one transaction" }),

	note("legend", { x: 40, y: 870, text: "Notes are read on the main thread and tokenized in the notes worker. Files are never read on the main thread: the pool reads their bytes." }),
]);

// Search by meaning and answers.
const meaning = diagram("meaning", { width: 1340, height: 660, seed: 14 }, [
	group("g-main", { label: "Main thread", around: ["confirm", "install", "feeder", "search"], pad: 28 }),
	group("g-work", { label: "Worker", around: ["router", "vectors", "rank"], pad: 28 }),

	box("confirm", { x: 40, y: 110, w: 200, h: 84, title: "Confirm", sub: ["nothing fetched yet"], rounded: true }),
	box("install", { x: 320, y: 110, w: 200, h: 84, title: "install", sub: ["SHA-256, int8 pack"], accent: true }),
	cylinder("model", { x: 640, y: 88, w: 180, h: 130, title: "Model file", sub: ["plugin folder"] }),
	box("feeder", { x: 300, y: 300, w: 200, h: 84, title: "Feeder", sub: ["load, embed missing"] }),
	box("search", { x: 300, y: 470, w: 200, h: 84, title: "Search", sub: ["byMeaning, answers"] }),

	box("router", { x: 840, y: 300, w: 200, h: 84, title: "Router", sub: ["meaning:*, answers:*"], accent: true }),
	box("rank", { x: 1100, y: 300, w: 200, h: 84, title: "rankAnswers", sub: ["best line per note"] }),
	box("vectors", { x: 840, y: 470, w: 200, h: 84, title: "Vectors", sub: ["flat scan, int8"] }),
	cylinder("idb", { x: 1115, y: 448, w: 170, h: 130, title: "IndexedDB", sub: ["vectors"] }),

	arrow("confirm", "install", { label: "fetch" }),
	arrow("install", "model", { label: "write" }),
	arrow("model", "feeder", { elbow: true, fromSide: "b", toSide: "t", fromAt: 0.5, toAt: 0.7, dashed: true, label: "first question" }),
	arrow("feeder", "router", { label: "model, notes" }),
	arrow("search", "router", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.5, toAt: 0.8, label: "requests" }),
	arrow("router", "vectors"),
	arrow("router", "rank"),
	arrow("vectors", "idb", { dashed: true, label: "save" }),
]);

// Scopes: generated from the vault, kept by the main thread, used by the worker as an allow list.
const scopes = diagram("scopes", { width: 1440, height: 660, seed: 21 }, [
	group("g-gen", { label: "Generate (pure)", around: ["snapshot", "generate", "review", "watcher"], pad: 28 }),
	group("g-keep", { label: "Keep and use", around: ["keeper", "worker", "parse"], pad: 28 }),

	box("snapshot", { x: 40, y: 110, w: 200, h: 84, title: "Snapshot", sub: ["paths, properties, tags"], rounded: true }),
	box("generate", { x: 300, y: 110, w: 200, h: 84, title: "generate", sub: ["same vault, same result"], accent: true }),
	box("review", { x: 560, y: 110, w: 200, h: 84, title: "review", sub: ["new, changed, gone"] }),
	box("watcher", { x: 300, y: 290, w: 200, h: 84, title: "ScopeWatcher", sub: ["5 s quiet, 1 a minute"] }),
	cylinder("data", { x: 850, y: 88, w: 170, h: 130, title: "data.json", sub: ["scopes, rules"] }),

	box("keeper", { x: 830, y: 480, w: 200, h: 84, title: "ScopeKeeper", sub: ["members of each scope"], accent: true }),
	box("worker", { x: 500, y: 480, w: 200, h: 84, title: "Worker sets", sub: ["allow list per scope"] }),
	box("parse", { x: 1160, y: 480, w: 200, h: 84, title: "parseScope", sub: ["@name, in:name, typed"] }),

	arrow("snapshot", "generate"),
	arrow("generate", "review"),
	arrow("review", "data", { label: "Add" }),
	arrow("watcher", "generate", { dashed: true, label: "vault changed" }),
	arrow("data", "keeper", { elbow: true, fromSide: "b", toSide: "t", label: "rules" }),
	arrow("keeper", "worker", { label: "set, delta" }),
	arrow("parse", "keeper", { dashed: true, label: "which scope" }),
]);

// Support: the report, Explain and the trace. All on demand; nothing leaves the device.
const support = diagram("support", { width: 1400, height: 660, seed: 33 }, [
	group("g-main", { label: "Main thread, only when asked", around: ["diag", "recorder", "trace", "kept", "collect", "window", "link", "pane", "explainer"], pad: 28 }),
	group("g-work", { label: "Worker", around: ["router"], pad: 28 }),

	box("diag", { x: 40, y: 110, w: 200, h: 84, title: "Diag", sub: ["counters, last problems"] }),
	box("recorder", { x: 300, y: 110, w: 200, h: 84, title: "Recorder", sub: ["last 100 searches"] }),
	box("trace", { x: 560, y: 110, w: 200, h: 84, title: "Trace", sub: ["ring of 500 events"], accent: true }),

	box("kept", { x: 40, y: 300, w: 200, h: 84, title: "Kept explanation", sub: ["one, in memory"] }),
	box("collect", { x: 300, y: 300, w: 200, h: 84, title: "collect", sub: ["one snapshot"], accent: true }),
	box("window", { x: 560, y: 300, w: 200, h: 84, title: "Report issue", sub: ["read, tick, Copy"] }),
	box("link", { x: 820, y: 300, w: 200, h: 84, title: "Open on GitHub", sub: ["a link click"] }),
	box("github", { x: 1120, y: 300, w: 200, h: 84, title: "Browser", sub: ["you press Submit"], rounded: true }),

	box("pane", { x: 40, y: 480, w: 200, h: 84, title: "Explain pane", sub: ["three tabs"] }),
	box("explainer", { x: 300, y: 480, w: 200, h: 84, title: "Explainer", sub: ["ensure, then ask"] }),
	box("router", { x: 1120, y: 480, w: 200, h: 84, title: "Router.explain", sub: ["the real query, once"], accent: true }),

	arrow("diag", "collect", { elbow: true, fromSide: "b", toSide: "t", toAt: 0.2, bendY: 245 }),
	arrow("recorder", "collect", { fromSide: "b", toSide: "t", fromAt: 0.5, toAt: 0.5 }),
	arrow("trace", "collect", { elbow: true, fromSide: "b", toSide: "t", toAt: 0.8, bendY: 245 }),
	arrow("kept", "collect"),
	arrow("collect", "window"),
	arrow("window", "link"),
	arrow("link", "github", { dashed: true, label: "opens" }),
	arrow("pane", "kept", { fromSide: "t", toSide: "b", label: "Report issue" }),
	arrow("pane", "explainer", { label: "ask" }),
	arrow("explainer", "router", { label: "explain" }),
]);

// From source to the three files Obsidian installs; the workers travel packed inside main.js.
const build = diagram("build", { width: 1180, height: 480, seed: 8 }, [
	group("g-esb", { label: "esbuild.config.mjs", around: ["main", "esbuild", "worker", "plugin"], pad: 28 }),

	box("main", { x: 40, y: 100, w: 190, h: 80, title: "src/main.ts", sub: ["plugin entry"], rounded: true }),
	box("esbuild", { x: 320, y: 100, w: 190, h: 80, title: "esbuild", sub: ["bundle, minify"], accent: true }),
	box("worker", { x: 40, y: 270, w: 190, h: 80, title: "Four workers", sub: ["notes, files, OCR"], rounded: true }),
	box("plugin", { x: 320, y: 270, w: 190, h: 80, title: "lazy-worker", sub: ["bundled, deflated"] }),
	box("bundle", { x: 640, y: 100, w: 170, h: 80, title: "main.js", sub: ["workers in comments"] }),
	box("css", { x: 640, y: 230, w: 170, h: 80, title: "styles.css", sub: ["hand written"] }),
	box("manifest", { x: 640, y: 350, w: 170, h: 80, title: "manifest.json", sub: ["and versions.json"] }),
	box("tag", { x: 930, y: 205, w: 190, h: 110, title: "Release", sub: ["tag = version", "build attested"], accent: true }),

	arrow("main", "esbuild"),
	arrow("worker", "plugin"),
	arrow("plugin", "esbuild", { dashed: true, label: "packed text" }),
	arrow("esbuild", "bundle"),
	arrow("bundle", "tag", { elbow: true, fromSide: "r", toSide: "l", toAt: 0.2 }),
	arrow("css", "tag", { toAt: 0.5 }),
	arrow("manifest", "tag", { elbow: true, fromSide: "r", toSide: "l", toAt: 0.8 }),

	note("legend", { x: 40, y: 450, text: "Obsidian installs exactly three files, so the four workers travel inside main.js, packed, read only when one starts." }),
]);

// Files: found on the main thread, read by nested workers and indexed in the doc worker, scans and pictures read by OCR.
const files = diagram("files", { width: 1440, height: 900, seed: 17 }, [
	group("g-main", { label: "Main thread", around: ["feeder", "window", "ocrrun"], pad: 28 }),
	group("g-doc", { label: "Doc worker", around: ["router", "pool", "readers", "fengine", "vstage"], pad: 28 }),
	group("g-ocr", { label: "OCR worker", around: ["ocr"], pad: 28 }),

	box("feeder", { x: 40, y: 110, w: 210, h: 84, title: "Files feeder", sub: ["paths and stat only"], rounded: true }),
	box("window", { x: 40, y: 320, w: 210, h: 84, title: "Window", sub: ["Files line, block, list"] }),
	box("ocrrun", { x: 40, y: 680, w: 210, h: 84, title: "OCR run", sub: ["idle only, pause"] }),

	box("router", { x: 420, y: 110, w: 220, h: 84, title: "Router", sub: ["job table, short steps"], accent: true }),
	box("pool", { x: 420, y: 320, w: 220, h: 84, title: "Extraction pool", sub: ["1 to 3 nested workers"] }),
	box("readers", { x: 420, y: 470, w: 220, h: 84, title: "Readers", sub: ["bytes to pages"] }),
	box("fengine", { x: 740, y: 110, w: 210, h: 84, title: "Files engine", sub: ["pages as units"] }),
	box("vstage", { x: 740, y: 320, w: 210, h: 84, title: "Vector stage", sub: ["optional, after words"] }),

	box("ocr", { x: 420, y: 680, w: 220, h: 84, title: "OCR engines", sub: ["Tesseract, PP-OCR"], accent: true }),

	cylinder("idb", { x: 1110, y: 88, w: 260, h: 130, title: "IndexedDB", sub: ["jet-docs/<vault>", "rows, segments, text"] }),
	cylinder("cache", { x: 1110, y: 658, w: 260, h: 130, title: "IndexedDB", sub: ["one database per vault", "OCR results by content"] }),
	cylinder("packs", { x: 760, y: 658, w: 190, h: 130, title: "Plugin folder", sub: ["ocr-packs, checked"] }),

	arrow("feeder", "router", { label: "paths, stat" }),
	arrow("window", "router", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.5, toAt: 0.6, bendX: 300 }),
	arrow("router", "pool", { label: "jobs" }),
	arrow("pool", "readers", { label: "budgets, watchdog" }),
	arrow("router", "fengine", { label: "commit" }),
	arrow("fengine", "vstage", { dashed: true }),
	arrow("fengine", "idb", { dashed: true, label: "save" }),
	arrow("vstage", "idb", { dashed: true, elbow: true, fromSide: "r", toSide: "b", toAt: 0.3, label: "vectors" }),
	arrow("ocrrun", "ocr", { label: "pictures" }),
	arrow("ocrrun", "router", { elbow: true, fromSide: "r", toSide: "l", fromAt: 0.25, toAt: 0.85, bendX: 355 }),
	arrow("packs", "ocr", { dashed: true, label: "load" }),
	arrow("ocr", "cache", { elbow: true, fromSide: "b", toSide: "b", dashed: true, label: "keep" }),

	note("legend", { x: 40, y: 870, text: "A file is read off the main thread, in a worker that can be stopped. The OCR run passes the text it reads back to the router as the file's pages." }),
]);

export const diagrams = [system, keystroke, engine, indexing, meaning, scopes, support, build, files];
