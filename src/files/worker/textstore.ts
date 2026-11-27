import type { FileUnit } from "../readers/types";

/**
 * Each file's unit text kept for excerpts and for indexing again without reading the file: units in
 * chunks of about 64 KB of text, each chunk one deflate-raw stream (`CompressionStream`, built into
 * the platform), keyed `fileId:chunk`.
 */

/** One stored unit: its number, label and text (with its extra text after a blank line). */
export type StoredUnit = [n: number, label: string, text: string];

export const CHUNK_CHARS = 64 * 1024;

const pipe = async (bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> => {
	const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
	return new Uint8Array(await out.arrayBuffer());
};

export const deflate = (bytes: Uint8Array): Promise<Uint8Array> => pipe(bytes, new CompressionStream("deflate-raw"));
export const inflate = (bytes: Uint8Array): Promise<Uint8Array> => pipe(bytes, new DecompressionStream("deflate-raw"));

/** A file's units as stored chunks. */
export const packText = async (fileId: number, units: readonly FileUnit[]): Promise<Array<[string, Uint8Array]>> => {
	const chunks: StoredUnit[][] = [];
	let cur: StoredUnit[] = [];
	let size = 0;
	for (const u of units) {
		const text = u.extra ? `${u.text}\n\n${u.extra}` : u.text;
		if (size > 0 && size + text.length > CHUNK_CHARS) {
			chunks.push(cur);
			cur = [];
			size = 0;
		}
		cur.push([u.n, u.label, text]);
		size += text.length;
	}
	if (cur.length) chunks.push(cur);
	const enc = new TextEncoder();
	return Promise.all(
		chunks.map(async (c, i): Promise<[string, Uint8Array]> => [
			`${fileId}:${i}`,
			await deflate(enc.encode(JSON.stringify(c))),
		]),
	);
};

/** The stored units of a file from its chunks (in order); a chunk that does not inflate is skipped. */
export const unpackText = async (chunks: readonly Uint8Array[]): Promise<StoredUnit[]> => {
	const dec = new TextDecoder();
	const out: StoredUnit[] = [];
	for (const c of chunks) {
		try {
			const units = JSON.parse(dec.decode(await inflate(c))) as StoredUnit[];
			if (Array.isArray(units)) out.push(...units);
		} catch {
			// A damaged chunk loses its excerpts only; the index does not depend on it.
		}
	}
	return out;
};
