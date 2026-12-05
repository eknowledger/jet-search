/** Helpers for formats that are zips of XML parts (Office Open XML, OpenDocument, EPUB, iWork '09). */

import type { ReadContext } from "../types";
import { inflatedFor, msLeft } from "./budget";
import type { DocMeta } from "./doc";
import { XmlScanner, attr, type XmlHandlers, type XmlOptions } from "./xml";
import { fromBytes, openZip, type Zip, type ZipEntry, type ZipSource } from "./zip";

/** Opens a zip, from its bytes or a source, under the context's limits: its deadline and its inflate cap. */
export const openZipFor = (bytes: Uint8Array | ZipSource, ctx: ReadContext): Promise<Zip> =>
	openZip(bytes instanceof Uint8Array ? fromBytes(bytes) : bytes, {
		ms: Math.max(1, msLeft(ctx)),
		maxTotalOut: ctx.limits.maxInflatedBytes,
		maxEntryOut: Math.min(256 << 20, ctx.limits.maxInflatedBytes),
		shared: inflatedFor(ctx),
	});

/** The zip signature at the start of the bytes. */
export const isZip = (head: Uint8Array): boolean =>
	head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4;

/** Drives an XML scanner over one zip entry, streamed and bounded by the zip's limits. */
export const scanEntry = async (zip: Zip, en: ZipEntry, handlers: XmlHandlers, opts?: XmlOptions): Promise<void> => {
	const sc = new XmlScanner(handlers, opts);
	for await (const s of zip.textChunks(en)) sc.write(s);
	sc.end();
};

/** The whole decoded text of a part, or null when it is missing. */
export const textOf = async (zip: Zip, name: string): Promise<string | null> => {
	const en = zip.get(name);
	if (!en) return null;
	let o = "";
	for await (const s of zip.textChunks(en)) o += s;
	return o;
};

/** Resolves a relationship target against the folder of the part that owns the relationships. */
export const resolve = (baseDir: string, target: string): string => {
	if (target.startsWith("/")) return target.slice(1);
	const parts = (baseDir + target).split("/");
	const o: string[] = [];
	for (const p of parts) {
		if (p === "..") o.pop();
		else if (p !== "." && p !== "") o.push(p);
	}
	return o.join("/");
};

export type Rel = { target: string; type: string };

/** The internal relationships of a part (`_rels/<part>.rels`), by id. */
export const readRels = async (zip: Zip, partPath: string): Promise<Map<string, Rel>> => {
	const dir = partPath.slice(0, partPath.lastIndexOf("/") + 1);
	const relName = dir + "_rels/" + partPath.slice(dir.length) + ".rels";
	const en = zip.get(relName);
	const out = new Map<string, Rel>();
	if (!en) return out;
	await scanEntry(zip, en, {
		open(n, a) {
			if (n === "Relationship") {
				const id = attr(a, "Id");
				const t = attr(a, "Target");
				if (id && t && attr(a, "TargetMode") !== "External")
					out.set(id, { target: resolve(dir, t), type: attr(a, "Type") ?? "" });
			}
		},
	});
	return out;
};

/** The main part named by the package relationships (`_rels/.rels`), else `fallback`. */
export const officeDocument = async (zip: Zip, fallback: string): Promise<string> => {
	let main = fallback;
	const en = zip.get("_rels/.rels");
	if (en)
		await scanEntry(zip, en, {
			open(n, a) {
				if (n === "Relationship" && (attr(a, "Type") ?? "").endsWith("/officeDocument")) {
					const t = attr(a, "Target");
					if (t !== undefined) main = t.startsWith("/") ? t.slice(1) : t;
				}
			},
		});
	return main;
};

const CORE_KEYS = new Set([
	"title",
	"creator",
	"subject",
	"keywords",
	"description",
	"lastModifiedBy",
	"created",
	"modified",
	"language",
]);

/** `docProps/core.xml` (Dublin Core) as { title, creator, ... }. */
export const coreProps = async (zip: Zip): Promise<DocMeta> => {
	const en = zip.get("docProps/core.xml");
	const m: Record<string, string> = {};
	if (!en) return m;
	let cur: string | null = null;
	await scanEntry(zip, en, {
		open(n) {
			cur = n;
		},
		close() {
			cur = null;
		},
		text(t) {
			if (!cur) return;
			const k = cur.slice(cur.indexOf(":") + 1);
			if (CORE_KEYS.has(k) && t.trim()) m[k] = (m[k] ?? "") + t;
		},
	});
	for (const k of Object.keys(m)) m[k] = unescapeOffice(m[k] as string).trim();
	return m;
};

/**
 * Office's escapes for characters XML cannot hold (`_x000D_` for a carriage return) decoded; the control
 * characters they stand for become spaces.
 */
export const unescapeOffice = (s: string): string =>
	s.indexOf("_x") < 0
		? s
		: s
				.replace(/_x([0-9a-f]{4})_/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
				// eslint-disable-next-line no-control-regex -- C0 controls become spaces
				.replace(/[\u0000-\u001f]+/g, " ");

const GUID_LIKE = /^[{(]?[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}[)}]?$/i;

/**
 * Text properties beyond the core ones: Company and Manager (docProps/app.xml) and the string values of custom
 * properties (docProps/custom.xml), without identifiers (GUIDs) and very long values.
 */
export const extraProps = async (zip: Zip): Promise<string[]> => {
	const out: string[] = [];
	const add = (v: string): void => {
		const t = unescapeOffice(v).trim();
		if (t && t.length <= 1000 && !GUID_LIKE.test(t) && !out.includes(t)) out.push(t);
	};
	const app = zip.get("docProps/app.xml");
	if (app) {
		let cur: string | null = null;
		let v = "";
		await scanEntry(zip, app, {
			open(n) {
				cur = n === "Company" || n === "Manager" ? n : null;
				v = "";
			},
			close() {
				if (cur) add(v);
				cur = null;
			},
			text(t) {
				if (cur) v += t;
			},
		});
	}
	const custom = zip.get("docProps/custom.xml");
	if (custom) {
		let inStr = false;
		let v = "";
		await scanEntry(zip, custom, {
			open(n, _a, sc) {
				inStr = !sc && (n === "vt:lpwstr" || n === "vt:lpstr" || n === "vt:bstr");
				v = "";
			},
			close() {
				if (inStr) add(v);
				inStr = false;
			},
			text(t) {
				if (inStr) v += t;
			},
		});
	}
	return out;
};
