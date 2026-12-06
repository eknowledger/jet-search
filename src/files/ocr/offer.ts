import { estimateOcr } from "./estimate";
import { langInfo, type LangPlan, langPlan } from "./langs";
import { inSet, type PackSet, withRequires } from "./packs";
import { PACK_PINS } from "./pins";
import { route, routePacks } from "./route";

/**
 * What the confirm of scan and image search says (pure): what was found, each download by what it is for, its
 * size, and the time as a range. Both lanes' packs are offered at once, whatever was found now (pictures and
 * scans added later need no second confirm).
 */

export const LANG_NAMES: Readonly<Record<string, string>> = {
	en: "English",
	fr: "French",
	de: "German",
	es: "Spanish",
	it: "Italian",
	nl: "Dutch",
	ca: "Catalan",
	cs: "Czech",
	da: "Danish",
	et: "Estonian",
	id: "Indonesian",
	ms: "Malay",
	no: "Norwegian",
	nb: "Norwegian Bokmål",
	sv: "Swedish",
	vi: "Vietnamese",
	la: "Latin",
	pt: "Portuguese",
	ar: "Arabic",
	fa: "Persian",
	ur: "Urdu",
	he: "Hebrew",
	el: "Greek",
	ru: "Russian",
	uk: "Ukrainian",
	hi: "Hindi",
	mr: "Marathi",
	bn: "Bengali",
	ta: "Tamil",
	ml: "Malayalam",
	th: "Thai",
	syr: "Syriac",
	zh: "Chinese",
	ja: "Japanese",
	ko: "Korean",
};

const SCRIPT_NAMES: Readonly<Record<string, string>> = {
	v6: "Latin, Chinese, Japanese",
	arabic: "Arabic",
	devanagari: "Devanagari",
	// PP-OCR's East Slavic recogniser: Russian, Ukrainian and Belarusian, not the other Cyrillic languages.
	cyrillic: "Russian and Ukrainian (East Slavic Cyrillic)",
	greek: "Greek",
	tamil: "Tamil",
	thai: "Thai",
	korean: "Korean",
};

export type OcrOffer = {
	pages: number;
	images: number;
	/** Bytes to download for each row (0: installed already). */
	/** The scan pack (Tesseract and English), and each other language's file. */
	scans: { bytes: number; extra: Array<{ name: string; bytes: number }> };
	photos: { bytes: number; scripts: string };
	check: { bytes: number };
	download: number;
	packs: string[];
	/** Seconds, low and high, with WebGPU when it is there; and the central time without it. */
	seconds: [number, number];
	cpuSeconds: number;
	webgpu: boolean | null;
	plan: LangPlan;
};

const bytesOf = (ids: readonly string[], installed: ReadonlySet<string>): number =>
	ids.filter((id) => !installed.has(id)).reduce((a, id) => a + (PACK_PINS[id]?.bytes ?? 0), 0);

export const ocrOffer = (
	found: { pages: number; images: number },
	langs: readonly string[],
	o: {
		installed?: ReadonlySet<string>;
		webgpu?: boolean | null;
		/** The set of PP-OCR packs offered (pack-set.ts `offerSet`); full precision by default. */
		set?: PackSet;
	} = {},
): OcrOffer => {
	const installed = o.installed ?? new Set<string>();
	const plan = langPlan(langs);
	const set = o.set ?? "f32";
	const checker = inSet("checker", set);
	const scanPacks = withRequires(routePacks(route("pdf-page", plan), set));
	const photoPacks = withRequires(routePacks(route("image", plan), set));
	const all = [...new Set([...scanPacks, ...photoPacks])];
	const packs = all.filter((p) => !installed.has(p));
	const extra = scanPacks
		.filter((p) => p.startsWith("scan-"))
		.map((p) => {
			const tess = p.slice("scan-".length);
			const tag = plan.langs.find((l) => langInfo(l)?.tess === tess) ?? tess;
			return { name: LANG_NAMES[tag] ?? tag, bytes: bytesOf([p], installed) };
		});
	const photoOnly = photoPacks.filter((p) => p !== checker && !scanPacks.includes(p));
	const webgpu = o.webgpu ?? null;
	const gpu = estimateOcr(found, plan, { webgpu: webgpu === false ? false : true });
	const cpu = estimateOcr(found, plan, { webgpu: false });
	return {
		...found,
		scans: {
			bytes: bytesOf(
				scanPacks.filter((p) => !p.startsWith("scan-")),
				installed,
			),
			extra,
		},
		photos: { bytes: bytesOf(photoOnly, installed), scripts: plan.rec.map((r) => SCRIPT_NAMES[r] ?? r).join(", ") },
		check: {
			bytes: bytesOf(
				photoPacks.filter((p) => p === checker),
				installed,
			),
		},
		download: bytesOf(packs, new Set()),
		packs,
		seconds: gpu.seconds,
		cpuSeconds: (cpu.seconds[0] + cpu.seconds[1]) / 2,
		webgpu,
		plan,
	};
};

/** "37.6 MB", "0.3 MB". */
export const mbText = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;
