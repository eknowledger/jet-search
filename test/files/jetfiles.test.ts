import { App } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { JetFiles } from "../../src/files/files";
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
