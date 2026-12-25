import { describe, expect, it } from "vitest";
import { FilesUiApi } from "../../src/files/ui/api";
import { DocClient } from "../../src/files/worker/doc-client";

const NONE = { seq: 1, hits: [], terms: [], ms: 0 };

describe("a files search asked plainly, on its way to the worker", () => {
	it("keeps `plain` and the folders ranked normally from the window's api to the worker's request", async () => {
		const searched: unknown[] = [];
		const files = {
			search: (_t: string, _l: number, opts: unknown) => (searched.push(opts), Promise.resolve(NONE)),
		};
		const api = new FilesUiApi({ files: () => files } as never);
		await api.query("boiler", { limit: 40, plain: true, normal: ["Archive"] });
		await api.query("boiler", { limit: 40 });
		expect(searched).toEqual([{ plain: true, normal: ["Archive"] }, {}]);

		const c = new DocClient();
		const posted: Array<Record<string, unknown>> = [];
		(c as unknown as { call: (r: Record<string, unknown>) => Promise<unknown> }).call = (r) => {
			posted.push(r);
			return Promise.resolve({ ...NONE, seq: r.seq });
		};
		await c.query("boiler", { limit: 40, plain: true, normal: ["Archive"] });
		await c.query("boiler", { limit: 40 });
		expect(posted[0]).toMatchObject({ op: "docs:query", plain: true, normal: ["Archive"] });
		expect(posted[1]).not.toHaveProperty("plain");
		expect(posted[1]).not.toHaveProperty("normal");
	});
});

describe("a files list for filters alone, on its way to the worker", () => {
	it("goes from the window's api to the worker's request as a list, and is null with Files off", async () => {
		const files = { list: () => Promise.resolve({ paths: ["Atlas.pdf"], pages: [2] }) };
		expect(await new FilesUiApi({ files: () => files } as never).list()).toEqual({
			paths: ["Atlas.pdf"],
			pages: [2],
		});
		expect(await new FilesUiApi({ files: () => null } as never).list()).toBeNull();

		const c = new DocClient();
		const posted: Array<Record<string, unknown>> = [];
		(c as unknown as { call: (r: Record<string, unknown>) => Promise<unknown> }).call = (r) => {
			posted.push(r);
			return Promise.resolve({ paths: [], pages: [] });
		};
		await c.list();
		expect(posted).toEqual([{ op: "docs:list" }]);
	});
});
