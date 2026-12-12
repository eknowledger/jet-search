import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { inSet, packRequires } from "../../../src/files/ocr/packs";
import { PACK_PINS } from "../../../src/files/ocr/pins";

/** What the pack builder builds (`--list`: each pack's files and where each comes from, nothing read). */
type Listed = Record<string, { about: string; files: Record<string, string> }>;
const listed = (): Listed =>
	JSON.parse(
		execFileSync(process.execPath, ["scripts/packs/build-packs.mjs", "--list"], { encoding: "utf8" }),
	) as Listed;

/** The full-precision PP-OCR packs: each has a half-precision one. */
const PP_PACKS = ["photo", "checker", "photo-det5", "photo-arabic", "photo-greek", "photo-korean"];
const MODEL_FILE = /\.(onnx|data)$/;

describe("the OCR pack builder", () => {
	const packs = listed();

	it("builds every pack the plugin pins, and only those", () => {
		expect(Object.keys(packs).sort()).toEqual(Object.keys(PACK_PINS).sort());
	});

	it("builds each half-precision pack as its full-precision one, with the float16 models", () => {
		for (const id of PP_PACKS) {
			const full = packs[id]!.files;
			const half = packs[inSet(id, "f16")]!.files;
			expect(Object.keys(half), id).toEqual(Object.keys(full));
			for (const [name, input] of Object.entries(full))
				expect(half[name], `${id}/${name}`).toBe(
					MODEL_FILE.test(name) ? input.replace(/^pp:/, "pp16:") : input,
				);
		}
	});

	it("builds no half-precision copy of the scan packs", () => {
		expect(Object.keys(packs).filter((id) => id.startsWith("scan") && id.endsWith("-f16"))).toEqual([]);
	});

	it("pins half-precision packs smaller than their full-precision ones", () => {
		for (const id of PP_PACKS) expect(PACK_PINS[inSet(id, "f16")]!.bytes, id).toBeLessThan(PACK_PINS[id]!.bytes);
	});

	it("has each half-precision pack need the half-precision packs its full-precision one needs", () => {
		for (const id of PP_PACKS)
			expect(packRequires(inSet(id, "f16")), id).toEqual(packRequires(id).map((r) => inSet(r, "f16")));
	});
});
