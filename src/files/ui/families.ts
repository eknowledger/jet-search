/**
 * The file types as the Files settings list them: one row per family, each with its extensions and a
 * switch. Pure: discovery, the estimate and the Kind counts all ask here which family an extension is in
 * and whether it is on.
 */
import { FILE_EXTENSIONS, LEGACY_EXTENSIONS } from "../readers/exts";

export type FamilyId = "pdf" | "office" | "ebook" | "text" | "canvas" | "mail" | "legacy";

export type Family = { id: FamilyId; name: string; exts: readonly string[]; default: boolean };

const OWN: ReadonlyArray<Family> = [
	{ id: "pdf", name: "PDF", exts: ["pdf"], default: true },
	{
		id: "office",
		name: "Word, Excel, PowerPoint and OpenDocument",
		// With the macro-enabled files, templates and shows, and flat OpenDocument files.
		exts: [
			"docx",
			"xlsx",
			"pptx",
			"odt",
			"ods",
			"odp",
			"docm",
			"dotx",
			"dotm",
			"xlsm",
			"xltx",
			"xltm",
			"pptm",
			"ppsx",
			"ppsm",
			"potx",
			"potm",
			"odg",
			"ott",
			"ots",
			"otp",
			"fodt",
			"fods",
			"fodp",
		],
		default: true,
	},
	{
		id: "ebook",
		name: "Ebooks and web pages",
		exts: ["epub", "html", "htm", "rtf", "fb2", "xhtml"],
		default: true,
	},
	{
		id: "canvas",
		name: "Canvas and notebooks",
		exts: ["canvas", "excalidraw", "ipynb", "excalidrawlib"],
		default: true,
	},
	{ id: "mail", name: "Mail and subtitles", exts: ["eml", "mbox", "srt", "vtt", "mbx"], default: true },
	// Word, Excel and PowerPoint 97 to 2003, Outlook messages, Mobipocket books and Apple iWork.
	{ id: "legacy", name: "Older Office formats", exts: [...LEGACY_EXTENSIONS], default: false },
];

const TAKEN = new Set(OWN.flatMap((f) => f.exts));

/** Text and code: every other extension the readers take (the field lists them; you add or remove). */
export const TEXT_EXTS: readonly string[] = [...FILE_EXTENSIONS].filter((e) => !TAKEN.has(e));

export const FAMILIES: ReadonlyArray<Family> = [
	...OWN.slice(0, 3),
	{ id: "text", name: "Text and code", exts: TEXT_EXTS, default: true },
	...OWN.slice(3),
];

/** The extensions shown in the settings pills (the ones people know; the readers take a few more). */
export const PILLS: Readonly<Partial<Record<FamilyId, readonly string[]>>> = {
	pdf: ["pdf"],
	office: ["docx", "xlsx", "pptx", "odt", "ods", "odp"],
	ebook: ["epub", "html", "rtf"],
	canvas: ["canvas", "ipynb"],
	mail: ["eml", "mbox", "srt", "vtt"],
};

export type FamilySettings = { families: Partial<Record<FamilyId, boolean>>; textExts: readonly string[] | null };

/** The family an extension is in (lower case, no dot); text and code when you added it there. */
export const familyOf = (ext: string, textExts: readonly string[] | null = null): FamilyId | null => {
	const e = ext.toLowerCase();
	for (const f of OWN) if (f.exts.includes(e)) return f.id;
	return (textExts ?? TEXT_EXTS).includes(e) ? "text" : null;
};

/** Whether files with this extension are read, by your switches. */
export const wantedExt = (ext: string, s: FamilySettings): boolean => {
	const f = familyOf(ext, s.textExts);
	if (!f) return false;
	return s.families[f] ?? FAMILIES.find((x) => x.id === f)?.default ?? false;
};

/** The text and code field, cut short: "java, c, py, js, ts, json, yaml, log, … 60 more". */
export const shortExts = (exts: readonly string[], shown = 8): string => {
	const lead = ["java", "c", "py", "js", "ts", "json", "yaml", "log"].filter((e) => exts.includes(e));
	const first = [...lead, ...exts.filter((e) => !lead.includes(e))].slice(0, shown);
	const rest = exts.length - first.length;
	return rest > 0 ? `${first.join(", ")}, … ${rest} more` : first.join(", ");
};

/** What was typed in the field: extensions, commas or spaces between, dots dropped, each once. */
export const parseExts = (typed: string): string[] => [
	...new Set(
		typed
			.split(/[\s,;]+/u)
			.map((x) => x.trim().toLowerCase().replace(/^\./u, ""))
			.filter((x) => /^[a-z0-9]{1,10}$/u.test(x)),
	),
];
