import { describe, expect, it } from "vitest";
import { type Ask, type OpenPacks, PackAsks, PackFiles } from "../../../src/files/ocr/pack-files";
import type { PackBytes } from "../../../src/files/ocr/packs";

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

describe("the OCR worker's asks for pack files", () => {
	const stored = (names: readonly string[]): PackBytes => ({
		manifest: new ArrayBuffer(1),
		files: Object.fromEntries(names.map((n) => [n, new ArrayBuffer(n.length)])),
	});
	/** Asks, posted; opening a pack gives each file's stored size. */
	const asks = () => {
		const posted: Ask[] = [];
		const a = new PackAsks(
			(ask) => posted.push(ask),
			async (pack, bytes, names) =>
				new Map(names.map((n) => [n, new Uint8Array(bytes.files[n]?.byteLength ?? 0).fill(pack.length)])),
		);
		return { a, posted };
	};

	it("asks for a pack's files and opens what the client answers, each answer to its own ask", async () => {
		const { a, posted } = asks();
		const first = a.reload("photo", ["rec.onnx", "rec.data"]);
		const second = a.reload("checker", ["det.onnx"]);
		expect(posted).toEqual([
			{ id: 1, pack: "photo", names: ["rec.onnx", "rec.data"] },
			{ id: 2, pack: "checker", names: ["det.onnx"] },
		]);
		a.answer(2, stored(["det.onnx"]));
		a.answer(1, stored(["rec.onnx", "rec.data"]));
		expect([...(await first).entries()].map(([n, b]) => [n, b.length])).toEqual([
			["rec.onnx", 8],
			["rec.data", 8],
		]);
		expect([...(await second).keys()]).toEqual(["det.onnx"]);
	});

	it("fails an ask with the client's reason, or when it has nothing", async () => {
		const { a } = asks();
		const failed = a.reload("photo", ["rec.onnx"]);
		const empty = a.reload("photo", ["rec.onnx"]);
		a.answer(1, null, "the photo pack is not installed");
		a.answer(2, null);
		// an answer to no ask is ignored
		a.answer(9, stored([]));
		await expect(failed).rejects.toThrow("the photo pack is not installed");
		await expect(empty).rejects.toThrow("the photo pack could not be read again");
	});
});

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
