// The files test, in a running Obsidian (see launch.mjs): a vault of notes and other files (PDFs, Office files,
// scans, images), and a tool that reads them.
//   node files.mjs <adapter> <vault> files [--per-kind N] [--seed S] [--count N] [--during N] [--gap MS] [--quiet MS]
//   --again: Omnisearch is already running in a window started again on the same vault (after a crash): its build
//   is timed from the window's start.
// 1. The build: from the moment the tool starts reading files (Jet: Files turned on, after the notes index;
//    Omnisearch: the plugin enabled) until every file is searchable. The longest main-thread task over the whole
//    build is recorded, and `--during` note searches are typed while it runs (3 s apart), timed as in speed mode.
// 2. Speed with the files indexed: the speed mode's typed searches.
// 3. Found: one search per file picked by files-queries.mjs; the rank of the right file among the files listed.
// 4. Memory after a garbage collection, and the size of what the tool stored.
// The vault's truth file is .work/vaults/<vault>.truth.jsonl (run.mjs copies it from the files set).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "./adapters.mjs";
import { connect } from "./cdp.mjs";
import { workerHeaps } from "./workers.mjs";
import { fileQueries, readTruth } from "./files-queries.mjs";
import { pids } from "./launch.mjs";
import { REPO, WORK, press, sleep, typeChar } from "./lib.mjs";
import { speedQueries } from "./queries.mjs";

const [name, vault, , ...rest] = process.argv.slice(2);
const opt = (k, d) => (rest.includes(k) ? Number(rest[rest.indexOf(k) + 1]) : d);
const PER_KIND = opt("--per-kind", 60);
const SEED = opt("--seed", 5);
const COUNT = opt("--count", 30);
const DURING = opt("--during", 20);
const GAP = opt("--gap", 110);
const QUIET = opt("--quiet", 700);
const LIMIT_MIN = opt("--limit-min", 90);
const A = ADAPTERS[name];
if (!A?.files) throw new Error("usage: files.mjs <jet-files|jet-files-text|omnisearch-files> <vault> files");
const isJet = name.startsWith("jet");

const AGAIN = rest.includes("--again");
const cdp = await connect();
// Every call into the page has a time limit: a window whose page crashed never answers. Then what was measured
// so far is written, with the time of the crash, and the run ends.
let crashed = null;
const onCrash = [];
const ev = async (s, ms = 120_000) => {
	let timer;
	const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error("no answer")), ms)));
	try {
		return await Promise.race([cdp.evaluate(s), late]);
	} catch (e) {
		// Crashed when no renderer process is left; a page that is only slow to answer is asked again.
		const renderers = pids().filter((pid) => {
			try {
				return execFileSync("ps", ["-o", "command=", "-p", pid]).toString().includes("--type=renderer");
			} catch {
				return false;
			}
		});
		if (!renderers.length) {
			crashed = { at: new Date().toISOString(), error: e.message };
			for (const f of onCrash) f();
		}
		throw e;
	} finally {
		clearTimeout(timer);
	}
};
const log = (...a) => console.error(new Date().toTimeString().slice(0, 8), ...a);

// Every main-thread task over 50 ms from now on (and those the browser kept from before), for the whole run.
const observedFrom = await ev(`return performance.now();`);
await ev(
	`if (!window.__cmpAll) { window.__cmpAll = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__cmpAll.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true }); } return 1;`,
);

// --- the search window, as in measure.mjs ---
const INSTALL = `
  if (window.__cmp?.mo) window.__cmp.mo.disconnect();
  const S = (window.__cmp = { muts: [], paints: [], keys: [], long: [] });
  const sel = ${JSON.stringify(A.root)};
  S.mo = new MutationObserver((ms) => {
    if (!ms.some((m) => (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest?.(sel))) return;
    S.muts.push(performance.now());
    requestAnimationFrame(() => S.paints.push(performance.now()));
  });
  S.mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  if (!window.__cmpKeys) { window.__cmpKeys = true; window.addEventListener("keydown", (e) => window.__cmp.keys.push(e.timeStamp), true); }
  if (!window.__cmpLong) { window.__cmpLong = true; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__cmp.long.push([e.startTime, e.duration]))).observe({ type: "longtask" }); }
  return 1;`;
const open = async () => {
	await ev(`const f = app.vault.getMarkdownFiles()[0]; const l = app.workspace.getLeaf(false); await l.openFile(f); app.workspace.setActiveLeaf(l, { focus: true }); await new Promise((r) => setTimeout(r, 300));
	  app.commands.executeCommandById(${JSON.stringify(A.open)});
	  for (let i = 0; i < 100 && !document.querySelector(${JSON.stringify(A.input)}); i++) await new Promise((r) => setTimeout(r, 50));
	  const el = document.querySelector(${JSON.stringify(A.input)}); if (!el) throw new Error("no input for ${name}"); el.focus(); return 1;`);
	await sleep(400);
	await ev(INSTALL);
};
const close = async () => {
	for (let i = 0; i < 3 && (await ev(`return !!document.querySelector(${JSON.stringify(A.input)});`)); i++) {
		await press(cdp, "Escape");
		await sleep(400);
	}
};
const clear = async () => {
	await ev(
		`const el = document.querySelector(${JSON.stringify(A.input)}); el.focus(); el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); return 1;`,
	);
	await sleep(QUIET + 300);
};
const settle = (t0) =>
	ev(`const S = window.__cmp; const start = performance.now();
	  await new Promise((res) => { const tick = () => { const last = S.paints.at(-1) ?? 0; const now = performance.now(); if (now - Math.max(last, ${t0}) > ${QUIET} || now - start > 9000) res(); else setTimeout(tick, 40); }; tick(); });
	  return { keys: S.keys.slice(), paints: S.paints.slice(), long: S.long.slice(), rows: ${A.rows}, capped: performance.now() - start > 8900 };`);
const typeQuery = async (q) => {
	await ev(
		`const S = window.__cmp; S.muts.length = 0; S.paints.length = 0; S.keys.length = 0; S.long.length = 0; return 1;`,
	);
	for (const ch of q) {
		await typeChar(cdp, ch);
		await sleep(GAP);
	}
	const t0 = await ev(`return window.__cmp.keys.at(-1) ?? 0;`);
	const r = await settle(t0);
	const first = r.keys[0] ?? t0;
	const after = r.paints.filter((t) => t >= t0);
	const long = r.long.filter(([s]) => s >= first - 60);
	return {
		q,
		finalMs: after.length ? after.at(-1) - t0 : null,
		firstMs: after.length ? after[0] - t0 : null,
		freezeMs: long.length ? Math.max(...long.map(([, d]) => d)) : 0,
		freezes: long.length,
		rows: r.rows,
		capped: r.capped,
	};
};
const pct = (xs, p) => {
	const s = xs.filter((x) => x != null).sort((a, b) => a - b);
	return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null;
};
const speedSummary = (rows) => ({
	n: rows.length,
	finalP50: pct(
		rows.map((x) => x.finalMs),
		50,
	),
	finalP95: pct(
		rows.map((x) => x.finalMs),
		95,
	),
	finalMax: pct(
		rows.map((x) => x.finalMs),
		100,
	),
	firstP50: pct(
		rows.map((x) => x.firstMs),
		50,
	),
	freezeMax: Math.max(0, ...rows.map((x) => x.freezeMs)),
	queriesWithFreeze: rows.filter((x) => x.freezes > 0).length,
	unchanged: rows.filter((x) => x.finalMs == null).length,
	empty: rows.filter((x) => !x.rows.length).length,
});

// --- the build ---
// Jet: Files turned on (with scans and images, unless the tool is jet-files-text), as its confirm does.
// Omnisearch reads every file when the plugin starts: it is enabled now, with Text Extractor already loaded.
const START = isJet
	? `const p = app.plugins.plugins["jet-search"]; await p.feeder.ensure();
	   for (let i = 0; i < 6000 && (p.feeder.progress || p.data.indexedAt === null); i++) await new Promise((r) => setTimeout(r, 50));
	   await new Promise((r) => setTimeout(r, 2000));
	   const t0 = performance.now();
	   // Each picture's outcome, by reason, for the report (the OCR client's run, wrapped).
	   const oc = p.ocr.worker(); const run = oc.run.bind(oc); window.__ocrOutcomes = {};
	   oc.run = async (j) => { const o = await run(j); const k = o.ok ? "ok" : o.reason + ": " + String(o.message).slice(0, 80); window.__ocrOutcomes[k] = (window.__ocrOutcomes[k] ?? 0) + 1; return o; };
	   p.data.settings.files = true; p.data.settings.filesOcr = ${name === "jet-files"}; await p.save(); p.setFiles(true);
	   return t0;`
	: AGAIN
		? `return 0;`
		: `for (let i = 0; i < 600 && !app.plugins.plugins["text-extractor"]?.api; i++) await new Promise((r) => setTimeout(r, 50));
	   await new Promise((r) => setTimeout(r, 2000));
	   const t0 = performance.now(); await app.plugins.enablePluginAndSave("omnisearch"); return t0;`;
// Where the build is: files read, and pictures read by OCR; `done` once everything is searchable.
const STATUS = isJet
	? `const p = app.plugins.plugins["jet-search"]; const now = performance.now(); if (!p.files) return { now, files: 0 };
	   const s = await p.files.stats(); const run = p.ocrRun?.state?.() ?? null;
	   const want = app.vault.getFiles().filter((f) => p.files.wants(f.extension)).length;
	   const text = s.files >= want && !s.queued && !s.reading && s.indexed + s.failed + s.skipped >= s.files;
	   const o = s.ocr ?? { pages: 0, images: 0, done: 0 };
	   const ocrLeft = ${name === "jet-files"} ? Math.max(0, o.pages + o.images - o.done) : 0;
	   return { now, files: s.files, indexed: s.indexed, failed: s.failed, skipped: s.skipped, queued: s.queued, reading: s.reading, ocr: o, run: run && { state: run.state, done: run.done, total: run.total, missing: run.missing }, text, done: text && ocrLeft === 0 && (!run || run.state === "done" || run.state === "stopped") };`
	: `const o = app.plugins.plugins.omnisearch; const now = performance.now(); if (!o?.searchEngine) return { now, files: 0, indexed: 0 };
	   const all = app.vault.getFiles().filter((f) => o.notesIndexer.isFileIndexable(f.path)).length;
	   const n = o.searchEngine.minisearch.documentCount;
	   let cached = 0; try { cached = (await app.vault.adapter.list(app.vault.configDir + "/plugins/text-extractor/cache")).files.length; } catch {}
	   return { now, files: all, indexed: n, cached, text: n >= all, done: n >= all };`;

const result = { adapter: name, label: A.label, vault, mode: "files", gap: GAP, quiet: QUIET };
result.version = await ev(
	`return JSON.stringify({ obsidian: require("electron").ipcRenderer.sendSync("version"), plugins: Object.fromEntries(Object.entries(app.plugins.manifests).map(([k, m]) => [k, m.version])) })`,
);
result.vaultFiles = await ev(
	`const c = {}; for (const f of app.vault.getFiles()) c[f.extension] = (c[f.extension] ?? 0) + 1; return c;`,
);
const t0 = await ev(START, 400_000);
log("build started at", t0);
const series = [];
const during = [];
const status = async () => {
	let s = null;
	while (!s) s = await ev(STATUS).catch(() => (log("the page did not answer: asking again"), null));
	s.at = s.now - t0;
	series.push(s);
	return s;
};
const out = (tag) => {
	mkdirSync(join(WORK, "out"), { recursive: true });
	const file = join(WORK, "out", `${name}-${vault}-files-${tag}${Date.now().toString(36)}.json`);
	writeFileSync(file, JSON.stringify(result, null, 1));
	return file;
};
// The page crashed: the build as far as it went, and the time from the start to the last answer.
onCrash.push(() => {
	result.crashed = { ...crashed, lastAnswerMs: series.at(-1)?.at ?? null, last: series.at(-1) ?? null };
	result.series = series;
	result.during = during;
	console.log(out("crashed-"));
	console.log(JSON.stringify({ crashed: result.crashed }));
	process.exit(3);
});
let firstAt = null;
let textAt = null;
let doneAt = null;
// Done only when it holds for 10 s: OCR asks the index for new work between rounds.
let doneSince = null;
const note = (s) => {
	if (firstAt === null && s.indexed > 0) firstAt = s.at;
	if (textAt === null && s.text) textAt = s.at;
	if (!s.done) doneSince = null;
	else if (doneSince === null) doneSince = s.at;
	else if (doneAt === null && s.at - doneSince >= 10_000) doneAt = doneSince;
};
// Note searches typed while the files are read: they must answer, and the window must not freeze.
const demo = join(REPO, "demo-vault");
const duringQueries = speedQueries(demo, DURING, 77);
await open();
for (const q of duringQueries) {
	const s = await status();
	note(s);
	if (s.done) break;
	const r = await typeQuery(q);
	r.at = s.at;
	during.push(r);
	await clear();
	await sleep(3000);
}
await close();
// Then the build is left alone until it ends.
const limit = performance.now() + LIMIT_MIN * 60_000;
let lastLog = 0;
for (;;) {
	const s = await status();
	note(s);
	if (doneAt !== null) break;
	if (performance.now() > limit) {
		log("build not finished in time");
		break;
	}
	if (performance.now() - lastLog > 30_000) {
		lastLog = performance.now();
		log(JSON.stringify(s));
	}
	await sleep(1000);
}
const endAt = series.at(-1).now;
const long = (await ev(`return window.__cmpAll.slice();`)).filter(([s]) => s >= t0 && s <= endAt);
result.build = {
	firstSearchableMs: firstAt,
	textMs: textAt,
	doneMs: doneAt,
	finished: doneAt !== null,
	// Long tasks are watched from here (page time); earlier ones count only if the browser kept them.
	observedFrom,
	t0,
	firstTaskAt: long[0]?.[0] ?? null,
	last: series.at(-1),
	longestTaskMs: Math.max(0, ...long.map(([, d]) => d)),
	tasksOver50: long.length,
	tasksOver200: long.filter(([, d]) => d > 200).length,
	tasksOver1000: long.filter(([, d]) => d > 1000).length,
	blockedMs: long.reduce((a, [, d]) => a + d, 0),
	duringSummary: speedSummary(during),
};
result.during = during;
result.series = series.filter((_, i) => i % 5 === 0 || i === series.length - 1);
log("build", JSON.stringify({ ...result.build, last: undefined }));

// --- speed with the files indexed ---
await sleep(5000);
await open();
const speed = [];
for (const q of speedQueries(demo, COUNT + 3)) {
	speed.push(await typeQuery(q));
	await clear();
}
result.speed = speed.slice(3);
result.speedSummary = speedSummary(result.speed);
log("speed", JSON.stringify(result.speedSummary));

// --- found: the right file among the files listed ---
// A taller page, the same for every tool, so the first ten results are drawn (Omnisearch draws rows as they scroll into view).
await close();
await cdp.send("Emulation.setDeviceMetricsOverride", {
	width: Number(process.env.VP_W ?? 1400),
	height: Number(process.env.VP_H ?? 2400),
	deviceScaleFactor: Number(process.env.VP_DPR ?? 1),
	mobile: false,
});
await open();
const truth = readTruth(join(WORK, "vaults", `${vault}.truth.jsonl`));
const cases = fileQueries(truth, join(WORK, "vaults", vault), { perKind: PER_KIND, seed: SEED });
const noExt = (p) => p.normalize("NFC").replace(/\.[^./]+$/, "");
const found = [];
for (const c of cases) {
	const r = await typeQuery(c.q);
	const files = r.rows.filter((k) => k.startsWith("file:")).map((k) => k.slice(5).normalize("NFC"));
	const want = c.want.map(noExt);
	const hit = (k) => want.some((w) => w === k || w.endsWith(`/${k}`));
	const fileRank = files.findIndex(hit);
	const rowRank = r.rows.findIndex((k) => k.startsWith("file:") && hit(k.slice(5).normalize("NFC")));
	found.push({
		...c,
		fileRank: fileRank < 0 ? null : fileRank + 1,
		rowRank: rowRank < 0 ? null : rowRank + 1,
		files: files.length,
		notesAbove: rowRank < 0 ? null : r.rows.slice(0, rowRank).filter((k) => !k.startsWith("file:")).length,
		finalMs: r.finalMs,
		freezeMs: r.freezeMs,
		top: r.rows.slice(0, 12),
	});
	await clear();
}
await close();
await cdp.send("Emulation.clearDeviceMetricsOverride");
result.found = found;
const byKind = {};
for (const f of found) {
	const k = (byKind[f.kind] ??= { n: 0, top1: 0, top3: 0, top10: 0, any: 0 });
	k.n++;
	if (f.fileRank !== null) {
		k.any++;
		if (f.fileRank <= 1) k.top1++;
		if (f.fileRank <= 3) k.top3++;
		if (f.fileRank <= 10) k.top10++;
	}
}
result.foundByKind = byKind;
result.foundSpeed = speedSummary(found.map((f) => ({ ...f, rows: [1], freezes: f.freezeMs > 0 ? 1 : 0 })));
log("found", JSON.stringify(byKind));

// --- memory and storage ---
await cdp.send("HeapProfiler.enable");
await cdp.send("HeapProfiler.collectGarbage");
await sleep(4000);
await cdp.send("HeapProfiler.collectGarbage");
await sleep(1000);
result.mainHeapMB = (await cdp.send("Runtime.getHeapUsage")).usedSize / 1048576;
const ids = pids();
const procs = ids.map((pid) => {
	const cmd = execFileSync("ps", ["-o", "command=", "-p", pid]).toString();
	const rss = Number(execFileSync("ps", ["-o", "rss=", "-p", pid]).toString().trim()) / 1024;
	let footprint = null;
	if (process.platform === "darwin") {
		const m = execFileSync("footprint", ["-p", pid])
			.toString()
			.match(/phys_footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
		if (m) footprint = Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]];
	}
	// The GPU process is a plain helper on macOS: told by its type, not its name.
	const kind = /--type=gpu-process/.test(cmd) ? "GPU" : (cmd.match(/\((\w+)\)/)?.[1] ?? "main");
	return { kind, rss, footprint };
});
result.memory = {
	rssMB: procs.reduce((a, p) => a + p.rss, 0),
	footprintMB: procs.reduce((a, p) => a + (p.footprint ?? 0), 0),
	rendererFootprintMB: procs.filter((p) => p.kind === "Renderer").reduce((a, p) => a + (p.footprint ?? 0), 0),
	gpuFootprintMB: procs.filter((p) => p.kind === "GPU").reduce((a, p) => a + (p.footprint ?? 0), 0),
};
result.workers = await workerHeaps().catch((e) => String(e));
if (isJet)
	result.ocrWorker = await ev(
		`const p = app.plugins.plugins["jet-search"]; return { running: !!p.ocrPacks?.client?.running, run: p.ocrRun?.state() ?? null, outcomes: window.__ocrOutcomes ?? null };`,
	);
log("memory", JSON.stringify(result.memory), JSON.stringify(result.workers), JSON.stringify(result.ocrWorker ?? null));
result.stored = await ev(
	isJet
		? `const s = await app.plugins.plugins["jet-search"].files.stats(); return { indexBytes: s.bytes, files: s.files, indexed: s.indexed, failed: s.failed, skipped: s.skipped, ocr: s.ocr ?? null };`
		: `let bytes = 0, files = 0; try { const dir = app.vault.configDir + "/plugins/text-extractor/cache"; for (const f of (await app.vault.adapter.list(dir)).files) { files++; bytes += (await app.vault.adapter.stat(f))?.size ?? 0; } } catch {} return { cacheBytes: bytes, cacheFiles: files };`,
);
log("memory", JSON.stringify(result.memory), JSON.stringify(result.stored));

console.log(out(AGAIN ? "again-" : ""));
console.log(JSON.stringify({ build: { ...result.build, last: undefined }, speed: result.speedSummary, found: byKind }));
cdp.close();
