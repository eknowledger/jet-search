// Measures one search tool in a running Obsidian (see launch.mjs), through its real window.
//   node measure.mjs <adapter> <vault> speed|quality|quality-auto|mem|start [--count N] [--gap MS] [--reloads N]
// speed:   each typed query, one key every GAP ms; time from the last key to the last change of the result list (painted),
//          the longest main-thread freeze while typing, and the first search after launch, on its own.
// quality: each case typed the same way; the top results are read and compared with the right answer.
// start:   the window reloaded with the index saved, several times: when the layout is ready, when the tool's plugin
//          has loaded, and when its index answers (searchable) and covers every note (full), from the page's start.
import { execFileSync } from "node:child_process";
import { pids } from "./launch.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import { ADAPTERS } from "./adapters.mjs";
import { connect } from "./cdp.mjs";
import { REPO, WORK, press, sleep, typeChar } from "./lib.mjs";
import { QUALITY, autoQuality, speedQueries } from "./queries.mjs";

const [name, vault, mode, ...rest] = process.argv.slice(2);
const opt = (k, d) => (rest.includes(k) ? Number(rest[rest.indexOf(k) + 1]) : d);
const COUNT = opt("--count", 30);
const GAP = opt("--gap", 110);
const QUIET = opt("--quiet", 700);
const SEED = opt("--seed", 7);
const RELOADS = opt("--reloads", 6);
const A = ADAPTERS[name];
if (!A || !["speed", "quality", "quality-auto", "mem", "start"].includes(mode))
	throw new Error("usage: measure.mjs <adapter> <vault> speed|quality|quality-auto|mem|start");

const cdp = await connect();
const ev = (s) => cdp.evaluate(s);

const INSTALL = (root) => `
  if (window.__cmp?.mo) window.__cmp.mo.disconnect();
  const S = (window.__cmp = { muts: [], paints: [], keys: [], long: [] });
  const sel = ${JSON.stringify(root)};
  S.mo = new MutationObserver((ms) => {
    if (!ms.some((m) => (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest?.(sel))) return;
    S.muts.push(performance.now());
    requestAnimationFrame(() => S.paints.push(performance.now()));
  });
  S.mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener("keydown", (e) => S.keys.push(e.timeStamp), true);
  if (!window.__cmpLong) { window.__cmpLong = true; new PerformanceObserver((l) => l.getEntries().forEach((e) => S.long.push([e.startTime, e.duration]))).observe({ type: "longtask" }); }
  return 1;`;

const open = async () => {
	await ev(`const f = app.vault.getMarkdownFiles()[0]; const l = app.workspace.getLeaf(false); await l.openFile(f); app.workspace.setActiveLeaf(l, { focus: true }); await new Promise((r) => setTimeout(r, 300));
	  app.commands.executeCommandById(${JSON.stringify(A.open)});
	  for (let i = 0; i < 100 && !document.querySelector(${JSON.stringify(A.input)}); i++) await new Promise((r) => setTimeout(r, 50));
	  const el = document.querySelector(${JSON.stringify(A.input)}); if (!el) throw new Error("no input for ${name}"); el.focus(); return 1;`);
	await sleep(400);
	await ev(INSTALL(A.root));
};
const clear = async () => {
	if (A.api) return;
	if (A.editor) {
		// An editor box (Jet's is CodeMirror) keeps its text in its own state, not in a value: it is cleared as a
		// person does, select all and delete.
		await cdp.send("Input.dispatchKeyEvent", {
			type: "rawKeyDown",
			key: "a",
			code: "KeyA",
			windowsVirtualKeyCode: 65,
			modifiers: process.platform === "darwin" ? 4 : 2,
			commands: ["selectAll"],
		});
		await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
		await press(cdp, "Backspace");
		await sleep(QUIET + 300);
		return;
	}
	await ev(
		`const el = document.querySelector(${JSON.stringify(A.input)}); el.focus(); el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); return 1;`,
	);
	await sleep(QUIET + 300);
};
const settle = (t0) =>
	ev(`const S = window.__cmp; const start = performance.now();
	  await new Promise((res) => { const tick = () => { const last = S.paints.at(-1) ?? 0; const now = performance.now(); if (now - Math.max(last, ${t0}) > ${QUIET} || now - start > 9000) res(); else setTimeout(tick, 40); }; tick(); });
	  return { keys: S.keys.slice(), paints: S.paints.slice(), muts: S.muts.slice(), long: S.long.slice(), rows: ${A.rows}, capped: performance.now() - start > 8900 };`);

const reset = () =>
	ev(
		`const S = window.__cmp; S.muts.length = 0; S.paints.length = 0; S.keys.length = 0; S.long.length = 0; return 1;`,
	);

const typeQuery = async (q) => {
	await reset();
	for (const ch of q) {
		await typeChar(cdp, ch);
		await sleep(GAP);
	}
	const t0 = await ev(`return window.__cmp.keys.at(-1) ?? 0;`);
	const r = await settle(t0);
	const first = r.keys[0] ?? t0;
	const after = r.paints.filter((t) => t >= t0);
	const mafter = r.muts.filter((t) => t >= t0);
	const long = r.long.filter(([s]) => s >= first - 60);
	return {
		q,
		finalMs: after.length ? after.at(-1) - t0 : null,
		firstMs: after.length ? after[0] - t0 : null,
		engineMs: mafter.length ? mafter.at(-1) - t0 : null,
		freezeMs: long.length ? Math.max(...long.map(([, d]) => d)) : 0,
		freezes: long.length,
		top: r.rows.slice(0, 10),
		count: r.rows.length,
		capped: r.capped,
	};
};

const rssMB = () => {
	const ids = pids();
	const out = execFileSync("ps", ["-o", "rss=", "-p", ids.join(",")])
		.toString()
		.trim()
		.split("\n");
	return out.reduce((a, x) => a + Number(x), 0) / 1024;
};
// The physical footprint (macOS) of the renderer processes, or with `all` of every process of this Obsidian.
const footprintMB = (all = false) => {
	if (process.platform !== "darwin") return null;
	const ids = pids();
	let total = 0;
	for (const pid of ids) {
		const cmd = execFileSync("ps", ["-o", "command=", "-p", pid]).toString();
		if (!all && !cmd.includes("(Renderer)")) continue;
		const m = execFileSync("footprint", ["-p", pid])
			.toString()
			.match(/phys_footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
		if (m) total += Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]];
	}
	return total;
};
const pct = (xs, p) => {
	const s = xs.filter((x) => x != null).sort((a, b) => a - b);
	return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null;
};

const result = { adapter: name, label: A.label, vault, mode, gap: GAP, quiet: QUIET };
result.version = await ev(
	`return JSON.stringify({ obsidian: require("electron").ipcRenderer.sendSync("version"), plugins: Object.fromEntries(Object.entries(app.plugins.manifests).map(([k, m]) => [k, m.version])) })`,
);
result.notes = await ev(`return app.vault.getMarkdownFiles().length;`);

if (A.api && !mode.startsWith("quality")) throw new Error(`${name} is measured for quality only`);
if (mode === "speed") {
	const demo = join(REPO, "demo-vault");
	const queries = speedQueries(demo, COUNT + 3);
	await open();
	const rows = [];
	for (const q of queries) {
		rows.push(await typeQuery(q));
		await clear();
	}
	result.cold = rows[0];
	const warm = rows.slice(3);
	result.warm = warm;
	const f = warm.map((x) => x.finalMs);
	result.summary = {
		finalP50: pct(f, 50),
		finalP95: pct(f, 95),
		finalMax: pct(f, 100),
		firstP50: pct(
			warm.map((x) => x.firstMs),
			50,
		),
		freezeMax: Math.max(...warm.map((x) => x.freezeMs)),
		freezeP95: pct(
			warm.map((x) => x.freezeMs),
			95,
		),
		queriesWithFreeze: warm.filter((x) => x.freezes > 0).length,
		cappedQueries: warm.filter((x) => x.capped).length,
		unchanged: warm.filter((x) => x.finalMs == null).length,
	};
	result.rssMB = rssMB();
} else if (mode === "mem") {
	// A relaunch with the index already saved: open the tool, one search, collect garbage, read the memory of every Obsidian process.
	// MEM_NO_SEARCH=1 opens nothing: Obsidian alone, the baseline a plugin's memory is read against.
	if (!process.env.MEM_NO_SEARCH) {
		await open();
		await typeQuery("kitchen");
		await clear();
	}
	await cdp.send("HeapProfiler.enable");
	await cdp.send("HeapProfiler.collectGarbage");
	await sleep(4000);
	await cdp.send("HeapProfiler.collectGarbage");
	await sleep(1000);
	result.rssMB = rssMB();
	result.mainHeapMB = (await cdp.send("Runtime.getHeapUsage")).usedSize / 1048576;
	// The renderer process holds the page and Jet's worker: its physical footprint (macOS) is steadier than RSS.
	result.footprintMB = footprintMB();
	// Every process: the main one, the renderer (with the tools' workers, which are threads in it), GPU and helpers.
	result.footprintAllMB = footprintMB(true);
	// Each process on its own (main, renderer, gpu-process, utility), to see which one holds the memory.
	if (process.platform === "darwin")
		result.procs = pids().map((pid) => {
			const cmd = execFileSync("ps", ["-o", "command=", "-p", pid]).toString();
			const type = cmd.match(/--type=([a-z-]+)/)?.[1] ?? "main";
			const m = execFileSync("footprint", ["-p", pid])
				.toString()
				.match(/phys_footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
			return { type, mb: m ? Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]] : null };
		});
} else if (mode === "start") {
	// Each reload runs Obsidian's start again in the same window, with the tool's index saved by the first launch.
	// A recorder set before the page's own scripts polls every 5 ms; times are from the page's start. A tool that
	// opens its index only on the first search (A.start.kick) is asked at once when the layout is ready, as if a
	// search came then. The longest main-thread task is taken up to the full index (or the layout, without one).
	const st = A.start ?? {};
	const recorder = `(() => {
	  const S = (window.__start = { layout: null, loaded: null, searchable: null, full: null, long: [], end: false });
	  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => S.long.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true }); } catch {}
	  const t0 = performance.now();
	  const tick = () => {
	    try {
	      const now = performance.now();
	      if (S.layout === null && window.app?.workspace?.layoutReady) S.layout = now;
	      const p = ${JSON.stringify(st.id ?? null)} && window.app?.plugins?.plugins?.[${JSON.stringify(st.id ?? "")}];
	      if (S.loaded === null && p?._loaded) S.loaded = now;
	      if (!S.kicked && S.layout !== null && S.loaded !== null) { S.kicked = true; ${st.kick ?? ""} }
	      if (S.searchable === null && p && (${st.searchable ?? "false"})) S.searchable = now;
	      if (S.full === null && p && (${st.full ?? "false"})) S.full = now;
	      if (S.layout !== null && (${st.full ? "S.full !== null" : "now - S.layout > 3000"})) S.end = true;
	      if (now - t0 > 120000) S.end = true;
	    } catch {}
	    if (!S.end) setTimeout(tick, 5);
	  };
	  tick();
	})();`;
	await cdp.send("Page.enable");
	const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: recorder });
	const runs = [];
	for (let i = 0; i < RELOADS; i++) {
		await cdp.send("Page.reload", { ignoreCache: false });
		let r = null;
		for (let k = 0; k < 1300 && !r; k++) {
			await sleep(100);
			r = await ev(`const S = window.__start; if (!S?.end) return null; const until = S.full ?? S.layout;
			  return { layoutMs: S.layout, loadedMs: S.loaded, searchableMs: S.searchable ?? S.full, fullMs: S.full, longestTaskMs: Math.max(0, ...S.long.filter(([t]) => t <= until).map(([, d]) => d)) };`).catch(
				() => null,
			);
		}
		runs.push(r);
		await sleep(3000);
	}
	await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
	result.reloads = runs;
	// The first reload is a warm-up (files the first launch left to write); the summary is the median of the rest.
	const rest = runs.slice(1).filter(Boolean);
	const med = (k) =>
		pct(
			rest.map((x) => x[k]),
			50,
		);
	result.summary = {
		layoutMs: med("layoutMs"),
		loadedMs: med("loadedMs"),
		searchableMs: med("searchableMs"),
		fullMs: med("fullMs"),
		longestTaskMs: med("longestTaskMs"),
		runs: rest.length,
	};
} else {
	if (!A.api) await open();
	const out = [];
	const walk = (d) =>
		readdirSync(d, { withFileTypes: true }).flatMap((e) =>
			e.name.startsWith(".")
				? []
				: e.isDirectory()
					? walk(join(d, e.name))
					: e.name.endsWith(".md")
						? [join(d, e.name)]
						: [],
		);
	const holding = (text) =>
		walk(join(WORK, "vaults", vault))
			.filter((p) => readFileSync(p, "utf8").toLowerCase().includes(text.toLowerCase()))
			.map((p) => p.slice(join(WORK, "vaults", vault).length + 1));
	const auto = mode === "quality-auto";
	const cases = auto
		? autoQuality(join(WORK, "vaults", vault), 25, SEED).filter(
				(c) => A.kind !== "names" || c.group.startsWith("title"),
			)
		: QUALITY;
	for (const c of cases) {
		const r = A.api ? { top: await ev(A.api(c.q)), count: 10 } : await typeQuery(c.q);
		c.want =
			c.want ??
			(c.wantPrefix
				? walk(join(WORK, "vaults", vault))
						.map((p) => p.slice(join(WORK, "vaults", vault).length + 1))
						.filter((p) => p.startsWith(c.wantPrefix))
				: holding(c.wantText));
		const want = c.want.map((w) => w.normalize("NFC"));
		const rank = r.top.findIndex((k0) => {
			const k = k0.normalize("NFC");
			return want.some((w) => w === k || w.endsWith("/" + k) || k.endsWith("/" + w));
		});
		out.push({
			id: c.id,
			group: c.group,
			q: c.q,
			rank: rank < 0 ? null : rank + 1,
			pass: rank >= 0 && rank < 3,
			top: r.top,
			count: r.count,
		});
		await clear();
	}
	result.quality = out;
}
mkdirSync(join(WORK, "out"), { recursive: true });
const file = join(
	WORK,
	"out",
	`${name}-${vault}-${mode}${mode === "quality-auto" && SEED !== 7 ? `-s${SEED}` : ""}.json`,
);
writeFileSync(file, JSON.stringify(result, null, 1));
console.log(file);
console.log(JSON.stringify(result.summary ?? result.quality?.map((x) => `${x.id}:${x.rank ?? "-"}`)));
cdp.close();
