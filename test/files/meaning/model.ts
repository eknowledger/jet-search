import { type MeaningModel, packModel, unpackModel } from "../../../src/meaning/model";

/** A safetensors file holding one F32 table. */
const safetensors = (rows: number[][]): ArrayBuffer => {
	const cols = rows[0]?.length ?? 0;
	const header = JSON.stringify({
		embeddings: { dtype: "F32", shape: [rows.length, cols], data_offsets: [0, rows.length * cols * 4] },
	});
	const h = new TextEncoder().encode(header.padEnd(header.length + ((4 - ((8 + header.length) % 4)) % 4), " "));
	const buf = new ArrayBuffer(8 + h.byteLength + rows.length * cols * 4);
	new DataView(buf).setBigUint64(0, BigInt(h.byteLength), true);
	new Uint8Array(buf, 8, h.byteLength).set(h);
	new Float32Array(buf, 8 + h.byteLength).set(rows.flat());
	return buf;
};

/**
 * A tiny model of 8 numbers a piece, with three topics: pets (cat, kitten, purr), money (ledger,
 * invoice, budget) and weather (rain, storm, cloud); small words are near nothing.
 */
const WORDS: Array<[string, number[]]> = [
	["[PAD]", [0, 0, 0, 0, 0, 0, 0, 0]],
	["[UNK]", [0, 0, 0, 0, 0, 0, 0, 0]],
	["cat", [1, 0.1, 0, 0, 0, 0, 0.05, 0]],
	["kitten", [0.9, 0.2, 0, 0, 0, 0, 0, 0.05]],
	["purr", [0.8, 0.3, 0.05, 0, 0, 0, 0, 0]],
	["ledger", [0, 0, 1, 0.1, 0, 0, 0, 0.05]],
	["invoice", [0, 0, 0.9, 0.2, 0, 0, 0.05, 0]],
	["budget", [0, 0, 0.8, 0.3, 0, 0.05, 0, 0]],
	["rain", [0, 0, 0, 0, 1, 0.1, 0, 0]],
	["storm", [0, 0, 0, 0, 0.9, 0.2, 0, 0.05]],
	["cloud", [0, 0.05, 0, 0, 0.8, 0.3, 0, 0]],
	["where", [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.2, 0.2]],
	["is", [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.2, 0.2]],
	["the", [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.2, 0.2]],
	["my", [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.2, 0.2]],
	["what", [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.2, 0.2]],
	["walnut", [0.1, 0, 0.1, 0, 0.1, 0, 0.5, 0.5]],
	["orchard", [0.1, 0, 0.1, 0, 0.1, 0, 0.5, 0.4]],
	["##s", [0, 0, 0, 0, 0, 0, 0, 0.01]],
];

export const tinyPacked = (): ArrayBuffer => {
	const vocab = Object.fromEntries(WORDS.map(([w], i) => [w, i]));
	return packModel(
		safetensors(WORDS.map(([, r]) => r)),
		JSON.stringify({ model: { unk_token: "[UNK]", vocab } }),
		256,
	);
};

export const tinyModel = (): MeaningModel => unpackModel(tinyPacked(), "tiny-8");
