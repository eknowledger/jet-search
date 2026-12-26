import { App } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diag } from "../../src/diag/diag";
import { JetFiles } from "../../src/files/files";
import { wantsOf } from "../../src/files/ui/session";
import type { DocConfig } from "../../src/files/worker/protocol";

describe("the files handle the window uses", () => {
	it("opens the worker's index with the settings it follows, once", async () => {
		const files = new JetFiles(new App() as never, "vault-1", () => []);
		files.config = () => ({ maxFileBytes: 50 * 1024 * 1024 });
		const opened: Array<[string, DocConfig | undefined]> = [];
		const client = files.client as unknown as Record<string, unknown>;
		// A started worker (the test stands in for it).
		Object.defineProperty(client, "running", { get: () => true });
		client.open = (id: string, c?: DocConfig) => (opened.push([id, c]), Promise.resolve({}));
		client.skipped = () => Promise.resolve([{ path: "a.pdf", reason: "password" }]);
		client.retry = () => Promise.resolve({ ok: true });
		expect(await files.skipped()).toEqual([{ path: "a.pdf", reason: "password" }]);
		await files.retry(["a.pdf"]);
		expect(opened).toEqual([["vault-1", { maxFileBytes: 50 * 1024 * 1024 }]]);
	});

	it("on a Mac, asks before each read whether a file is stored online only, from its blocks on disk", async () => {
		const app = new App() as unknown as { vault: { adapter: Record<string, unknown> } };
		const stats: Record<string, { size: number; blocks: number }> = {
			"/v/Cloud/plan.pdf": { size: 6832, blocks: 0 },
			"/v/Docs/lease.pdf": { size: 6832, blocks: 16 },
		};
		// Like Obsidian's adapter: its methods need it (`this`).
		app.vault.adapter = {
			basePath: "/v",
			getFullPath(this: { basePath: string }, p: string) {
				return `${this.basePath}/${p}`;
			},
			fsPromises: { stat: (f: string) => Promise.resolve(stats[f]) },
		};
		const files = new JetFiles(app as never, "vault-1", () => []);
		const opened: Array<DocConfig | undefined> = [];
		const client = files.client as unknown as Record<string, unknown>;
		Object.defineProperty(client, "running", { get: () => true });
		client.open = (_: string, c?: DocConfig) => (opened.push(c), Promise.resolve({}));
		client.skipped = () => Promise.resolve([]);
		await files.skipped();
		expect(opened[0]).toMatchObject({ onlineOnly: true });
		const online = files.client.onOnline as (p: string) => Promise<boolean>;
		expect(await online("Cloud/plan.pdf")).toBe(true);
		expect(await online("Docs/lease.pdf")).toBe(false);
	});

	it("sends a search before it starts the catch-up, so listing the vault never holds the first answer", async () => {
		const files = new JetFiles(new App() as never, "vault-1", () => []);
		const client = files.client as unknown as Record<string, unknown>;
		Object.defineProperty(client, "running", { get: () => true });
		const sent: string[] = [];
		client.open = () => Promise.resolve({});
		client.query = (text: string) => (sent.push(`query ${text}`), Promise.resolve(null));
		(files.feeder as unknown as { catchUp: () => Promise<void> }).catchUp = () => (
			sent.push("catch-up"),
			Promise.resolve()
		);
		await files.search("walnut");
		await Promise.resolve();
		expect(sent).toEqual(["query walnut", "catch-up"]);
	});

	it("lists the index's files for filters alone as a search does: asked first, then the catch-up starts", async () => {
		const files = new JetFiles(new App() as never, "vault-1", () => []);
		const client = files.client as unknown as Record<string, unknown>;
		Object.defineProperty(client, "running", { get: () => true });
		const sent: string[] = [];
		let busy = 0;
		files.onActivity = () => busy++;
		client.open = () => Promise.resolve({});
		const reply = { files: [{ path: "Atlas.pdf", pages: 3 }], total: 1, ms: 0, listed: 0 };
		client.list = (ask: unknown) => (sent.push(`list ${JSON.stringify(ask)}`), Promise.resolve(reply));
		(files.feeder as unknown as { catchUp: () => Promise<void> }).catchUp = () => (
			sent.push("catch-up"),
			Promise.resolve()
		);
		const ask = { keep: wantsOf([], null, 0).spec, order: "title" as const, limit: 20 };
		expect(await files.list(ask)).toEqual(reply);
		await Promise.resolve();
		expect(sent).toEqual([`list ${JSON.stringify(ask)}`, "catch-up"]);
		expect(busy).toBe(1);
	});

	it("looks again at files waiting for sync after a minute, ten minutes and an hour, and when asked", async () => {
		vi.useFakeTimers();
		try {
			const app = new App() as unknown as { vault: { getFileByPath(p: string): unknown } };
			app.vault.getFileByPath = (p: string) => ({ path: p, extension: "pdf", stat: { size: 1, mtime: 1 } });
			const files = new JetFiles(app as never, "vault-1", () => []);
			const client = files.client as unknown as Record<string, unknown>;
			Object.defineProperty(client, "running", { get: () => true });
			client.open = () => Promise.resolve({});
			let waiting = [{ path: "Cloud/plan.pdf", reason: "changing" }];
			client.skipped = () => Promise.resolve(waiting);
			client.retry = () => Promise.resolve({ ok: true });
			client.call = (r: { op: string }) =>
				Promise.resolve(r.op === "docs:stats" ? { syncing: waiting.length } : {});
			const touched: string[] = [];
			(files.feeder as unknown as { touch: (p: string) => void }).touch = (p: string) => touched.push(p);
			await files.stats();
			await vi.advanceTimersByTimeAsync(59_000);
			expect(touched).toEqual([]);
			await vi.advanceTimersByTimeAsync(2_000);
			expect(touched).toEqual(["Cloud/plan.pdf"]);
			await vi.advanceTimersByTimeAsync(600_000);
			expect(touched).toHaveLength(2);
			// Check now: at once.
			await files.retry(["Cloud/plan.pdf"]);
			expect(touched).toHaveLength(3);
			// Nothing waits any more: no timer is left.
			waiting = [];
			await files.stats();
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});
});

/**
 * A files handle on a stand-in worker: each open answers with the next of `opens` (its last again once
 * they run out); the worker starts at an open, as the client's does, and ends when the client stops it.
 */
const onStandIn = (opens: Array<"opens" | "fails">) => {
	const files = new JetFiles(new App() as never, "vault-1", () => []);
	const client = files.client as unknown as Record<string, unknown>;
	const seen = { opens: 0, stops: 0, catchUps: 0, running: false, configs: [] as DocConfig[] };
	Object.defineProperty(client, "running", { get: () => seen.running });
	client.open = (_: string, config: DocConfig) => {
		seen.configs.push(config);
		if (!seen.running) {
			seen.running = true;
			files.client.onStart?.();
		}
		const outcome = opens[Math.min(seen.opens++, opens.length - 1)];
		return outcome === "opens"
			? Promise.resolve({})
			: Promise.reject(new Error("Jet Search: the files index is held open by an older version of the plugin"));
	};
	client.stop = () => {
		seen.running = false;
		seen.stops++;
	};
	client.skipped = () => Promise.resolve([]);
	client.query = () => Promise.resolve(null);
	(files.feeder as unknown as { catchUp: () => Promise<void> }).catchUp = () => (seen.catchUps++, Promise.resolve());
	return { files, seen };
};

/** Whether a use of the files index answered (true) or failed (false). */
const answers = (p: Promise<unknown>): Promise<boolean> =>
	p.then(
		() => true,
		() => false,
	);

describe("an index that did not open", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		diag.reset();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("ends its worker and says so, and a later use opens it in a new worker and catches up", async () => {
		const { files, seen } = onStandIn(["fails", "opens"]);
		expect(await answers(files.search("walnut"))).toBe(false);
		expect(seen).toMatchObject({ opens: 1, stops: 1, running: false, catchUps: 0 });
		expect(diag.problems).toEqual([expect.objectContaining({ code: "files.open", level: "error", count: 1 })]);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(await answers(files.search("walnut"))).toBe(true);
		await Promise.resolve();
		expect(seen).toMatchObject({ opens: 2, stops: 1, running: true, catchUps: 1 });
	});

	it("is tried again 5 seconds, 30 seconds, then every 2 minutes after each failure, never on each use between", async () => {
		const { files, seen } = onStandIn(["fails"]);
		const triedAt: number[] = [];
		const start = Date.now();
		// A use each second for ten minutes, as typing or vault events would.
		for (let s = 0; s < 600; s++) {
			const before = seen.opens;
			await answers(files.skipped());
			if (seen.opens > before) triedAt.push((Date.now() - start) / 1000);
			await vi.advanceTimersByTimeAsync(1_000);
		}
		expect(triedAt).toEqual([0, 5, 35, 155, 275, 395, 515]);
		expect(seen.stops).toBe(triedAt.length);
		expect(diag.problems).toEqual([expect.objectContaining({ code: "files.open", count: triedAt.length })]);
	});

	it("waits from the start again once it has opened", async () => {
		const { files, seen } = onStandIn(["fails", "fails", "opens", "fails", "opens"]);
		await answers(files.skipped());
		await vi.advanceTimersByTimeAsync(5_000);
		await answers(files.skipped());
		await vi.advanceTimersByTimeAsync(30_000);
		expect(await answers(files.skipped())).toBe(true);
		// The worker goes away (it crashed or slept), and the next one cannot open: 5 seconds again, not 2 minutes.
		files.client.stop();
		await answers(files.skipped());
		expect(seen.opens).toBe(4);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(await answers(files.skipped())).toBe(true);
		expect(seen.opens).toBe(5);
	});

	it("opens as a last resort once its wait is the longest, notes it, then opens as before", async () => {
		const { files, seen } = onStandIn(["fails", "fails", "fails", "opens", "opens"]);
		for (const wait of [5_000, 30_000, 120_000]) {
			await answers(files.skipped());
			await vi.advanceTimersByTimeAsync(wait);
		}
		expect(await answers(files.skipped())).toBe(true);
		expect(seen.configs.map((c) => c.lastResort === true)).toEqual([false, false, false, true]);
		expect(diag.problems).toEqual([
			expect.objectContaining({ code: "files.open", count: 3 }),
			expect.objectContaining({ code: "files.open-last-resort", level: "warn" }),
		]);
		// The next worker opens as before.
		files.client.stop();
		expect(await answers(files.skipped())).toBe(true);
		expect(seen.configs[4]?.lastResort).toBeUndefined();
	});

	it("counts a worker that crashed while it opened as a failed open", async () => {
		const { files, seen } = onStandIn(["opens"]);
		const client = files.client as unknown as Record<string, unknown>;
		let crash = (): void => undefined;
		// The open never answers: the worker fails first (the client stops it, then says so).
		client.open = () => {
			seen.running = true;
			seen.opens++;
			return new Promise((_, reject) => {
				crash = () => {
					seen.running = false;
					reject(new Error("Jet Search: the files worker stopped"));
					files.client.onCrash?.("worker error");
				};
			});
		};
		const use = answers(files.skipped());
		crash();
		expect(await use).toBe(false);
		await answers(files.skipped());
		expect(seen.opens).toBe(1);
		expect(diag.problems).toEqual([expect.objectContaining({ code: "files.open" })]);
	});

	it("is not counted when the work started once it opened fails: that is noted, and the worker kept", async () => {
		const { files, seen } = onStandIn(["opens"]);
		files.onOpened = () => {
			throw new Error("scan and image search did not start");
		};
		expect(await answers(files.search("walnut"))).toBe(true);
		expect(await answers(files.skipped())).toBe(true);
		expect(seen).toMatchObject({ opens: 1, stops: 0, running: true });
		expect(diag.problems).toEqual([expect.objectContaining({ code: "files.opened", level: "warn" })]);
	});

	it("is not counted as a failure when Files was turned off while it opened", async () => {
		const { files, seen } = onStandIn(["fails"]);
		const use = answers(files.skipped());
		files.stop();
		await use;
		expect(seen.stops).toBe(1);
		expect(diag.problems).toEqual([]);
	});
});
