import { PACK_PINS } from "./pins";

/**
 * OCR packs: the engines and models, downloaded only after the user confirms. A pack is a folder of files
 * and a `manifest.json` that lists each file's SHA-256 and size. Jet pins every manifest's SHA-256 in its
 * own code (pins.ts), so a pack is trusted only if its manifest matches the pin and each file matches the
 * manifest. Bytes that fail either check are never stored and never run.
 */

/** Where the packs live: a separate public repository, one folder per pack. */
export const PACK_BASE = "https://raw.githubusercontent.com/eknowledger/jet-search-packs/v2/packs/";

export type PackFile = {
	/** The file's name for the engine, for example "det.onnx". */
	name: string;
	/** The stored file in the pack's folder: the name, or the name and ".gz" when stored gzipped. */
	path: string;
	/** Size and SHA-256 of the stored file (what is downloaded and kept). */
	bytes: number;
	sha256: string;
	gzip: boolean;
	/** Size and SHA-256 after gunzip (the same as above when not gzipped). */
	rawBytes: number;
	rawSha256: string;
};

export type PackManifest = {
	id: string;
	format: 1;
	about: string;
	sources: string[];
	files: PackFile[];
	/** The files' total size, in bytes. */
	bytes: number;
};

export type PackErrorCode = "unknown-pack" | "bad-manifest" | "bad-file" | "download" | "missing" | "cancelled";

export class PackError extends Error {
	readonly code: PackErrorCode;
	constructor(code: PackErrorCode, message: string) {
		super(message);
		this.name = "PackError";
		this.code = code;
	}
}

export type PackPin = { manifest: string; manifestBytes: number; bytes: number };
/** Pins by pack id. The plugin uses PACK_PINS; tests pass their own. */
export type Pins = Readonly<Record<string, PackPin>>;

export const PACK_IDS: readonly string[] = Object.keys(PACK_PINS);

/**
 * The PP-OCR packs come in two sets: full precision (float32) and half precision (float16), which uses less
 * GPU memory and is faster but runs on WebGPU only where the GPU has `shader-f16`. Each set holds the runtime
 * and the same models; the scan packs (Tesseract) are in neither and serve both.
 */
export type PackSet = "f32" | "f16";

/** A half-precision pack's id: the full-precision one's, and this. */
const F16 = "-f16";

const isPpPack = (id: string): boolean => id === "photo" || id === "checker" || id.startsWith("photo-");

/** A PP-OCR pack's id in a set, from its full-precision id; a scan pack's id as it is. */
export const inSet = (id: string, set: PackSet): string => (set === "f16" && isPpPack(id) ? `${id}${F16}` : id);

/** Packs a full-precision or scan pack needs: the script packs need the runtime and a detector, a language file the engine. */
const requires = (id: string): string[] => {
	if (id.startsWith("scan-")) return ["scan"];
	if (id === "checker" || id === "photo-det5") return ["photo"];
	if (id.startsWith("photo-")) return ["photo", "photo-det5"];
	return [];
};

/** Packs a pack needs to work, from its own set: a half-precision pack needs the half-precision runtime. */
export const packRequires = (id: string): string[] =>
	id.endsWith(F16) ? requires(id.slice(0, -F16.length)).map((r) => inSet(r, "f16")) : requires(id);

/** The packs and everything they need, each once, a pack's needs before the pack. */
export const withRequires = (ids: Iterable<string>, pins: Pins = PACK_PINS): string[] => {
	const out: string[] = [];
	const add = (id: string): void => {
		if (out.includes(id)) return;
		if (!pins[id]) throw new PackError("unknown-pack", `no OCR pack named ${id}`);
		for (const r of packRequires(id)) if (pins[r]) add(r);
		out.push(id);
	};
	for (const id of ids) add(id);
	return out;
};

/** Download size of the packs not yet installed, in bytes (from the pins: known before any download). */
export const downloadBytes = (
	ids: Iterable<string>,
	installed: ReadonlySet<string> = new Set(),
	pins: Pins = PACK_PINS,
): number =>
	withRequires(ids, pins)
		.filter((id) => !installed.has(id))
		.reduce((s, id) => s + pins[id]!.bytes, 0);

const HEX64 = /^[0-9a-f]{64}$/;
const SAFE_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const hex = (buf: ArrayBuffer): string =>
	[...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** SHA-256 of some bytes, as lower-case hex. */
export const sha256 = async (bytes: ArrayBuffer | Uint8Array): Promise<string> =>
	hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));

/** The pack's manifest, if these bytes are the pinned ones; else a PackError. */
export const checkManifest = async (
	id: string,
	bytes: ArrayBuffer | Uint8Array,
	pins: Pins = PACK_PINS,
): Promise<PackManifest> => {
	const pin = pins[id];
	if (!pin) throw new PackError("unknown-pack", `no OCR pack named ${id}`);
	if (bytes.byteLength !== pin.manifestBytes || (await sha256(bytes)) !== pin.manifest)
		throw new PackError(
			"bad-manifest",
			`the manifest of the ${id} pack is not the expected one (its checksum differs)`,
		);
	let m: PackManifest;
	try {
		m = JSON.parse(new TextDecoder().decode(bytes)) as PackManifest;
	} catch {
		throw new PackError("bad-manifest", `the manifest of the ${id} pack cannot be read`);
	}
	const ok =
		m &&
		m.id === id &&
		m.format === 1 &&
		Array.isArray(m.files) &&
		m.files.every(
			(f) =>
				typeof f.name === "string" &&
				SAFE_PATH.test(f.name) &&
				typeof f.path === "string" &&
				SAFE_PATH.test(f.path) &&
				f.path !== "manifest.json" &&
				HEX64.test(f.sha256) &&
				HEX64.test(f.rawSha256) &&
				Number.isSafeInteger(f.bytes) &&
				Number.isSafeInteger(f.rawBytes),
		) &&
		m.bytes === m.files.reduce((s, f) => s + f.bytes, 0);
	if (!ok) throw new PackError("bad-manifest", `the manifest of the ${id} pack is malformed`);
	return m;
};

/** Whether stored bytes are the file the manifest lists. */
export const checkFile = async (f: PackFile, bytes: ArrayBuffer | Uint8Array): Promise<boolean> =>
	bytes.byteLength === f.bytes && (await sha256(bytes)) === f.sha256;

const gunzip = async (bytes: Uint8Array): Promise<Uint8Array> => {
	const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
};

/**
 * A stored file, checked, then gunzipped when it is stored so, and checked again: the bytes an engine
 * may run. Throws PackError("bad-file") on any difference.
 */
export const openFile = async (f: PackFile, stored: ArrayBuffer | Uint8Array): Promise<Uint8Array> => {
	const bytes = stored instanceof Uint8Array ? stored : new Uint8Array(stored);
	if (!(await checkFile(f, bytes)))
		throw new PackError("bad-file", `${f.path} is not the expected file (its checksum differs)`);
	if (!f.gzip) return bytes;
	let raw: Uint8Array;
	try {
		raw = await gunzip(bytes);
	} catch {
		throw new PackError("bad-file", `${f.path} cannot be unpacked`);
	}
	if (raw.byteLength !== f.rawBytes || (await sha256(raw)) !== f.rawSha256)
		throw new PackError("bad-file", `${f.name} is not the expected file after unpacking`);
	return raw;
};

/** A pack as stored: its manifest's bytes and each stored file, by path. Handed to the OCR worker. */
export type PackBytes = { manifest: ArrayBuffer; files: Record<string, ArrayBuffer> };

/**
 * Opens a stored pack: the manifest against its pin, each file against the manifest; files by name. With
 * `names`, only those files are opened (a model read again).
 */
export const openPack = async (
	id: string,
	pack: PackBytes,
	pins: Pins = PACK_PINS,
	names?: readonly string[],
): Promise<Map<string, Uint8Array>> => {
	const m = await checkManifest(id, pack.manifest, pins);
	const out = new Map<string, Uint8Array>();
	for (const f of m.files) {
		if (names && !names.includes(f.name)) continue;
		const stored = pack.files[f.path];
		if (!stored) throw new PackError("missing", `${f.path} of the ${id} pack is missing`);
		out.set(f.name, await openFile(f, stored));
	}
	return out;
};
