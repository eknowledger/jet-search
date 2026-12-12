/** CID to Unicode for the Adobe Japan1, GB1, CNS1 and Korea1 collections. Each table is decoded on first use only. */
import { CID_DATA } from "./cid-data";
import { inflateRaw } from "./inflate";

/** The text of a CID, or undefined when the collection has none. */
export type CidTable = (cid: number) => string | undefined;

const TABLES = new Map<string, CidTable>();

const decodeTable = (count: number, size: number, b64: string): CidTable => {
	const bin = atob(b64);
	const z = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) z[i] = bin.charCodeAt(i);
	const d = inflateRaw(z, 0, size);
	const t = new Uint16Array(count);
	let prev = 0;
	for (let i = 0; i < count; i++) {
		prev = (prev + (d[i]! | (d[count + i]! << 8))) & 0xffff;
		t[i] = prev;
	}
	// CIDs whose text is longer than one UTF-16 unit: "<cid delta> <text>" lines after the two byte planes
	const long = new Map<number, string>();
	let cid = 0;
	for (const line of new TextDecoder().decode(d.subarray(count * 2)).split("\n")) {
		const sp = line.indexOf(" ");
		if (sp < 1) continue;
		cid += +line.slice(0, sp);
		long.set(cid, line.slice(sp + 1));
	}
	return (c) => {
		const u = t[c];
		return u ? String.fromCharCode(u) : long.get(c);
	};
};

/** The table of a collection ("Japan1", "GB1", "CNS1", "Korea1"); null for any other ordering. */
export const cidTable = (o: string): CidTable | null => {
	if (!/^(Japan1|GB1|CNS1|Korea1)$/.test(o)) return null;
	let t = TABLES.get(o);
	if (!t) {
		const [count, size, b64] = CID_DATA[o]!;
		t = decodeTable(count, size, b64);
		TABLES.set(o, t);
	}
	return t;
};

/** The collections decoded so far (for tests and diagnostics). */
export const loadedCidTables = (): string[] => [...TABLES.keys()];
