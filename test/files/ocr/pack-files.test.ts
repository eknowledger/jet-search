import { describe, expect, it } from "vitest";
import { type OpenPacks, PackFiles } from "../../../src/files/ocr/pack-files";

const bytes = (...v: number[]): Uint8Array => Uint8Array.from(v);

/** Opened packs as the worker has them, and a reload that says what it was asked. */
const files = (): { files: PackFiles; asked: string[] } => {
	const open = (): OpenPacks =>
		new Map([
			[
				"photo",
				new Map([
					["rec.onnx", bytes(1, 2, 3)],
					["rec.data", bytes(4, 5)],
					["dict.txt", bytes(97)],
				]),
			],
			["scan", new Map([["eng.traineddata", bytes(9)]])],
		]);
	const asked: string[] = [];
	return {
		files: new PackFiles(open(), async (id, names) => {
			asked.push(`${id}:${names.join("+")}`);
			const again = open().get(id);
			if (!again) throw new Error(`no ${id}`);
			return new Map([...again].filter(([n]) => names.includes(n)));
		}),
		asked,
	};
};

describe("the OCR worker's pack files", () => {
	it("hands a model over once and lets go of it, then reads it again when it is asked again", async () => {
		const { files: f, asked } = files();
		expect((await f.take("photo", "rec.onnx", "rec.data")).map((b) => [...b])).toEqual([
			[1, 2, 3],
			[4, 5],
		]);
		expect(asked).toEqual([]);
		// a model reopened (on the CPU, after the GPU failed): read again through the client, once for both files
		expect((await f.take("photo", "rec.onnx", "rec.data")).map((b) => [...b])).toEqual([
			[1, 2, 3],
			[4, 5],
		]);
		expect(asked).toEqual(["photo:rec.onnx+rec.data"]);
		expect(f.has("photo")).toBe(true);
	});

	it("reads again only the files it no longer has", async () => {
		const { files: f, asked } = files();
		await f.take("photo", "rec.onnx");
		expect((await f.take("photo", "rec.onnx", "dict.txt")).map((b) => b.length)).toEqual([3, 1]);
		expect(asked).toEqual(["photo:rec.onnx"]);
	});

	it("keeps the files an engine opens again and again", async () => {
		const { files: f, asked } = files();
		expect(f.keep("scan", "eng.traineddata")).toBe(f.keep("scan", "eng.traineddata"));
		expect(asked).toEqual([]);
	});

	it("knows the files a pack has after they were handed over", async () => {
		const { files: f } = files();
		await f.take("photo", "dict.txt");
		expect(f.hasFile("photo", "dict.txt")).toBe(true);
		expect(f.hasFile("photo", "det.onnx")).toBe(false);
		expect(f.hasFile("checker", "det.onnx")).toBe(false);
	});

	it("says which pack or file is missing", async () => {
		const { files: f } = files();
		await expect(f.take("checker", "det.onnx")).rejects.toThrow("the checker pack is not installed");
		await expect(f.take("photo", "det.onnx")).rejects.toThrow("det.onnx is not in the photo pack");
		expect(() => f.keep("scan-deu", "deu.traineddata")).toThrow("the scan-deu pack is not installed");
	});
});
