import { App } from "obsidian";
import { describe, expect, it } from "vitest";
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
});
