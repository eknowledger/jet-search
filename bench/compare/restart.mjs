// Restart of Obsidian with the tool's index already saved: quits Obsidian, starts it again on the same profile and
// vault id, and times (wall clock, from the start command, and from the page's start) when the layout is ready, when the plugin has loaded,
// when a search typed at once answers (first rows drawn), when it settles, and when the index is fully ready.
//   node restart.mjs <jet|fast-find|core-switcher> <vault> <vaultId> [runs] [out.json]
// vaultId is the one the vault was first started with (launch.mjs start), so Obsidian finds the tool's saved index.
// core-switcher is Obsidian with no plugin, searched with its Quick Switcher.
// The search is opened as soon as the plugin has loaded and "kitchen" is put in the box in one go (Input.insertText).
// Jet opens its saved index on that first search, as it does for a person. Times are as seen by the probe: it polls
// the page every 5 ms from the moment the debugging port answers.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "./adapters.mjs";
import { connect } from "./cdp.mjs";
import { start, stop, PORT } from "./launch.mjs";
import { WORK } from "./lib.mjs";
const [tool, vault, vaultId, runsArg = "3", outArg] = process.argv.slice(2);
if (!["jet", "fast-find", "core-switcher"].includes(tool) || !vault || !vaultId)
	throw new Error("usage: node restart.mjs <jet|fast-find|core-switcher> <vault> <vaultId> [runs] [out.json]");
const outFile = outArg ?? join(WORK, "out", `${tool}-${vault}-restart.json`);
mkdirSync(join(outFile, ".."), { recursive: true });
const A = ADAPTERS[tool];
const ID = { jet: "jet-search", "fast-find": "fast-find", "core-switcher": null }[tool];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const connectPage = async () => {
	for (let i = 0; i < 600; i++) {
		try {
			return await connect();
		} catch {
			await sleep(25);
		}
	}
	throw new Error(`no page on port ${PORT}`);
};
const QUERY = "kitchen";
const runs = [];
for (let i = 0; i < Number(runsArg); i++) {
	await stop();
	await sleep(1500);
	const t0 = Date.now();
	await start(vault, vaultId);
	const portAt = Date.now() - t0;
	const c = await connectPage();
	const connectAt = Date.now() - t0;
	// Layout and plugin load, polled every 5 ms; a trust dialog (should not appear) is clicked.
	const boot =
		await c.evaluate(`const wait = (ms) => new Promise((r) => setTimeout(r, ms)); let layout = null, loaded = null;
	  for (let k = 0; k < 24000; k++) {
	    const b = [...document.querySelectorAll(".mod-trust-folder button")].find((b) => !b.classList.contains("mod-cancel")); if (b) b.click();
	    if (layout === null && window.app?.workspace?.layoutReady) layout = Date.now();
	    const p = ${JSON.stringify(ID)} ? window.app?.plugins?.plugins?.[${JSON.stringify(ID ?? "")}] : true;
	    if (loaded === null && (p === true ? layout !== null : p?._loaded)) loaded = Date.now();
	    if (layout !== null && loaded !== null) break;
	    await wait(5);
	  }
	  return { layout, loaded, pageStart: Math.round(performance.timeOrigin) };`);
	// Open the search and put the query in; record every paint of the result list (wall clock).
	await c.evaluate(`app.commands.executeCommandById(${JSON.stringify(A.open)});
	  for (let k = 0; k < 2000 && !document.querySelector(${JSON.stringify(A.input)}); k++) await new Promise((r) => setTimeout(r, 5));
	  const el = document.querySelector(${JSON.stringify(A.input)}); if (!el) throw new Error("no input");
	  (el.querySelector?.(".cm-content") ?? el).focus();
	  const S = (window.__rl = { paints: [], rowsAt: null, sent: null, before: null });
	  const sel = ${JSON.stringify(A.root)};
	  new MutationObserver((ms) => {
	    if (!ms.some((m) => (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest?.(sel))) return;
	    requestAnimationFrame(() => { const t = Date.now(); S.paints.push(t); if (S.rowsAt === null && S.sent !== null) { const rs = ${A.rows}; if (rs.length > 0 && JSON.stringify(rs) !== S.before) S.rowsAt = t; } });
	  }).observe(document.body, { childList: true, subtree: true, characterData: true });
	  return 1;`);
	const openedAt = Date.now() - t0;
	await c.evaluate(`window.__rl.before = JSON.stringify(${A.rows}); window.__rl.sent = Date.now(); return 1;`);
	await c.send("Input.insertText", { text: QUERY });
	const res =
		await c.evaluate(`const S = window.__rl, wait = (ms) => new Promise((r) => setTimeout(r, ms)); const began = Date.now();
	  while (Date.now() - began < 60000) { const last = S.paints.at(-1) ?? S.sent; if (S.rowsAt !== null && Date.now() - last > 700) break; await wait(20); }
	  const rows = ${A.rows};
	  let full = null; const id = ${JSON.stringify(ID)};
	  if (id) { const p = app.plugins.plugins[id]; const total = app.vault.getMarkdownFiles().length;
	    for (let k = 0; k < 6000; k++) {
	      const ok = id === "jet-search" ? p.feeder.live && !p.feeder.progress : p.indexer?.status.done && p.indexer.status.indexed >= total;
	      if (ok) { full = Date.now(); break; } await wait(20); } }
	  const box = document.querySelector(${JSON.stringify(A.input)}); const typed = box.value ?? box.querySelector(".cm-content")?.textContent ?? "";
	  return { sent: S.sent, rowsAt: S.rowsAt, settled: S.paints.filter((t) => t >= S.sent).at(-1) ?? null, full, rows: rows.length, typed };`);
	const rel = (t) => (t == null ? null : t - t0);
	const r = {
		portMs: portAt,
		connectMs: connectAt,
		pageStartMs: rel(boot.pageStart),
		layoutMs: rel(boot.layout),
		loadedMs: rel(boot.loaded),
		openedMs: openedAt,
		sentMs: rel(res.sent),
		answerMs: rel(res.rowsAt),
		settledMs: rel(res.settled),
		fullMs: rel(res.full),
		answerAfterSentMs: res.rowsAt == null ? null : res.rowsAt - res.sent,
		rows: res.rows,
		typed: res.typed,
	};
	// From the page's start (Electron's own start and the profile patch before it left out), as the start mode has it.
	for (const k of ["layoutMs", "loadedMs", "answerMs", "settledMs", "fullMs"])
		r[k.replace("Ms", "FromPageMs")] = r[k] == null || r.pageStartMs == null ? null : r[k] - r.pageStartMs;
	console.log(JSON.stringify(r));
	runs.push(r);
	c.close();
}
await stop();
const med = (k) => {
	const xs = runs
		.map((r) => r[k])
		.filter((x) => x != null)
		.sort((a, b) => a - b);
	return xs.length ? xs[Math.floor(xs.length / 2)] : null;
};
const summary = Object.fromEntries(
	[
		"layoutMs",
		"loadedMs",
		"answerMs",
		"settledMs",
		"fullMs",
		"answerAfterSentMs",
		"layoutFromPageMs",
		"loadedFromPageMs",
		"answerFromPageMs",
		"settledFromPageMs",
		"fullFromPageMs",
	].map((k) => [k, med(k)]),
);
writeFileSync(outFile, JSON.stringify({ tool, vault, query: QUERY, runs, summary }, null, 1));
console.log(JSON.stringify(summary));
