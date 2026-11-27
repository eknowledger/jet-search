/**
 * How a file found by Files is opened, pure. Obsidian's own views first; the system's app only for
 * document types the readers index (a vault can hold scripts and programs, and ↵ on a result must never
 * run one); anything else is shown in the file explorer instead.
 */

/** Opened in Obsidian itself. */
const VIEWS: ReadonlySet<string> = new Set([
	"md",
	"canvas",
	"pdf",
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"avif",
	"bmp",
	"svg",
	"mp3",
	"wav",
	"m4a",
	"ogg",
	"flac",
	"3gp",
	"webm",
	"mp4",
	"ogv",
	"mov",
	"mkv",
]);

/** Handed to the system's app: documents only, never anything that can run. */
const DOCUMENTS: ReadonlySet<string> = new Set([
	"docx",
	"xlsx",
	"pptx",
	"odt",
	"ods",
	"odp",
	"epub",
	"fb2",
	"rtf",
	"doc",
	"xls",
	"ppt",
	"pages",
	"numbers",
	"key",
	"eml",
	"msg",
	"mbox",
	"srt",
	"vtt",
	"ipynb",
	"bib",
	"csv",
	"tsv",
	"txt",
	"text",
	"log",
]);

export type OpenWay = "view" | "system" | "reveal";

/** The extension that decides: the last one, lower case (`x.pdf.command` is a `command`). */
const lastExt = (path: string): string => {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

export const openWay = (path: string): OpenWay => {
	const ext = lastExt(path);
	if (VIEWS.has(ext)) return "view";
	if (DOCUMENTS.has(ext)) return "system";
	return "reveal";
};
