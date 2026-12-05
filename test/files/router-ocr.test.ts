import { describe, expect, it } from "vitest";
import { imageReader, ReaderRegistry } from "../../src/files/readers/registry";
import type { FileReader, FileUnit } from "../../src/files/readers/types";
import { DocRouter } from "../../src/files/worker/router";
import { type DocStore, memoryDocStore } from "../../src/files/worker/store";
import type { DocItem } from "../../src/files/worker/protocol";
import { tinyPacked } from "./meaning/model";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/**
 * A stand-in for the PDF reader: "title: T" then one line per page, "[scan]" for a page that has no text layer
 * (the reader marks it for OCR).
 */
const fakePdf: FileReader = {
	id: "pdf",
	version: 1,
	exts: ["pdf"],
	read(bytes) {
		const lines = new TextDecoder().decode(bytes).split("\n");
		const title = lines.shift()?.replace(/^title: /, "");
		const units: FileUnit[] = [];
		const ocrPages: number[] = [];
		lines.forEach((t, i) => {
			if (t === "[scan]") ocrPages.push(i + 1);
			else units.push({ n: i + 1, label: `page ${i + 1}`, text: t });
		});
		return {
			kind: "pdf",
			meta: { title, count: lines.length },
			units,
			flags: ocrPages.length ? ["needs-ocr"] : [],
			...(ocrPages.length ? { ocrPages } : {}),
		};
	},
};

const PNG = (): Uint8Array => {
	const b = new Uint8Array(32);
	b.set([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 30,
	]);
	return b;
};

class Vault {
	readonly files = new Map<string, { bytes: Uint8Array; mtime: number }>();
	private clock = 1000;
	put(path: string, body: string | Uint8Array): this {
		this.files.set(path, { bytes: typeof body === "string" ? enc(body) : body, mtime: this.clock++ });
		return this;
	}
	item(path: string): DocItem {
		const f = this.files.get(path)!;
		return { path, size: f.bytes.length, mtime: f.mtime, url: `vault://${path}` };
	}
	items(): DocItem[] {
		return [...this.files.keys()].map((p) => this.item(p));
	}
	fetch = (url: string): Promise<Uint8Array> => {
		const f = this.files.get(url.slice("vault://".length));
		return f ? Promise.resolve(f.bytes.slice()) : Promise.reject(new Error("gone"));
	};
}

const router = (v: Vault, store: DocStore = memoryDocStore()): DocRouter =>
	new DocRouter({
		store,
		registry: new ReaderRegistry([fakePdf, imageReader]),
		fetch: v.fetch,
		yieldNow: () => Promise.resolve(),
	});

const paths = (r: DocRouter, q: string): string[] => r.query(q).hits.map((h) => h.path);

const vault = (): Vault =>
	new Vault()
		.put("Scans/lease.pdf", "title: Walnut lease\nThe tenant is Hazel.\n[scan]\n[scan]")
		.put("Inbox/IMG_1.png", PNG());

const commit = (v: Vault, path: string, units: FileUnit[], done: number[]) => {
	const it = v.item(path);
	return { path, size: it.size, mtime: it.mtime, units, done };
};

describe("doc router: text from OCR", () => {
	it("lists the scanned pages and pictures OCR has to read, and counts them", async () => {
		const v = vault();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.ocrTodo()).toEqual([
			{ path: "Inbox/IMG_1.png", size: 32, mtime: v.item("Inbox/IMG_1.png").mtime, pages: [1], image: true },
			{
				path: "Scans/lease.pdf",
				size: v.item("Scans/lease.pdf").size,
				mtime: v.item("Scans/lease.pdf").mtime,
				pages: [2, 3],
				image: false,
			},
		]);
		expect(r.stats().ocr).toEqual({ pages: 2, images: 1, done: 0 });
		expect(r.skipped().map((x) => [x.path, x.reason])).toEqual([
			["Inbox/IMG_1.png", "ocr-needed"],
			["Scans/lease.pdf", "ocr-needed"],
		]);
		// The picture's name is searchable before OCR.
		expect(paths(r, "IMG_1")).toEqual(["Inbox/IMG_1.png"]);
	});

	it("indexes OCR's text as the file's pages, keeps its other pages and properties, and marks the pages done", async () => {
		const v = vault();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		await r.ocrCommit(
			commit(v, "Scans/lease.pdf", [{ n: 2, label: "page 2", text: "Signed at the Moonbridge kiosk" }], [2]),
		);
		await r.idle();
		const hit = r.query("moonbridge").hits[0]!;
		expect(hit.path).toBe("Scans/lease.pdf");
		expect(hit.units.map((u) => u.n)).toContain(2);
		expect(paths(r, "hazel")).toEqual(["Scans/lease.pdf"]);
		expect(paths(r, "walnut")).toEqual(["Scans/lease.pdf"]);
		expect(r.ocrTodo().find((t) => t.path === "Scans/lease.pdf")?.pages).toEqual([3]);
		// Page 3 is still waiting: partly searchable.
		expect(r.fileState("Scans/lease.pdf")).toMatchObject({ state: "indexed", reason: "ocr-needed" });
		// When its text was read: Explain's "Last read".
		expect(r.fileState("Scans/lease.pdf")?.readAt).toBeGreaterThan(Date.now() - 60_000);
		const ex = await r.excerpts("moonbridge", [{ path: "Scans/lease.pdf", n: 2 }]);
		expect(ex[0]).toMatchObject({ n: 2, label: "page 2" });
		expect(ex[0]!.text).toContain("Moonbridge");
		// The last page found nothing: done, the file is no longer a skipped one.
		await r.ocrCommit(commit(v, "Scans/lease.pdf", [], [3]));
		await r.idle();
		expect(r.ocrTodo().map((t) => t.path)).toEqual(["Inbox/IMG_1.png"]);
		expect(r.skipped().map((x) => x.path)).toEqual(["Inbox/IMG_1.png"]);
		expect(r.stats().ocr).toEqual({ pages: 2, images: 1, done: 2 });
		expect(paths(r, "moonbridge")).toEqual(["Scans/lease.pdf"]);
	});

	it("finds a file by the meaning of the text OCR read on it, as soon as that text is in", async () => {
		const v = vault();
		const store = memoryDocStore();
		const r = router(v, store);
		await r.diff(v.items(), true);
		await r.idle();
		await r.meaning.set({ buf: tinyPacked(), id: "tiny-8", long: false });
		await r.meaning.idle();
		const asked = (): string[] => r.query("where is my cat?").hits.map((h) => h.path);
		expect(asked()).not.toContain("Inbox/IMG_1.png");
		await r.ocrCommit(
			commit(v, "Inbox/IMG_1.png", [{ n: 1, label: "image", text: "The kitten would purr all evening." }], [1]),
		);
		await r.idle();
		await r.meaning.idle();
		const hit = r.query("where is my cat?").hits.find((h) => h.path === "Inbox/IMG_1.png");
		expect(hit?.meaning?.by).toBe("meaning");
		expect(hit?.meaning?.closeness).not.toBeNull();
	});

	it("reads pages again when OCR changed (a new version, other languages), and drops what the old reading found", async () => {
		const v = vault();
		const store = memoryDocStore();
		const r = router(v, store);
		await r.diff(v.items(), true);
		await r.idle();
		const img = (units: FileUnit[], sig: string) => ({ ...commit(v, "Inbox/IMG_1.png", units, [1]), sig });
		await r.ocrCommit(img([{ n: 1, label: "image", text: "ةبتكم reversed" }], "1|eng|v6"));
		await r.idle();
		expect(r.ocrTodo("1|eng|v6").map((t) => t.path)).toEqual(["Scans/lease.pdf"]);
		// Without a signature (an older caller) nothing changes.
		expect(r.ocrTodo().map((t) => t.path)).toEqual(["Scans/lease.pdf"]);
		// Another OCR: the picture is listed again, with all its pages.
		expect(r.ocrTodo("2|eng+ara|v6+arabic")).toEqual([
			expect.objectContaining({ path: "Inbox/IMG_1.png", pages: [1] }),
			expect.objectContaining({ path: "Scans/lease.pdf", pages: [2, 3] }),
		]);
		await r.ocrCommit(img([{ n: 1, label: "image", text: "مكتبة library" }], "2|eng+ara|v6+arabic"));
		await r.idle();
		expect(paths(r, "مكتبة")).toEqual(["Inbox/IMG_1.png"]);
		expect(paths(r, "reversed")).toEqual([]);
		expect(r.ocrTodo("2|eng+ara|v6+arabic").map((t) => t.path)).toEqual(["Scans/lease.pdf"]);
		// The signature is kept with the row: a restart still knows what read it.
		const r2 = router(v, store);
		await r2.diff(v.items(), true);
		await r2.idle();
		expect(r2.ocrTodo("2|eng+ara|v6+arabic").map((t) => t.path)).toEqual(["Scans/lease.pdf"]);
		// Read again and nothing found this time: the old text goes.
		await r2.ocrCommit(img([], "3|eng|v6"));
		await r2.idle();
		expect(paths(r2, "library")).toEqual([]);
		expect(r2.ocrTodo("3|eng|v6").map((t) => t.path)).toEqual(["Scans/lease.pdf"]);
	});

	it("says which languages the indexed words are written in, and works it out again after new text", async () => {
		const v = vault();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(await r.langs()).toEqual([]);
		const L = "بتثجحخدذرزسشصضطظعغفقكلمنهي";
		const arabic = Array.from(
			{ length: 40 },
			(_, i) => `${L[i % 26]}${L[(i * 7 + 3) % 26]}${L[(i * 11 + 5) % 26]}`,
		).join(" ");
		await r.ocrCommit(commit(v, "Inbox/IMG_1.png", [{ n: 1, label: "image", text: arabic }], [1]));
		await r.idle();
		expect((await r.langs()).map((l) => l.tag)).toEqual(["ar"]);
	});

	it("after Clear, the next listing of the vault builds the index again", async () => {
		const v = vault();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.stats().files).toBe(2);
		await r.clear();
		expect(r.stats().files).toBe(0);
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.stats().files).toBe(2);
		expect(paths(r, "hazel")).toEqual(["Scans/lease.pdf"]);
	});

	it("a picture's text is its unit 1", async () => {
		const v = vault();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		await r.ocrCommit(
			commit(v, "Inbox/IMG_1.png", [{ n: 1, label: "image", text: "NOTICE OF ASSESSMENT Cobalt" }], [1]),
		);
		await r.idle();
		expect(r.query("assessment").hits.map((h) => [h.path, h.kind])).toEqual([["Inbox/IMG_1.png", "image"]]);
		expect(r.ocrTodo().map((t) => t.path)).toEqual(["Scans/lease.pdf"]);
	});

	it("leaves a file alone when it changed since its pages were listed, and lists its pages again after the new read", async () => {
		const v = vault();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		const stale = commit(v, "Scans/lease.pdf", [{ n: 2, label: "page 2", text: "Atlas" }], [2]);
		await r.ocrCommit(commit(v, "Scans/lease.pdf", [{ n: 3, label: "page 3", text: "Nebula" }], [3]));
		await r.idle();
		v.put("Scans/lease.pdf", "title: Walnut lease\nThe tenant is Hazel, renewed.\n[scan]\n[scan]");
		await r.changed([v.item("Scans/lease.pdf")]);
		await r.idle();
		await r.ocrCommit(stale);
		await r.idle();
		expect(paths(r, "atlas")).toEqual([]);
		expect(r.ocrTodo().find((t) => t.path === "Scans/lease.pdf")?.pages).toEqual([2, 3]);
		expect(paths(r, "renewed")).toEqual(["Scans/lease.pdf"]);
	});

	it("keeps what OCR did when the index opens again", async () => {
		const v = vault();
		const store = memoryDocStore();
		const a = router(v, store);
		await a.diff(v.items(), true);
		await a.idle();
		await a.ocrCommit(commit(v, "Scans/lease.pdf", [{ n: 2, label: "page 2", text: "Kiosk receipt" }], [2]));
		await a.idle();
		a.stop();
		const b = router(v, store);
		await b.diff(v.items(), true);
		await b.idle();
		expect(paths(b, "receipt")).toEqual(["Scans/lease.pdf"]);
		expect(b.ocrTodo().find((t) => t.path === "Scans/lease.pdf")?.pages).toEqual([3]);
	});

	it("a picture that is not one is left out as not supported", async () => {
		const v = new Vault().put("Inbox/fake.png", "not a picture at all");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.fileState("Inbox/fake.png")).toMatchObject({ reason: "unsupported" });
		expect(r.ocrTodo()).toEqual([]);
	});
});
