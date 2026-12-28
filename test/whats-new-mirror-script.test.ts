// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error The script is plain JavaScript, run by the release workflow.
import { ANSWER_MS, filesOf, get, WAITS_MS, warm } from "../scripts/whats-new-mirror.mjs";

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
		expect(await warm("1.2.0", files, get, async () => {})).toEqual(["gone.mp4", "wrong.webp"]);
		expect(get).toHaveBeenCalledTimes(10);
	});

	it("asks again past the minute jsDelivr keeps a refusal, and gives up within four minutes however many are refused", async () => {
		const files: File[] = Array.from({ length: 20 }, (_, i) => ({
			file: `f${i}.mp4`,
			bytes: 6,
			sha256: sha(bytes(6)),
		}));
		const waits: number[] = [];
		// A later file is refused sooner, so the files fail in another order than the manifest's.
		const get = vi.fn(async (url: string) => {
			for (let k = 20 - Number(/f(\d+)\.mp4$/.exec(url)?.[1]); k > 0; k--) await Promise.resolve();
			throw new Error("HTTP 403");
		});
		const failed = await warm("1.2.0", files, get, async (ms: number) => {
			waits.push(ms);
		});
		expect(failed).toEqual(files.map((f) => f.file));
		expect(get).toHaveBeenCalledTimes(20 * (WAITS_MS.length + 1));
		// One wait between rounds, not one per file: the waits do not add up file by file.
		expect(waits).toEqual(WAITS_MS);
		expect(waits.filter((ms) => ms > 60_000)).toHaveLength(3);
		expect(waits.reduce((a, b) => a + b, 0)).toBeLessThan(4 * 60_000);
	});

	it("asks again in a round only for the files that did not come", async () => {
		const files: File[] = [
			{ file: "a.mp4", bytes: 6, sha256: sha(bytes(6)) },
			{ file: "b.webp", bytes: 4, sha256: sha(bytes(4)) },
		];
		const get = vi.fn(async (url: string) => {
			if (url === at("a.mp4")) throw new Error("HTTP 403");
			return bytes(4);
		});
		expect(await warm("1.2.0", files, get, async () => {})).toEqual(["a.mp4"]);
		expect(get.mock.calls.filter(([u]) => u === at("b.webp"))).toHaveLength(1);
	});

	it("gives up on a request that has not answered in ANSWER_MS", async () => {
		const timeout = vi.spyOn(AbortSignal, "timeout");
		const real = globalThis.fetch;
		const seen: (AbortSignal | undefined)[] = [];
		globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
			seen.push(init?.signal ?? undefined);
			return new Response(bytes(2));
		}) as typeof fetch;
		try {
			expect(await get(at("a.mp4"))).toEqual(bytes(2));
			expect(ANSWER_MS).toBe(30_000);
			expect(timeout).toHaveBeenCalledWith(ANSWER_MS);
			expect(seen[0]).toBe(timeout.mock.results[0]?.value);
		} finally {
			globalThis.fetch = real;
			timeout.mockRestore();
		}
	});

	it("runs in a job of its own after the release job, so it runs again without publishing again", () => {
		const wf = readFileSync(".github/workflows/release.yml", "utf8");
		const job = (name: string): string => {
			const start = wf.indexOf(`\n  ${name}:\n`);
			expect(start).toBeGreaterThan(0);
			const next = wf.slice(start + 1).search(/\n {2}[a-z][a-z-]*:\n/);
			return next < 0 ? wf.slice(start) : wf.slice(start, start + 1 + next);
		};
		const release = job("release");
		const mirror = job("mirror");
		// No job gets a permission it was not given by name.
		expect(wf.slice(0, wf.indexOf("\njobs:\n"))).toMatch(/\npermissions: \{\}\n/);
		expect(release).toContain("gh release create");
		for (const grant of ["contents: write", "id-token: write", "attestations: write"])
			expect(release).toContain(grant);
		expect(release).not.toContain("whats-new-mirror");
		expect(mirror).toMatch(/\n {4}needs: release\n/);
		expect(mirror).toContain('node scripts/whats-new-mirror.mjs "${GITHUB_REF_NAME}"');
		expect(mirror).not.toContain("gh release");
		expect(mirror).toMatch(/\n {6}contents: read\n/);
		expect(mirror).not.toMatch(/^ +[a-z-]+: write$/m);
	});
});
