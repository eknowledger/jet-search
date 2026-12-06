import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
	installPacks,
	installedPacks,
	isInstalled,
	type PackHost,
	readPack,
	removePacks,
} from "../../../src/files/ocr/install";
import {
	checkManifest,
	downloadBytes,
	inSet,
	openPack,
	PACK_BASE,
	PackError,
	type PackManifest,
	type Pins,
	withRequires,
} from "../../../src/files/ocr/packs";
import { PACK_PINS } from "../../../src/files/ocr/pins";

const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const ab = (u: Uint8Array): ArrayBuffer => u.slice().buffer;

/** A pack built the way the pack builder builds one, from invented files. */
const makePack = (id: string, files: Record<string, string>, gzip = false) => {
	const stored: Record<string, Uint8Array> = {};
	const list = Object.entries(files).map(([name, text]) => {
		const raw = enc(text);
		const body = gzip ? new Uint8Array(gzipSync(raw)) : raw;
		const path = gzip ? `${name}.gz` : name;
		stored[path] = body;
		return { name, path, bytes: body.length, sha256: sha(body), gzip, rawBytes: raw.length, rawSha256: sha(raw) };
	});
	const manifest: PackManifest = {
		id,
		format: 1,
		about: "test",
		sources: [],
		files: list,
		bytes: list.reduce((s, f) => s + f.bytes, 0),
	};
	const mbytes = enc(JSON.stringify(manifest));
	return {
		manifest: mbytes,
		stored,
		pin: { manifest: sha(mbytes), manifestBytes: mbytes.length, bytes: manifest.bytes + mbytes.length },
	};
};

/** A server (a map of URLs) and a disk (a map of paths); counts GETs. */
const fakeHost = (server: Map<string, Uint8Array>) => {
	const disk = new Map<string, ArrayBuffer>();
	const gets: string[] = [];
	const host: PackHost = {
		get: async (url) => {
			gets.push(url);
			const b = server.get(url);
			if (!b) throw new PackError("download", `HTTP 404 ${url}`);
			return ab(b);
		},
		read: async (p) => disk.get(p) ?? null,
		write: async (p, d) => void disk.set(p, d),
		removeDir: async (p) => {
			for (const k of Array.from(disk.keys())) if (k.startsWith(`${p}/`)) disk.delete(k);
		},
		mkdir: async () => undefined,
	};
	return { host, disk, gets };
};

const BASE = "http://127.0.0.1:1/packs/";
const serve = (packs: Record<string, ReturnType<typeof makePack>>): Map<string, Uint8Array> => {
	const m = new Map<string, Uint8Array>();
	for (const [id, p] of Object.entries(packs)) {
		m.set(`${BASE}${id}/manifest.json`, p.manifest);
		for (const [path, b] of Object.entries(p.stored)) m.set(`${BASE}${id}/${path}`, b);
	}
	return m;
};

describe("OCR packs", () => {
	it("pins every pack the plugin knows, with its size", () => {
		const pp = ["photo", "checker", "photo-det5", "photo-arabic", "photo-korean"];
		for (const id of ["scan", ...pp, ...pp.map((p) => `${p}-f16`), "scan-fra"]) {
			expect(PACK_PINS[id]?.manifest).toMatch(/^[0-9a-f]{64}$/);
			expect(PACK_PINS[id]!.bytes).toBeGreaterThan(100_000);
		}
		expect(PACK_BASE).toMatch(/^https:\/\//);
	});

	it("adds the packs a pack needs, needs first", () => {
		expect(withRequires(["photo-arabic"])).toEqual(["photo", "photo-det5", "photo-arabic"]);
		expect(withRequires(["scan-fra", "scan"])).toEqual(["scan", "scan-fra"]);
		expect(() => withRequires(["nope"])).toThrow(PackError);
	});

	it("names the half-precision PP-OCR packs by their set, and the scan packs alike in both", () => {
		expect(inSet("photo", "f32")).toBe("photo");
		expect(["photo", "checker", "photo-det5", "photo-thai"].map((id) => inSet(id, "f16"))).toEqual([
			"photo-f16",
			"checker-f16",
			"photo-det5-f16",
			"photo-thai-f16",
		]);
		expect(inSet("scan", "f16")).toBe("scan");
		expect(inSet("scan-fra", "f16")).toBe("scan-fra");
	});

	it("adds the half-precision packs a half-precision pack needs", () => {
		expect(withRequires(["photo-arabic-f16"])).toEqual(["photo-f16", "photo-det5-f16", "photo-arabic-f16"]);
		expect(withRequires(["checker-f16", "photo-det5-f16"])).toEqual(["photo-f16", "checker-f16", "photo-det5-f16"]);
		expect(withRequires(["photo-f16"])).toEqual(["photo-f16"]);
	});

	it("counts the download from the pins, without what is installed", () => {
		const all = downloadBytes(["scan", "photo", "checker"]);
		expect(all).toBe(PACK_PINS.scan!.bytes + PACK_PINS.photo!.bytes + PACK_PINS.checker!.bytes);
		expect(downloadBytes(["checker"], new Set(["photo"]))).toBe(PACK_PINS.checker!.bytes);
	});

	it("accepts the pinned manifest and refuses one byte changed", async () => {
		const p = makePack("t", { "a.bin": "alpha" });
		const pins: Pins = { t: p.pin };
		expect((await checkManifest("t", p.manifest, pins)).files[0]!.name).toBe("a.bin");
		const bad = p.manifest.slice();
		bad[bad.length - 2] ^= 1;
		await expect(checkManifest("t", bad, pins)).rejects.toMatchObject({ code: "bad-manifest" });
		await expect(checkManifest("other", p.manifest, pins)).rejects.toMatchObject({ code: "unknown-pack" });
	});

	it("refuses a manifest whose file paths could leave the pack's folder, even when pinned", async () => {
		const p = makePack("t", { "a.bin": "alpha" });
		const m = JSON.parse(new TextDecoder().decode(p.manifest)) as PackManifest;
		m.files[0]!.path = "../evil.js";
		const bytes = enc(JSON.stringify(m));
		const pins: Pins = { t: { manifest: sha(bytes), manifestBytes: bytes.length, bytes: 1 } };
		await expect(checkManifest("t", bytes, pins)).rejects.toMatchObject({ code: "bad-manifest" });
	});

	it("opens a pack: checks, gunzips and checks again", async () => {
		const p = makePack("t", { "a.txt": "alpha ".repeat(50), "b.txt": "beta" }, true);
		const files = await openPack(
			"t",
			{
				manifest: ab(p.manifest),
				files: Object.fromEntries(Object.entries(p.stored).map(([k, v]) => [k, ab(v)])),
			},
			{ t: p.pin },
		);
		expect(new TextDecoder().decode(files.get("a.txt"))).toBe("alpha ".repeat(50));
		expect(new TextDecoder().decode(files.get("b.txt"))).toBe("beta");
	});

	it("opens only the files asked for, and checks only those", async () => {
		const p = makePack("t", { "a.txt": "alpha", "b.txt": "beta" });
		// b's bytes are wrong: never read when only a is asked for
		const stored = { "a.txt": ab(p.stored["a.txt"]!), "b.txt": ab(enc("betA")) };
		const files = await openPack("t", { manifest: ab(p.manifest), files: stored }, { t: p.pin }, ["a.txt"]);
		expect([...files.keys()]).toEqual(["a.txt"]);
		await expect(
			openPack("t", { manifest: ab(p.manifest), files: stored }, { t: p.pin }, ["b.txt"]),
		).rejects.toMatchObject({ code: "bad-file" });
	});

	it("never opens a stored file whose bytes changed", async () => {
		const p = makePack("t", { "a.txt": "alpha" });
		const tampered = enc("alphA");
		await expect(
			openPack("t", { manifest: ab(p.manifest), files: { "a.txt": ab(tampered) } }, { t: p.pin }),
		).rejects.toMatchObject({ code: "bad-file" });
		await expect(openPack("t", { manifest: ab(p.manifest), files: {} }, { t: p.pin })).rejects.toMatchObject({
			code: "missing",
		});
	});
});

describe("installing OCR packs", () => {
	const engine = makePack("photo", { "ort.js": "runtime", "det.onnx": "detector" }, true);
	const script = makePack("photo-det5", { "det.onnx": "detector five" });
	const pins: Pins = { photo: engine.pin, "photo-det5": script.pin };

	it("downloads, checks and keeps a pack and what it needs; a second install downloads nothing", async () => {
		const { host, disk, gets } = fakeHost(serve({ photo: engine, "photo-det5": script }));
		const progress: number[] = [];
		const done = await installPacks(host, ["photo-det5"], {
			base: BASE,
			pins,
			onProgress: (p) => progress.push(p.done),
		});
		expect(done).toEqual(["photo", "photo-det5"]);
		expect([...disk.keys()].sort()).toEqual([
			"photo-det5/det.onnx",
			"photo-det5/manifest.json",
			"photo/det.onnx.gz",
			"photo/manifest.json",
			"photo/ort.js.gz",
		]);
		expect(progress.at(-1)).toBe(engine.pin.bytes + script.pin.bytes);
		expect(await installedPacks(host, pins)).toEqual(new Set(["photo", "photo-det5"]));
		const n = gets.length;
		expect(await installPacks(host, ["photo-det5"], { base: BASE, pins })).toEqual([]);
		expect(gets.length).toBe(n);
		const read = await readPack(host, "photo", pins);
		expect((await openPack("photo", read, pins)).size).toBe(2);
		// a model read again: its manifest and only its files are read from disk
		const before = new Set(disk.keys());
		const reads: string[] = [];
		const counting = { ...host, read: (p: string) => (reads.push(p), host.read(p)) };
		const one = await readPack(counting, "photo", pins, ["det.onnx"]);
		expect(reads).toEqual(["photo/manifest.json", "photo/det.onnx.gz"]);
		expect(Object.keys(one.files)).toEqual(["det.onnx.gz"]);
		expect([...(await openPack("photo", one, pins, ["det.onnx"])).keys()]).toEqual(["det.onnx"]);
		expect(new Set(disk.keys())).toEqual(before);
	});

	it("refuses a file whose hash differs and keeps nothing of its pack", async () => {
		const server = serve({ photo: engine });
		server.set(`${BASE}photo/det.onnx.gz`, enc("not the detector"));
		const { host, disk } = fakeHost(server);
		await expect(installPacks(host, ["photo"], { base: BASE, pins })).rejects.toMatchObject({ code: "bad-file" });
		expect(disk.size).toBe(0);
		expect(await isInstalled(host, "photo", pins)).toBe(false);
	});

	it("refuses a manifest that is not the pinned one", async () => {
		const other = makePack("photo", { "ort.js": "another runtime" });
		const { host, disk } = fakeHost(serve({ photo: other }));
		await expect(installPacks(host, ["photo"], { base: BASE, pins })).rejects.toMatchObject({
			code: "bad-manifest",
		});
		expect(disk.size).toBe(0);
	});

	it("stops when cancelled, and removes packs", async () => {
		const { host, disk } = fakeHost(serve({ photo: engine, "photo-det5": script }));
		const ac = new AbortController();
		ac.abort();
		await expect(installPacks(host, ["photo"], { base: BASE, pins, signal: ac.signal })).rejects.toMatchObject({
			code: "cancelled",
		});
		await installPacks(host, ["photo"], { base: BASE, pins });
		expect(disk.size).toBe(3);
		await removePacks(host, ["photo"]);
		expect(disk.size).toBe(0);
	});

	it("does not count a pack whose manifest on disk changed as installed", async () => {
		const { host, disk } = fakeHost(serve({ photo: engine }));
		await installPacks(host, ["photo"], { base: BASE, pins });
		disk.set("photo/manifest.json", ab(enc("{}")));
		expect(await isInstalled(host, "photo", pins)).toBe(false);
	});
});
