import { describe, expect, it } from "vitest";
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
