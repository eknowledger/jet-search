import { describe, expect, it } from "vitest";
import { budget } from "../budget";
import { decodeText, looksBinary } from "../../src/files/readers/enc";
import {
	defaultRegistry,
	isFailure,
	kindCode,
	kindName,
	ReaderRegistry,
	runReader,
} from "../../src/files/readers/registry";
import {
	canvasReader,
	codeReader,
	csvTableReader,
	excalidrawReader,
	jsonReader,
	plainTextReader,
	TEXT_READERS,
} from "../../src/files/readers/text";
import { jsonWords } from "../../src/files/readers/text/json";
import { windowUnits } from "../../src/files/readers/text/windows";
import {
	DEFAULT_LIMITS,
	type FileReader,
	type ReadContext,
	ReadError,
	type ReadFlag,
} from "../../src/files/readers/types";
import { type Golden, readerContract } from "./contract";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const ctx = (ext: string, over: Partial<ReadContext["limits"]> = {}): ReadContext => ({
	limits: { ...DEFAULT_LIMITS, ...over },
	deadline: performance.now() + 5000,
	ext,
});
const read = async (r: FileReader, text: string | Uint8Array, ext: string) =>
	r.read(typeof text === "string" ? enc(text) : text, ctx(ext));
const words = (n: number, from = 0): string => Array.from({ length: n }, (_, i) => `w${from + i}`).join(" ");

const GOLDEN: Record<string, Golden[]> = {
	text: [
		{ name: "notes", ext: "txt", bytes: enc(`Walnut orchard ledger\n${words(900)}\nThe end of the kiosk report.`) },
		{ name: "markup", ext: "rst", bytes: enc("Title\n=====\n\nSome *markup* about Amber Studio.\n") },
	],
	code: [
		{
			name: "ts",
			ext: "ts",
			bytes: enc("export const cobaltClient = (x: number) => x * 2;\n// a comment about Atlas\n"),
		},
	],
	csv: [
		{
			name: "table",
			ext: "csv",
			bytes: enc(
				`name,city,amount,id\n${Array.from({ length: 60 }, (_, i) => `"Hazel, ${i}",Moonbridge,${i}.5,10${String(i).padStart(4, "0")}`).join("\n")}\n`,
			),
		},
	],
	json: [
		{
			name: "object",
			ext: "json",
			bytes: enc(JSON.stringify({ title: "Nebula", items: [{ name: "Kiosk" }, 3, true] })),
		},
	],
	canvas: [
		{
			name: "board",
			ext: "canvas",
			bytes: enc(
				JSON.stringify({
					nodes: [
						{ id: "a", type: "text", text: "Second card", x: 0, y: 200 },
						{ id: "b", type: "text", text: "First card about Walnut", x: 0, y: 0 },
						{ id: "c", type: "file", file: "Docs/Cobalt plan.pdf", x: 300, y: 0 },
						{ id: "d", type: "group", label: "Ideas", x: -10, y: -10 },
						{ id: "e", type: "link", url: "https://example.com/atlas", x: 0, y: 400 },
					],
					edges: [{ id: "x", fromNode: "a", toNode: "b", label: "leads to" }],
				}),
			),
		},
	],
	excalidraw: [
		{
			name: "drawing",
			ext: "excalidraw",
			bytes: enc(
				JSON.stringify({
					type: "excalidraw",
					elements: [
						{ type: "rectangle" },
						{ type: "text", text: "wrapped\ntext", originalText: "Amber Studio flow" },
						{ type: "text", text: "gone", isDeleted: true },
						{ type: "frame", name: "Overview" },
					],
				}),
			),
		},
	],
};

describe("text windows", () => {
	it("cuts text into overlapping windows of about 400 words, labelled by lines", () => {
		const flags: ReadFlag[] = [];
		const text = Array.from({ length: 1000 }, (_, i) => `w${i}`).join("\n");
		const units = windowUnits(text, ctx("txt"), flags);
		expect(units.map((u) => u.label)).toEqual(["lines 1–400", "lines 301–700", "lines 601–1000"]);
		expect(units[1]?.text.startsWith("w300\n")).toBe(true);
		expect(units.map((u) => u.n)).toEqual([1, 2, 3]);
		expect(flags).toEqual([]);
	});

	it("caps a window without spaces at 3,000 characters and keeps surrogate pairs whole", () => {
		const text = "𠮷".repeat(4000);
		const units = windowUnits(text, ctx("txt"), []);
		expect(units.length).toBeGreaterThan(2);
		for (const u of units) {
			expect(u.text.length).toBeLessThanOrEqual(3000);
			expect(u.text.length % 2).toBe(0);
		}
	});

	it("ends a window at the last whole word when the character cap falls inside one", () => {
		// Long words: 3,000 characters come before 400 words, and the cap lands mid-word.
		const word = (i: number) => `walnut${String(i).padStart(4, "0")}${"x".repeat(31)}`;
		const all = Array.from({ length: 300 }, (_, i) => word(i));
		const units = windowUnits(all.join(" "), ctx("txt"), []);
		expect(units.length).toBeGreaterThan(3);
		const known = new Set(all);
		for (const u of units) {
			expect(u.text.length).toBeLessThanOrEqual(3000);
			for (const w of u.text.split(" ")) expect(known.has(w), w).toBe(true);
		}
		// Every word is in some window, and the windows still overlap.
		const seen = new Set(units.flatMap((u) => u.text.split(" ")));
		expect(seen.size).toBe(all.length);
		expect(units[0]?.text.split(" ")).toContain(units[1]?.text.split(" ")[0]);
	});

	it("gives nothing for text without words", () => {
		expect(windowUnits("  \n\t ", ctx("txt"), [])).toEqual([]);
	});
});

describe("text readers", () => {
	it("reads plain text and code as windows", async () => {
		const r = await read(plainTextReader, "Walnut orchard\nledger", "txt");
		expect(r.units).toEqual([{ n: 1, label: "lines 1–2", text: "Walnut orchard\nledger" }]);
		expect(r.kind).toBe("text");
		expect((await read(codeReader, "const x = 1;", "ts")).kind).toBe("code");
	});

	it("leaves the checksums of lock files and manifests out of code and JSON", async () => {
		const sri = "sha512-vQ3kT8Zp2mWxR7yLc5Hn9BfJ0aGdE4sUoK6iPqVt1Xw+Yz/AbCdEfGhIjKlMnOp==";
		const yaml = `packages:\n  /cobalt-kiosk@1.2.0:\n    resolution: {integrity: ${sri}}\n    engines: {node: '>=18'}\n`;
		const code = await read(codeReader, yaml, "yaml");
		expect(code.units[0]!.text).toBe(
			"packages:\n  /cobalt-kiosk@1.2.0:\n    resolution: {integrity: }\n    engines: {node: '>=18'}\n",
		);
		const toml = `[[package]]\nname = "hazel"\nchecksum = "${"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"}"\n`;
		expect((await read(codeReader, toml, "toml")).units[0]!.text).toBe(
			'[[package]]\nname = "hazel"\nchecksum = ""\n',
		);
		const json = JSON.stringify({
			name: "atlas-moonbridge",
			integrity: sri,
			shasum: "da39a3ee5e6b4b0d3255bfef95601890afd80709",
		});
		expect((await read(jsonReader, json, "json")).units[0]!.text).toBe("name\natlas-moonbridge\nintegrity\nshasum");
	});

	it("refuses a binary file and decodes byte-order marks and Windows-1252", async () => {
		await expect(read(plainTextReader, new Uint8Array([0x50, 0, 0x4b, 3, 4]), "txt")).rejects.toThrow(ReadError);
		expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])).text).toBe("A");
		expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0]))).toEqual({
			text: "A",
			encoding: "utf-16le",
			detected: false,
		});
		const latin = decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]));
		expect(latin).toEqual({ text: "café", encoding: "windows-1252", detected: true });
		const r = await read(plainTextReader, new Uint8Array([0x63, 0x61, 0x66, 0xe9]), "txt");
		expect(r.flags).toContain("encoding-detected");
		// UTF-16 is text, with or without its byte-order mark; a zip is not.
		expect((await read(plainTextReader, new Uint8Array([0xff, 0xfe, 0x41, 0]), "txt")).units[0]?.text).toBe("A");
		const utf16 = new Uint8Array([...enc("Walnut ledger")].flatMap((b) => [b, 0]));
		expect((await read(plainTextReader, utf16, "txt")).units[0]?.text).toBe("Walnut ledger");
		expect(looksBinary(new Uint8Array([0x50, 0x4b, 3, 4, 0x41]))).toBe(true);
	});

	it("reads a table in blocks of 25 rows with its header, keeping only long numbers", async () => {
		const r = await read(csvTableReader, GOLDEN.csv?.[0]?.bytes as Uint8Array, "csv");
		expect(r.units.map((u) => u.label)).toEqual(["columns", "rows 1–25", "rows 26–50", "rows 51–60"]);
		expect(r.units[0]?.text).toBe("name city amount id");
		expect(r.units.some((u) => u.extra)).toBe(false);
		const first = r.units[1]?.text.split("\n")[0];
		expect(first).toBe("Hazel, 0 · Moonbridge · 100000");
		expect(r.units[1]?.text).toContain("10.5");
		// The delimiter is the one the lines agree on, not the first line's commonest.
		const titled = await read(
			csvTableReader,
			"Kiosk, Walnut and Hazel\nname;city\nAtlas;Nebula\nCobalt;Amber\n",
			"csv",
		);
		expect(titled.units[1]?.text).toBe("name · city\nAtlas · Nebula\nCobalt · Amber");
		const semi = await read(csvTableReader, "a;b\nx;y\n", "csv");
		expect(semi.units[1]?.text).toBe("x · y");
		const tsv = await read(csvTableReader, "a\tb\nx,1\ty\n", "tsv");
		expect(tsv.units[1]?.text).toBe("x,1 · y");
	});

	it(
		"keeps a huge header line once, capped, and within the output limit",
		async () => {
			const header = `${"h".repeat(5_000_000)},${"col ".repeat(1_250_000)}`;
			const bytes = enc(`${header}\n${Array.from({ length: 100 }, (_, i) => `row${i},x`).join("\n")}\n`);
			const r = await csvTableReader.read(bytes, ctx("csv", { maxOutputChars: 10_000 }));
			const total = r.units.reduce((a, u) => a + u.text.length + (u.extra?.length ?? 0), 0);
			expect(total).toBeLessThanOrEqual(10_000);
			expect(r.units[0]?.n).toBe(0);
			expect(r.units[0]?.text.length).toBeLessThanOrEqual(4096);
			expect(r.units.filter((u) => u.n === 0)).toHaveLength(1);
			expect(r.units.filter((u) => u.n > 0).length).toBe(4);
			const tiny = await csvTableReader.read(bytes, ctx("csv", { maxOutputChars: 100 }));
			expect(tiny.units.reduce((a, u) => a + u.text.length, 0)).toBeLessThanOrEqual(100);
			expect(tiny.flags).toContain("truncated");
			// two reads of an 11 MB header line: a few seconds, more than the runner's default limit when busy
		},
		budget(30_000),
	);

	it("caps a canvas's group labels and a drawing's frame names, counted against the output limit", async () => {
		const canvas = enc(
			JSON.stringify({
				nodes: [
					...Array.from({ length: 2000 }, (_, i) => ({
						type: "group",
						label: `group ${"g".repeat(50)} ${i}`,
					})),
					{ type: "text", text: "card" },
				],
			}),
		);
		const c = await canvasReader.read(canvas, ctx("canvas"));
		expect(c.units[0]?.text.length).toBeLessThanOrEqual(4096);
		const small = await canvasReader.read(canvas, ctx("canvas", { maxOutputChars: 50 }));
		expect(small.units.reduce((a, u) => a + u.text.length, 0)).toBeLessThanOrEqual(50);
		const drawing = enc(
			JSON.stringify({
				elements: Array.from({ length: 2000 }, (_, i) => ({
					type: "frame",
					name: `frame ${"f".repeat(50)} ${i}`,
				})),
			}),
		);
		const x = await excalidrawReader.read(drawing, ctx("excalidraw"));
		expect(x.units[0]?.text.length).toBeLessThanOrEqual(4096);
	});

	it("reads JSON keys and strings, JSON Lines, and deep nesting without recursion", async () => {
		const r = await read(jsonReader, GOLDEN.json?.[0]?.bytes as Uint8Array, "json");
		expect(r.units[0]?.text).toBe("title\nNebula\nitems\nname\nKiosk");
		const lines = await read(jsonReader, '{"a":"one"}\n{"b":"two"}\nbroken\n', "jsonl");
		expect(lines.units[0]?.text).toBe("a\none\nb\ntwo");
		await expect(read(jsonReader, "not json at all", "json")).rejects.toThrow(ReadError);
		let deep: unknown = "bottom";
		for (let i = 0; i < 100_000; i++) deep = [deep];
		expect(jsonWords(deep, 100).text).toBe("bottom");
	});

	it("reads a canvas in reading order, with group labels in the meta unit", async () => {
		const r = await read(canvasReader, GOLDEN.canvas?.[0]?.bytes as Uint8Array, "canvas");
		expect(r.units[0]).toEqual({ n: 0, label: "groups", text: "Ideas" });
		expect(r.units[1]?.text).toBe(
			"First card about Walnut\n\nCobalt plan.pdf\n\nSecond card\n\nhttps://example.com/atlas\n\nleads to",
		);
		await expect(read(canvasReader, "[1,2]", "canvas")).rejects.toThrow(ReadError);
	});

	it("reads the text elements of a drawing, not deleted ones, with frame names in the meta unit", async () => {
		const r = await read(excalidrawReader, GOLDEN.excalidraw?.[0]?.bytes as Uint8Array, "excalidraw");
		expect(r.units).toEqual([
			{ n: 0, label: "frames", text: "Overview" },
			{ n: 1, label: "line 1", text: "Amber Studio flow" },
		]);
		await expect(read(excalidrawReader, '{"type":"x"}', "excalidraw")).rejects.toThrow(ReadError);
	});

	it("reads libraries: item names in the meta unit and the text of every item, both versions", async () => {
		const v2 = JSON.stringify({
			type: "excalidrawlib",
			version: 2,
			libraryItems: [
				{ name: "Kiosk badge", elements: [{ type: "text", text: "Walnut kiosk" }, { type: "rectangle" }] },
				{ name: "", elements: [{ type: "text", originalText: "Hazel arrow", isDeleted: false }] },
				{ name: "Gone", elements: [{ type: "text", text: "deleted", isDeleted: true }] },
			],
		});
		const r = await read(excalidrawReader, v2, "excalidrawlib");
		expect(r.units).toEqual([
			{ n: 0, label: "items", text: "Kiosk badge\nGone" },
			{ n: 1, label: "lines 1–3", text: "Walnut kiosk\n\nHazel arrow" },
		]);
		const v1 = JSON.stringify({
			type: "excalidrawlib",
			version: 1,
			library: [[{ type: "text", text: "Nebula mark" }], 3],
		});
		expect((await read(excalidrawReader, v1, "excalidrawlib")).units).toEqual([
			{ n: 1, label: "line 1", text: "Nebula mark" },
		]);
		await expect(read(excalidrawReader, "[]", "excalidrawlib")).rejects.toThrow(ReadError);
	});
});

describe("reader registry", () => {
	it("finds the reader by extension, first claim wins, and keeps kind codes stable", () => {
		const reg = defaultRegistry();
		expect(reg.forFile("TXT")?.id).toBe("text");
		expect(reg.forFile("canvas")?.id).toBe("canvas");
		expect(reg.forFile("md")).toBeNull();
		expect(reg.forFile("pdf")?.id).toBe("pdf");
		expect(reg.forFile("docx")?.id).toBe("docx");
		expect(reg.forFile("fodt")?.id).toBe("odf");
		expect(reg.forFile("csv")).toBe(csvTableReader);
		expect(reg.forFile("doc")).toBeNull();
		expect(defaultRegistry({ legacy: true }).forFile("doc")?.id).toBe("doc");
		// One reader per id, with a kind code each.
		const all = defaultRegistry({ legacy: true }).readers;
		expect(new Set(all.map((r) => r.id)).size).toBe(all.length);
		expect(all.filter((r) => kindCode(r.id) === 0).map((r) => r.id)).toEqual([]);
		expect(reg.extensions).toContain("tsv");
		expect([kindCode("text"), kindCode("pdf"), kindCode("unknown"), kindName(10)]).toEqual([1, 10, 0, "pdf"]);
		const other: FileReader = { id: "other-text", version: 1, exts: ["txt", "zzz"], read: plainTextReader.read };
		const both = new ReaderRegistry([plainTextReader, other]);
		expect(both.forFile("txt")?.id).toBe("text");
		expect(both.forFile("zzz")?.id).toBe("other-text");
		expect(() => new ReaderRegistry([plainTextReader, { ...plainTextReader }])).toThrow(/two readers/);
		expect(reg.signatureOf(plainTextReader)).toBe("text@1");
	});

	it("runs a reader under its limits and reports a reader that throws something else as a bug", async () => {
		const ok = await runReader(plainTextReader, enc("hello world"), "txt");
		expect(isFailure(ok)).toBe(false);
		expect(await runReader(plainTextReader, enc("hello"), "txt", { ...DEFAULT_LIMITS, maxInputBytes: 2 })).toEqual({
			code: "limit",
			message: "file too large",
		});
		const broken: FileReader = {
			id: "broken",
			version: 1,
			exts: ["x"],
			read: () => {
				throw new TypeError("oops");
			},
		};
		expect(await runReader(broken, enc("x"), "x")).toEqual({ code: "bug", message: "TypeError" });
	});

	it("lists no extension that notes use", () => {
		for (const r of TEXT_READERS) expect(r.exts).not.toContain("md");
	});
});

describe("reader contract", () => {
	for (const r of TEXT_READERS) readerContract(r, GOLDEN[r.id] ?? []);
});
