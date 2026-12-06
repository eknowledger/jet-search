import { afterEach, describe, expect, it, vi } from "vitest";
import { DocClient } from "../../src/files/worker/doc-client";

describe("the files worker's asks of the window", () => {
	it("always answers whether a file is online only, even when the look fails at once", async () => {
		const c = new DocClient();
		const posted: unknown[] = [];
		const worker = { postMessage: (m: unknown) => posted.push(m) };
		const inner = c as unknown as { worker: unknown; ask(w: unknown, a: unknown): void };
		inner.worker = worker;
		c.onOnline = () => {
			throw new TypeError("no adapter");
		};
		inner.ask(worker, { ask: 7, op: "online", path: "Cloud/plan.pdf" });
		c.onOnline = (p) => Promise.resolve(p === "Cloud/plan.pdf");
		inner.ask(worker, { ask: 8, op: "online", path: "Cloud/plan.pdf" });
		await new Promise((r) => setTimeout(r, 0));
		expect(posted).toEqual([
			{ answer: 7, online: false },
			{ answer: 8, online: true },
		]);
	});
});

describe("the files worker's life", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("ends a stopped worker for good, and the next call starts a new one that opens again", async () => {
		const workers: Array<{ posted: unknown[]; ended: boolean }> = [];
		class StandIn {
			onmessage: ((e: { data: unknown }) => void) | null = null;
			onerror: unknown = null;
			readonly seen = { posted: [] as unknown[], ended: false };
			constructor() {
				workers.push(this.seen);
			}
			postMessage(m: { id: number }): void {
				this.seen.posted.push(m);
				// The index does not open in this one.
				queueMicrotask(() =>
					this.onmessage?.({ data: { id: m.id, error: "Jet Search: the files index did not open" } }),
				);
			}
			terminate(): void {
				this.seen.ended = true;
			}
		}
		vi.stubGlobal("Worker", StandIn);
		vi.stubGlobal("URL", { createObjectURL: () => "blob:files", revokeObjectURL: () => undefined });
		const c = new DocClient();
		let starts = 0;
		c.onStart = () => starts++;
		await expect(c.open("vault-1")).rejects.toThrow("did not open");
		c.stop();
		expect(c.running).toBe(false);
		await expect(c.open("vault-1")).rejects.toThrow("did not open");
		expect(starts).toBe(2);
		expect(workers.map((w) => [w.ended, w.posted.length])).toEqual([
			[true, 1],
			[false, 1],
		]);
	});

	it("ends a worker that says it cannot go on, and the next call starts a new one", async () => {
		const workers: StandIn[] = [];
		class StandIn {
			onmessage: ((e: { data: unknown }) => void) | null = null;
			onerror: unknown = null;
			ended = false;
			constructor() {
				workers.push(this);
			}
			postMessage(): void {}
			terminate(): void {
				this.ended = true;
			}
		}
		vi.stubGlobal("Worker", StandIn);
		vi.stubGlobal("URL", { createObjectURL: () => "blob:files", revokeObjectURL: () => undefined });
		const c = new DocClient();
		const crashes: string[] = [];
		c.onCrash = (m) => crashes.push(m);
		const waiting = c.stats();
		workers[0]?.onmessage?.({ data: { event: "ended", reason: "a newer version took the database" } });
		await expect(waiting).rejects.toThrow(/stopped/);
		expect(workers[0]?.ended).toBe(true);
		expect(c.running).toBe(false);
		expect(crashes).toEqual(["a newer version took the database"]);
		void c.stats().catch(() => undefined);
		expect(workers.length).toBe(2);
	});

	it("does not end the worker it runs now for an ended worker's last word", async () => {
		const workers: StandIn[] = [];
		class StandIn {
			onmessage: ((e: { data: unknown }) => void) | null = null;
			onerror: ((e: { message: string }) => void) | null = null;
			ended = false;
			constructor() {
				workers.push(this);
			}
			postMessage(): void {}
			terminate(): void {
				this.ended = true;
			}
		}
		vi.stubGlobal("Worker", StandIn);
		vi.stubGlobal("URL", { createObjectURL: () => "blob:files", revokeObjectURL: () => undefined });
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const c = new DocClient();
		const crashes: string[] = [];
		c.onCrash = (m) => crashes.push(m);
		void c.stats().catch(() => undefined);
		workers[0]?.onmessage?.({ data: { event: "ended", reason: "this window now writes the files index" } });
		const waiting = c.stats();
		// The first worker's messages and errors still on their way when it was ended.
		workers[0]?.onmessage?.({ data: { event: "ended", reason: "a newer version took the database" } });
		workers[0]?.onerror?.({ message: "worker error" });
		expect(workers.map((w) => w.ended)).toEqual([true, false]);
		expect(c.running).toBe(true);
		expect(crashes).toEqual(["this window now writes the files index"]);
		c.stop();
		await expect(waiting).rejects.toThrow(/stopped/);
		vi.restoreAllMocks();
	});
});
