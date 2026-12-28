import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] =>
	readdirSync(dir).flatMap((f) => {
		const p = join(dir, f);
		return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
	});

describe("the network", () => {
	it("is reached only by the model's and the OCR packs' installs, and What's new's download", () => {
		const callers = files("src").filter((f) => /\brequestUrl\b/.test(readFileSync(f, "utf8")));
		expect(callers.sort()).toEqual([
			"src/files/ocr/install.ts",
			"src/meaning/install.ts",
			"src/whats-new/download.ts",
		]);
	});

	it("is reached by What's new only for its files in Jet's own repository, on GitHub or jsDelivr's copy of it, never a release", () => {
		const store = readFileSync("src/whats-new/media-store.ts", "utf8");
		expect(store.match(/https:\/\/[^"`]+/g)).toEqual([
			"https://raw.githubusercontent.com/eknowledger/jet-search",
			"https://cdn.jsdelivr.net/gh/eknowledger/jet-search",
		]);
	});
});
