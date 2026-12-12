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

/** A file's units in chunks of about `CHUNK_CHARS` (a unit is never split). */
const split = (units: readonly FileUnit[]): StoredUnit[][] => {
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
	return chunks;
};

/** The first unit number of each stored chunk: which chunk holds a unit, without reading the others. */
export const chunkStarts = (units: readonly FileUnit[]): number[] => split(units).map((c) => c[0]?.[0] ?? 0);

/** The chunk that holds unit `n`, from the chunk starts (units are stored in order). */
export const chunkOf = (starts: readonly number[], n: number): number => {
	let i = 0;
	while (i + 1 < starts.length && (starts[i + 1] as number) <= n) i++;
	return i;
};

/** One stored chunk: its key and its deflated bytes. */
export const packChunk = async (fileId: number, i: number, chunk: StoredUnit[]): Promise<[string, Uint8Array]> => [
	`${fileId}:${i}`,
	await deflate(new TextEncoder().encode(JSON.stringify(chunk))),
];

/** A file's units in their stored chunks, not yet deflated (a worker deflates them one at a time). */
export const textChunks = (units: readonly FileUnit[]): StoredUnit[][] => split(units);

/** A file's units as stored chunks. */
export const packText = (fileId: number, units: readonly FileUnit[]): Promise<Array<[string, Uint8Array]>> =>
	Promise.all(split(units).map((c, i) => packChunk(fileId, i, c)));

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
