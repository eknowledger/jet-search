import { describe, expect, it } from "vitest";
import { ipynbReader } from "../../../src/files/readers/office/ipynb";
import { ReadError } from "../../../src/files/readers/types";
import { allText, ctx, read, utf8 } from "./helpers";

const nb = {
	metadata: { kernelspec: { name: "python3" } },
	cells: [
		{ cell_type: "markdown", source: ["# Cobalt survey\n", "Notes from Amber Studio."] },
		{
			cell_type: "code",
			source: "print('Walnut')",
			outputs: [
				{ output_type: "stream", text: ["Walnut\n"] },
				{
					output_type: "display_data",
					data: { "image/png": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB", "text/html": "<b>Kiosk</b>" },
				},
				{ output_type: "execute_result", data: { "text/plain": ["42 harbours"] } },
				{
					output_type: "error",
					ename: "ValueError",
					evalue: "Nebula missing",
					traceback: ["\u001b[0;31mtrace"],
				},
			],
		},
		{ cell_type: "raw", source: "" },
	],
};

describe("ipynb", () => {
	it("indexes sources and text outputs, not images, HTML or metadata", async () => {
		const r = await read(ipynbReader, utf8(JSON.stringify(nb)), "ipynb");
		const t = allText(r);
		for (const w of [
			"Cobalt survey",
			"Amber Studio",
			"print('Walnut')",
			"42 harbours",
			"ValueError: Nebula missing",
		])
			expect(t).toContain(w);
		for (const w of ["iVBOR", "Kiosk", "python3", "trace"]) expect(t).not.toContain(w);
		expect(r.units[0]).toMatchObject({ n: 0, label: "properties", text: "Cobalt survey" });
		expect(r.units[1]!.label).toBe("cells 1-2");
	});
	it("groups cells into pages and slices a long cell alone", async () => {
		const cells = Array.from({ length: 60 }, (_, i) => ({
			cell_type: "code",
			source: `x${i} = 'Hazel ${"ledger ".repeat(20)}'`,
		}));
		cells.push({ cell_type: "markdown", source: "Atlas ".repeat(2000) });
		const r = await read(ipynbReader, utf8(JSON.stringify({ cells })), "ipynb");
		expect(r.units.some((u) => /^cells \d+-\d+$/.test(u.label))).toBe(true);
		expect(r.units.some((u) => u.label === "cell 61, part 2")).toBe(true);
	});
	it("reads the old worksheets layout", async () => {
		const r = await read(
			ipynbReader,
			utf8(JSON.stringify({ worksheets: [{ cells: [{ cell_type: "code", input: "moonbridge()" }] }] })),
			"ipynb",
		);
		expect(allText(r)).toBe("moonbridge()");
	});
	it("bad JSON is a corrupt file", async () => {
		await expect((async () => ipynbReader.read(utf8("{ not json"), ctx("ipynb")))()).rejects.toMatchObject({
			code: "corrupt",
		});
		await expect((async () => ipynbReader.read(utf8("42"), ctx("ipynb")))()).rejects.toBeInstanceOf(ReadError);
	});
});
