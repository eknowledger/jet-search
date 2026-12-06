import { afterEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import { mbText, ocrOffer } from "../../../src/files/ocr/offer";
import { PACK_PINS } from "../../../src/files/ocr/pins";
import { OcrConfirm, OcrLangs } from "../../../src/files/ui/confirms";
import { buttonNamed } from "../../settings-ui";

const bytes = (...ids: string[]) => ids.reduce((a, id) => a + PACK_PINS[id]!.bytes, 0);
const settle = async () => {
	for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

afterEach(() => document.body.empty());

describe("the offer of scan and image search", () => {
	it("offers both lanes' packs at once, by what each is for, with the time from what was found", () => {
		const o = ocrOffer({ pages: 340, images: 120 }, ["en"], { webgpu: true });
		expect(o.packs.sort()).toEqual(["checker", "photo", "scan"]);
		expect(o.scans).toEqual({ bytes: bytes("scan"), extra: [] });
		expect(o.photos).toEqual({ bytes: bytes("photo"), scripts: "Latin, Chinese, Japanese" });
		expect(o.check.bytes).toBe(bytes("checker"));
		expect(o.download).toBe(bytes("scan", "photo", "checker"));
		expect(mbText(o.download)).toBe("37.7 MB");
		expect(o.seconds[0]).toBeLessThan(o.seconds[1]);
		expect(o.cpuSeconds).toBeGreaterThan(o.seconds[0]);
	});

	it("adds a language's files and leaves out what is installed", () => {
		const o = ocrOffer({ pages: 1, images: 0 }, ["en", "ar"], { installed: new Set(["scan", "photo"]) });
		expect(o.scans).toEqual({ bytes: 0, extra: [{ name: "Arabic", bytes: bytes("scan-ara") }] });
		expect(o.photos.scripts).toBe("Latin, Chinese, Japanese, Arabic");
		expect(o.packs.sort()).toEqual(["checker", "photo-arabic", "photo-det5", "scan-ara"]);
		expect(o.download).toBe(bytes("checker", "photo-arabic", "photo-det5", "scan-ara"));
	});

	it("offers the half-precision set's packs, with their sizes, for the half-precision set", () => {
		const o = ocrOffer({ pages: 1, images: 1 }, ["en", "ar"], { set: "f16", installed: new Set(["scan"]) });
		expect(o.packs.sort()).toEqual(["checker-f16", "photo-arabic-f16", "photo-det5-f16", "photo-f16", "scan-ara"]);
		expect(o.photos.bytes).toBe(bytes("photo-f16", "photo-det5-f16", "photo-arabic-f16"));
		expect(o.check.bytes).toBe(bytes("checker-f16"));
		expect(o.download).toBe(bytes("checker-f16", "photo-arabic-f16", "photo-det5-f16", "photo-f16", "scan-ara"));
	});

	it("names the languages the Cyrillic recogniser reads, not the whole script", () => {
		const o = ocrOffer({ pages: 0, images: 4 }, ["ru"]);
		expect(o.photos.scripts).toBe("Russian and Ukrainian (East Slavic Cyrillic)");
	});
});

describe("the confirm of scan and image search", () => {
	it("says what it found and downloads only after its button, with the progress; a failure turns nothing on", async () => {
		const calls: string[] = [];
		let fail = true;
		const m = new OcrConfirm(new App() as never, {
			offer: async () => ocrOffer({ pages: 12, images: 3 }, ["en"], { webgpu: true }),
			languages: () => calls.push("languages"),
			start: async (o, progress) => {
				calls.push(`start ${o.packs.length}`);
				progress(1e6, o.download);
				if (fail) throw new Error("downloading failed (HTTP 404)");
			},
		});
		m.open();
		await settle();
		const text = document.querySelector(".jet-mconfirm")?.textContent ?? "";
		expect(text).toContain("Found 12 scanned PDF pages and 3 images.");
		expect(text).toContain("Images and photos33.2 MB Latin, Chinese, Japanese");
		expect(text).toContain("without WebGPU");
		expect(calls).toEqual([]);
		buttonNamed(document, "Languages…")?.click();
		expect(calls).toEqual(["languages"]);
		buttonNamed(document, /Download 37\.7 MB and start/)?.click();
		await settle();
		expect(calls).toEqual(["languages", "start 3"]);
		expect(document.querySelector(".jet-mstatus")?.textContent).toBe(
			"Nothing was turned on: downloading failed (HTTP 404)",
		);
		fail = false;
		buttonNamed(document, /Download 37\.7 MB and start/)?.click();
		await settle();
		expect(document.querySelector(".jet-mconfirm")).toBeNull();
	});

	it("the languages dialog: English always, a language's size, its sum, and Use these saves them", () => {
		let saved: string[] = [];
		const m = new OcrLangs(new App() as never, {
			chosen: ["en"],
			installed: new Set(),
			set: "f32",
			save: (l) => (saved = l),
		});
		m.open();
		const row = (name: string) =>
			[...document.querySelectorAll<HTMLElement>(".fx-lr")].find(
				(r) => r.querySelector(".nm")?.firstChild?.textContent === name,
			);
		expect(row("English")?.querySelector(".fx-ck")?.classList.contains("is-lock")).toBe(true);
		expect(row("Arabic")?.querySelector(".sz")?.textContent).toBe(mbText(bytes("scan-ara")));
		row("Arabic")?.click();
		expect(document.querySelector(".fx-lsum")?.textContent).toContain("English, Arabic");
		buttonNamed(document, "Use these")?.click();
		expect(saved).toEqual(["en", "ar"]);
	});

	it("the languages dialog sizes a script's download from the set offered", () => {
		const sizeOf = (set: "f32" | "f16") => {
			document.body.empty();
			new OcrLangs(new App() as never, {
				chosen: ["en"],
				installed: new Set(),
				set,
				save: () => undefined,
			}).open();
			const korean = [...document.querySelectorAll<HTMLElement>(".fx-lr")].find(
				(r) => r.querySelector(".nm")?.firstChild?.textContent === "Korean",
			);
			return korean?.querySelector(".sz")?.textContent;
		};
		expect(sizeOf("f32")).toBe(mbText(bytes("photo-korean")));
		expect(sizeOf("f16")).toBe(mbText(bytes("photo-korean-f16")));
	});

	it("the languages dialog sizes each language again from the set the WebGPU check answers with, while open", async () => {
		let answer = (_set: "f32" | "f16"): void => undefined;
		const m = new OcrLangs(new App() as never, {
			chosen: ["en", "el"],
			installed: new Set(["scan", "photo", "checker"]),
			set: "f32",
			later: new Promise((r) => (answer = r)),
			save: () => undefined,
		});
		m.open();
		const row = (name: string) =>
			[...document.querySelectorAll<HTMLElement>(".fx-lr")].find(
				(r) => r.querySelector(".nm")?.firstChild?.textContent === name,
			);
		const sum = () => document.querySelector(".fx-lsum")?.textContent;
		// Greek: its scans' size, and what its photos add, of each set.
		expect(row("Greek")?.querySelector(".sz")?.textContent).toBe(mbText(bytes("scan-ell")));
		expect(row("Greek")?.querySelector("i")?.textContent).toBe(`photos add ${mbText(bytes("photo-greek"))}`);
		expect(row("Korean")?.querySelector(".sz")?.textContent).toBe(mbText(bytes("photo-korean")));
		expect(sum()).toBe(`English, Greek · ${mbText(bytes("scan-ell", "photo-greek", "photo-det5"))} to download`);
		answer("f16");
		await settle();
		expect(row("Greek")?.querySelector(".sz")?.textContent).toBe(mbText(bytes("scan-ell")));
		expect(row("Greek")?.querySelector("i")?.textContent).toBe(`photos add ${mbText(bytes("photo-greek-f16"))}`);
		expect(row("Korean")?.querySelector(".sz")?.textContent).toBe(mbText(bytes("photo-korean-f16")));
		// The half-precision set's runtime and checker are not installed: they are part of its download.
		expect(sum()).toBe(
			`English, Greek · ${mbText(bytes("scan-ell", "photo-f16", "checker-f16", "photo-greek-f16", "photo-det5-f16"))} to download`,
		);
		m.close();
	});

	it("the languages dialog lists the vault's own languages first, keeps its place on a click and works with keys", () => {
		let saved: string[] = [];
		const m = new OcrLangs(new App() as never, {
			chosen: ["en"],
			installed: new Set(),
			set: "f32",
			found: [
				{ tag: "ar", words: 1200 },
				{ tag: "el", words: 40 },
			],
			save: (l) => (saved = l),
		});
		m.open();
		const groups = [...document.querySelectorAll<HTMLElement>(".fx-lg")];
		expect(groups.map((g) => g.querySelector(".fx-lh")?.textContent)).toEqual([
			"Found in the vault",
			"Latin script",
			"Other scripts",
			"Chinese, Japanese and Korean",
		]);
		const names = (g: HTMLElement) => [...g.querySelectorAll(".nm")].map((n) => n.firstChild?.textContent);
		expect(names(groups[0]!)).toEqual(["Arabic", "Greek"]);
		expect(groups[0]!.textContent).toContain("1,200 words in the vault");
		// Listed once: not again under Other scripts.
		expect(names(groups[2]!)).not.toContain("Arabic");
		const arabic = groups[0]!.querySelector<HTMLElement>(".fx-lr")!;
		expect(arabic.getAttribute("role")).toBe("checkbox");
		expect(arabic.getAttribute("aria-checked")).toBe("false");
		arabic.click();
		// The same row is updated in place (the list is not drawn again, so it keeps its scroll).
		expect(groups[0]!.querySelector(".fx-lr")).toBe(arabic);
		expect(arabic.getAttribute("aria-checked")).toBe("true");
		expect(arabic.querySelector(".fx-ck")?.classList.contains("is-on")).toBe(true);
		const greek = groups[0]!.querySelectorAll<HTMLElement>(".fx-lr")[1]!;
		greek.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
		expect(greek.getAttribute("aria-checked")).toBe("true");
		expect(document.querySelector(".fx-lsum")?.textContent).toMatch(
			/^English, Arabic, Greek · [\d.]+ MB to download$/,
		);
		buttonNamed(document, "Use these")?.click();
		expect(saved).toEqual(["en", "ar", "el"]);
	});
});
