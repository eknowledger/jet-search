// Waits until the tool's index is complete and prints how long that took from the moment the plugin was enabled (ms).
//   node ready.mjs <adapter> [timeoutSeconds]
import { connect } from "./cdp.mjs";
const [name, to = "1500"] = process.argv.slice(2);
const SCRIPTS = {
	// Jet's plugin object is there before its onload has made the feeder: wait for both.
	jet: `let p = app.plugins.plugins["jet-search"];
	  for (let i = 0; i < 600 && !p?.feeder; i++) { await new Promise((r) => setTimeout(r, 50)); p = app.plugins.plugins["jet-search"]; }
	  await p.feeder.ensure();
	  for (let i = 0; i < ${Number(to) * 20} && (p.feeder.progress || p.data.indexedAt === null); i++) await new Promise((r) => setTimeout(r, 50));
	  return p.feeder.progress || p.data.indexedAt === null ? null : performance.now() - (window.__enableAt ?? performance.now());`,
	"jet-meaning": `const p = app.plugins.plugins["jet-search"]; await p.feeder.ensure();
	  for (let i = 0; i < 1200 && (p.feeder.progress || p.data.indexedAt === null); i++) await new Promise((r) => setTimeout(r, 50));
	  if (!p.meaning.available()) await p.meaning.install();
	  for (let i = 0; i < 1800 && (p.feeder.meaningProgress || !p.meaning.available()); i++) await new Promise((r) => setTimeout(r, 100));
	  Object.assign(p.data.settings, { preview: true, excerpts: true, answers: true, questionShows: "both", bothLayout: "groups", meaning: true, meaningLong: false });
	  await p.save(); await new Promise((r) => setTimeout(r, 500));
	  return p.meaning.available() ? performance.now() - (window.__enableAt ?? 0) : null;`,
	"smart-connections": `const e = app.plugins.plugins["smart-connections"].env; const t0 = performance.now();
	  for (let i = 0; i < ${Number(to) * 5}; i++) { const it = Object.values(e.smart_sources?.items ?? {}); if (it.length > 0 && it.filter((s) => s.vec).length >= it.length - 2) { await new Promise((r) => setTimeout(r, 2000)); return performance.now(); } await new Promise((r) => setTimeout(r, 200)); }
	  return null;`,
	omnisearch: `const o = app.plugins.plugins.omnisearch; const total = app.vault.getMarkdownFiles().length; let stable = 0, prev = -1;
	  for (let i = 0; i < ${Number(to) * 10}; i++) {
	    const n = o.searchEngine.minisearch.documentCount;
	    if (n >= total && n === prev) { if (++stable >= 10) return performance.now() - (window.__enableAt ?? 0) - 1000; } else stable = 0;
	    prev = n; await new Promise((r) => setTimeout(r, 100));
	  }
	  return null;`,
	// Fast Find 10K: its indexer says done once the worker has taken every note it was sent (the engine's own count).
	// Ready when it is done and that count covers every note in the vault.
	"fast-find": `const total = app.vault.getMarkdownFiles().length;
	  for (let i = 0; i < ${Number(to) * 20}; i++) {
	    const s = app.plugins.plugins["fast-find"]?.indexer?.status;
	    if (s?.done && s.indexed >= total) return performance.now() - (window.__enableAt ?? 0);
	    await new Promise((r) => setTimeout(r, 50));
	  }
	  return null;`,
};
// Files: Jet's notes index first (files.mjs turns Files on and times the files); Omnisearch reads its files
// as it starts, so the build is timed by files.mjs from the moment the vault was trusted.
SCRIPTS["jet-files"] = SCRIPTS["jet-files-text"] = SCRIPTS.jet;
// The longest main-thread task of the build, from the moment the plugin was enabled (the Long Tasks report, which
// keeps the tasks from before this script started).
const withTasks = (body) => `const L = [];
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => L.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true }); } catch {}
  const ms = await (async () => { ${body} })();
  await new Promise((r) => setTimeout(r, 100));
  const from = window.__enableAt ?? 0;
  return { ms, longest: Math.max(0, ...L.filter(([t]) => t >= from && (typeof ms !== "number" || t <= from + ms)).map(([, d]) => d)) };`;
const c = await connect();
const r = SCRIPTS[name] ? await c.evaluate(withTasks(SCRIPTS[name])) : { ms: 0, longest: null };
console.log(JSON.stringify({ adapter: name, buildMs: r.ms, longestTaskMs: r.longest }));
c.close();
