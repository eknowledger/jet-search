// Index build time, from the moment the plugin is enabled, in the Obsidian that launch.mjs started.
//   node build-time.mjs <jet|fast-find> <fresh|read> [out.json]
// fresh: the plugin was enabled by the trust click (trust.mjs set window.__enableAt); the vault is new to this
//        profile, so Obsidian reads its metadata at the same time.
// read:  the vault was opened with no plugin enabled (prep.mjs --off); this waits until Obsidian's metadata cache is
//        clean (every file read), 3 s more, then enables the plugin itself and times from there.
// Two times: "ready" as the harness's ready.mjs has it (Jet: no build progress and indexedAt set; Fast Find: indexer
// done with every note), and for Jet "full": also no change waiting to be sent (dirty, flush timer), no first build or
// catch-up running, and no call to its worker still out, for 3 s in a row (full = when that stretch began).
// For Jet it also counts what the plugin sent its worker after "ready" (notes sent again).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "./cdp.mjs";
import { WORK } from "./lib.mjs";
const [tool, how, outArg] = process.argv.slice(2);
if (!["jet", "fast-find"].includes(tool) || !["fresh", "read"].includes(how))
	throw new Error("usage: node build-time.mjs <jet|fast-find> <fresh|read> [out.json]");
const outFile = outArg ?? join(WORK, "out", `${tool}-build-${how}.json`);
mkdirSync(join(outFile, ".."), { recursive: true });
const ID = { jet: "jet-search", "fast-find": "fast-find" }[tool];
const c = await connect();
const script = `
  const L = [];
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => L.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true }); } catch {}
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const how = ${JSON.stringify(how)}, id = ${JSON.stringify(ID)};
  const info = { how };
  if (how === "read") {
    for (let i = 0; i < 600 && !(app.workspace.layoutReady); i++) await wait(50);
    const t0 = performance.now();
    await new Promise((res) => { const mc = app.metadataCache; if (typeof mc.onCleanCache === "function") mc.onCleanCache(res); else res(); setTimeout(res, 120000); });
    info.metadataCleanMs = performance.now() - t0;
    await wait(3000);
    if (!app.plugins.isEnabled()) await app.plugins.setEnable(true);
    window.__enableAt = performance.now();
    await app.plugins.enablePluginAndSave(id);
  }
  const from = window.__enableAt;
  if (from == null) throw new Error("no __enableAt: the plugin was not enabled by the trust click");
  const total = app.vault.getMarkdownFiles().length;
  info.notes = total;
  let readyAt = null, fullAt = null;
  if (id === "jet-search") {
    let p = app.plugins.plugins[id];
    for (let i = 0; i < 1200 && !p?.feeder; i++) { await wait(50); p = app.plugins.plugins[id]; }
    const f = p.feeder, cl = f.client;
    let out = 0; const sent = { calls: {}, notes: {} };
    const orig = cl.call.bind(cl);
    cl.call = (req) => {
      out++;
      if (readyAt !== null) { sent.calls[req.op] = (sent.calls[req.op] ?? 0) + 1; if (req.notes) sent.notes[req.op] = (sent.notes[req.op] ?? 0) + req.notes.length; }
      return orig(req).finally(() => { out--; });
    };
    f.ensure().catch(() => {});
    let clearSince = null;
    for (let i = 0; i < 12000; i++) {
      const now = performance.now();
      const built = !f.progress && p.data.indexedAt !== null;
      if (built && readyAt === null) readyAt = now;
      const clear = built && !f.busy && f.dirty.size === 0 && f.flushTimer === null && out === 0;
      if (clear) { clearSince ??= now; if (now - clearSince >= 3000) { fullAt = clearSince; break; } } else clearSince = null;
      await wait(20);
    }
    info.sentAfterReady = sent;
  } else {
    const p = app.plugins.plugins[id];
    for (let i = 0; i < 12000; i++) {
      const s = app.plugins.plugins[id]?.indexer?.status;
      if (s?.done && s.indexed >= total) { readyAt = performance.now(); break; }
      await wait(50);
    }
    fullAt = readyAt;
    info.status = JSON.parse(JSON.stringify(app.plugins.plugins[id]?.indexer?.status ?? null));
  }
  await wait(100);
  const upto = (t) => Math.max(0, ...L.filter(([s]) => s >= from && (t == null || s <= t)).map(([, d]) => d));
  return { ...info, readyMs: readyAt === null ? null : readyAt - from, fullMs: fullAt === null ? null : fullAt - from,
    longestTaskToReadyMs: upto(readyAt), longestTaskToFullMs: upto(fullAt),
    longestTaskReadyToFullMs: readyAt === null || fullAt === null ? null : Math.max(0, ...L.filter(([s]) => s >= readyAt && s <= fullAt).map(([, d]) => d)),
    obsidian: require("electron").ipcRenderer.sendSync("version"), version: app.plugins.manifests[id]?.version };`;
const r = await c.evaluate(script);
r.tool = tool;
writeFileSync(outFile, JSON.stringify(r, null, 1));
console.log(JSON.stringify(r));
c.close();
