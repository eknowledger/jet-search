import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error The script is plain JavaScript, run by the release workflow.
import { filesOf, warm } from "../scripts/whats-new-mirror.mjs";

type File = { file: string; bytes: number; sha256: string };
const bytes = (n: number, fill = 7): Uint8Array => new Uint8Array(n).fill(fill);
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const at = (file: string) => `https://cdn.jsdelivr.net/gh/eknowledger/jet-search@1.2.0/docs/media/whats-new/${file}`;

describe("What's new's files on jsDelivr, asked for once a release is out", () => {
	it("names every file of every release, each poster with its recording", () => {
		const files = filesOf({
			"1.2.0": {
				"Added/A": {
					media: [
						{
							file: "a.mp4",
							bytes: 6,
							sha256: "x",
							poster: "a.poster.webp",
							posterBytes: 2,
							posterSha256: "y",
						},
					],
				},
			},
			"1.1.0": { "Added/B": { media: [{ file: "b.still.webp", bytes: 4, sha256: "z" }] }, "Fixed/C": {} },
		}) as File[];
		expect(files).toEqual([
			{ file: "a.mp4", bytes: 6, sha256: "x" },
			{ file: "a.poster.webp", bytes: 2, sha256: "y" },
			{ file: "b.still.webp", bytes: 4, sha256: "z" },
		]);
	});

	it("asks for each at the tag, asks again while it does not come, and checks it against its SHA-256", async () => {
		const files: File[] = [
			{ file: "a.mp4", bytes: 6, sha256: sha(bytes(6)) },
			{ file: "b.webp", bytes: 4, sha256: sha(bytes(4)) },
		];
		let busy = 2;
		const get = vi.fn(async (url: string) => {
			if (url === at("a.mp4") && busy-- > 0) throw new Error("HTTP 403");
			return url === at("a.mp4") ? bytes(6) : bytes(4);
		});
		const wait = vi.fn(async () => {});
		expect(await warm("1.2.0", files, get, wait)).toEqual([]);
		expect(get.mock.calls.filter(([u]) => u === at("a.mp4"))).toHaveLength(3);
		expect(wait).toHaveBeenCalledTimes(2);
	});

	it("names the files that never came, or came as another file", async () => {
		const files: File[] = [
			{ file: "gone.mp4", bytes: 6, sha256: sha(bytes(6)) },
			{ file: "wrong.webp", bytes: 4, sha256: sha(bytes(4)) },
		];
		const get = vi.fn(async (url: string) => {
			if (url === at("gone.mp4")) throw new Error("HTTP 404");
			return bytes(4, 9);
		});
		expect((await warm("1.2.0", files, get, async () => {})).sort()).toEqual(["gone.mp4", "wrong.webp"]);
		expect(get).toHaveBeenCalledTimes(10);
	});

	it("runs in the release workflow after the release is published, for the tag pushed", () => {
		const wf = readFileSync(".github/workflows/release.yml", "utf8");
		const publish = wf.indexOf("gh release create");
		const mirror = wf.indexOf('node scripts/whats-new-mirror.mjs "${GITHUB_REF_NAME}"');
		expect(publish).toBeGreaterThan(0);
		expect(mirror).toBeGreaterThan(publish);
	});
});
