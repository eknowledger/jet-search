import { describe, expect, it } from "vitest";
import { READER_CATALOG } from "../../src/files/readers/catalog";
import { defaultRegistry } from "../../src/files/readers/registry";

describe("the readers the files worker knows before an extraction worker starts", () => {
	it("are the extraction workers' own readers: ids, versions and extensions", () => {
		const readers = defaultRegistry({ legacy: true, images: true }).readers;
		expect(READER_CATALOG).toEqual(readers.map((r) => ({ id: r.id, version: r.version, exts: [...r.exts] })));
	});
});
