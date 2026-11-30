/**
 * The pages of a TIFF file (its IFD chain), read without decoding anything: the image reader lists a scan's
 * or a fax's pages from it, the OCR worker decodes them (`tiff.ts`). Pure.
 */

export type TiffPage = {
	width: number;
	height: number;
	bits: number[];
	samples: number;
	compression: number;
	photometric: number;
	fillOrder: number;
	t4: number;
	predictor: number;
	rowsPerStrip: number;
	strips: Array<[offset: number, length: number]>;
	colorMap: number[] | null;
	tiled: boolean;
	planar: number;
};

/** Pages read from one file, at most; IFDs past this are not listed. */
export const TIFF_MAX_PAGES = 1000;

/** The tags read; the values of any other tag are never read. */
const USED = new Set([256, 257, 258, 259, 262, 266, 273, 277, 278, 279, 284, 292, 317, 320, 322, 324]);
/** Values read from one file in all, at most: a file of many pages that each claim huge tables reads no more. */
const MAX_VALUES = 1 << 21;

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 6: 1, 7: 1, 8: 2, 9: 4 };

/** Whether the bytes start as a classic TIFF (II*\0 or MM\0*). */
export const isTiff = (b: Uint8Array): boolean =>
	b.length >= 8 &&
	((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) ||
		(b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42));

/** The pages of a TIFF, from its IFD chain; null when it is not a classic TIFF or its first IFD does not parse. */
export const tiffPages = (b: Uint8Array): TiffPage[] | null => {
	if (!isTiff(b)) return null;
	const le = b[0] === 0x49;
	const u16 = (i: number): number =>
		i + 2 <= b.length ? (le ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!) : -1;
	const u32 = (i: number): number =>
		i + 4 <= b.length
			? (le
					? b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)
					: (b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0
			: -1;
	const pages: TiffPage[] = [];
	const seen = new Set<number>();
	let budget = MAX_VALUES;
	let at = u32(4);
	while (at > 0 && at < b.length && !seen.has(at) && pages.length < TIFF_MAX_PAGES) {
		seen.add(at);
		const n = u16(at);
		if (n <= 0 || at + 2 + n * 12 + 4 > b.length) break;
		const tags = new Map<number, number[]>();
		for (let k = 0; k < n; k++) {
			const e = at + 2 + k * 12;
			const tag = u16(e);
			const type = u16(e + 2);
			const count = u32(e + 4);
			const size = TYPE_SIZE[type];
			if (!USED.has(tag) || !size || count < 1 || count > budget) continue;
			budget -= count;
			const where = size * count <= 4 ? e + 8 : u32(e + 8);
			if (where < 0 || where + size * count > b.length) continue;
			const vals: number[] = [];
			for (let i = 0; i < count; i++) {
				const p = where + i * size;
				vals.push(size === 1 ? b[p]! : size === 2 ? u16(p) : u32(p));
			}
			tags.set(tag, vals);
		}
		const one = (t: number, d: number): number => tags.get(t)?.[0] ?? d;
		const offsets = tags.get(273) ?? [];
		const counts = tags.get(279) ?? [];
		const width = one(256, 0);
		const height = one(257, 0);
		const rowsPerStrip = Math.min(one(278, height), height);
		// As many strips as the rows need, no more (a table of a million strips over one page is not read).
		const stripsNeeded = rowsPerStrip > 0 ? Math.ceil(height / rowsPerStrip) : 0;
		if (width > 0 && height > 0 && rowsPerStrip > 0 && offsets.length <= stripsNeeded)
			pages.push({
				width,
				height,
				bits: tags.get(258) ?? [1],
				samples: one(277, 1),
				compression: one(259, 1),
				photometric: one(262, 0),
				fillOrder: one(266, 1),
				t4: one(292, 0),
				predictor: one(317, 1),
				rowsPerStrip,
				strips: offsets.map((o, i) => [o, counts[i] ?? 0]),
				colorMap: tags.get(320) ?? null,
				tiled: tags.has(322) || tags.has(324),
				planar: one(284, 1),
			});
		at = u32(at + 2 + n * 12);
	}
	return pages.length ? pages : null;
};
