/* Copyright 2012 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/*
 * JBIG2 decoding for the PDF JBIG2Decode filter (ITU-T T.88, embedded stream organisation): generic regions
 * (arithmetic and MMR), symbol dictionaries and text regions (arithmetic and Huffman), refinement inside them,
 * pattern dictionaries and halftone regions, custom Huffman tables, page information. Ported from pdf.js (Mozilla
 * Foundation, Apache License 2.0) to TypeScript; changed: a pixel budget (page, each region, and all decoded bitmaps
 * together), deadline checks inside the region loops, and typed errors.
 */
import { ArithmeticDecoder } from "./arith";
import { CCITTFaxDecoder, type ByteReader } from "./ccitt";
import { ImageDecodeError } from "./image-error";

type Point = { x: number; y: number };
type Bitmap = Uint8Array[];
type RegionInfo = { width: number; height: number; x: number; y: number; combinationOperator: number };

const SEGMENT_TYPES: readonly (string | null)[] = [
	"SymbolDictionary",
	null,
	null,
	null,
	"IntermediateTextRegion",
	null,
	"ImmediateTextRegion",
	"ImmediateLosslessTextRegion",
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	"PatternDictionary",
	null,
	null,
	null,
	"IntermediateHalftoneRegion",
	null,
	"ImmediateHalftoneRegion",
	"ImmediateLosslessHalftoneRegion",
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	"IntermediateGenericRegion",
	null,
	"ImmediateGenericRegion",
	"ImmediateLosslessGenericRegion",
	"IntermediateGenericRefinementRegion",
	null,
	"ImmediateGenericRefinementRegion",
	"ImmediateLosslessGenericRefinementRegion",
	null,
	null,
	null,
	null,
	"PageInformation",
	"EndOfPage",
	"EndOfStripe",
	"EndOfFile",
	"Profiles",
	"Tables",
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	null,
	"Extension",
];
const CODING_TEMPLATES: readonly (readonly Point[])[] = [
	[
		{ x: -1, y: -2 },
		{ x: 0, y: -2 },
		{ x: 1, y: -2 },
		{ x: -2, y: -1 },
		{ x: -1, y: -1 },
		{ x: 0, y: -1 },
		{ x: 1, y: -1 },
		{ x: 2, y: -1 },
		{ x: -4, y: 0 },
		{ x: -3, y: 0 },
		{ x: -2, y: 0 },
		{ x: -1, y: 0 },
	],
	[
		{ x: -1, y: -2 },
		{ x: 0, y: -2 },
		{ x: 1, y: -2 },
		{ x: 2, y: -2 },
		{ x: -2, y: -1 },
		{ x: -1, y: -1 },
		{ x: 0, y: -1 },
		{ x: 1, y: -1 },
		{ x: 2, y: -1 },
		{ x: -3, y: 0 },
		{ x: -2, y: 0 },
		{ x: -1, y: 0 },
	],
	[
		{ x: -1, y: -2 },
		{ x: 0, y: -2 },
		{ x: 1, y: -2 },
		{ x: -2, y: -1 },
		{ x: -1, y: -1 },
		{ x: 0, y: -1 },
		{ x: 1, y: -1 },
		{ x: -2, y: 0 },
		{ x: -1, y: 0 },
	],
	[
		{ x: -3, y: -1 },
		{ x: -2, y: -1 },
		{ x: -1, y: -1 },
		{ x: 0, y: -1 },
		{ x: 1, y: -1 },
		{ x: -4, y: 0 },
		{ x: -3, y: 0 },
		{ x: -2, y: 0 },
		{ x: -1, y: 0 },
	],
];
const REFINEMENT_TEMPLATES: readonly { coding: readonly Point[]; reference: readonly Point[] }[] = [
	{
		coding: [
			{ x: 0, y: -1 },
			{ x: 1, y: -1 },
			{ x: -1, y: 0 },
		],
		reference: [
			{ x: 0, y: -1 },
			{ x: 1, y: -1 },
			{ x: -1, y: 0 },
			{ x: 0, y: 0 },
			{ x: 1, y: 0 },
			{ x: -1, y: 1 },
			{ x: 0, y: 1 },
			{ x: 1, y: 1 },
		],
	},
	{
		coding: [
			{ x: -1, y: -1 },
			{ x: 0, y: -1 },
			{ x: 1, y: -1 },
			{ x: -1, y: 0 },
		],
		reference: [
			{ x: 0, y: -1 },
			{ x: -1, y: 0 },
			{ x: 0, y: 0 },
			{ x: 1, y: 0 },
			{ x: 0, y: 1 },
			{ x: 1, y: 1 },
		],
	},
];
const REUSED_CONTEXTS = [39717, 1941, 229, 405];
const REFINEMENT_REUSED_CONTEXTS = [32, 8];
const STANDARD_TABLES: Record<number, readonly (readonly (number | string)[])[]> = {
	"1": [
		[0, 1, 4, 0],
		[16, 2, 8, 2],
		[272, 3, 16, 6],
		[65808, 3, 32, 7],
	],
	"2": [
		[0, 1, 0, 0],
		[1, 2, 0, 2],
		[2, 3, 0, 6],
		[3, 4, 3, 14],
		[11, 5, 6, 30],
		[75, 6, 32, 62],
		[6, 63],
	],
	"3": [
		[-256, 8, 8, 254],
		[0, 1, 0, 0],
		[1, 2, 0, 2],
		[2, 3, 0, 6],
		[3, 4, 3, 14],
		[11, 5, 6, 30],
		[-257, 8, 32, 255, "lower"],
		[75, 7, 32, 126],
		[6, 62],
	],
	"4": [
		[1, 1, 0, 0],
		[2, 2, 0, 2],
		[3, 3, 0, 6],
		[4, 4, 3, 14],
		[12, 5, 6, 30],
		[76, 5, 32, 31],
	],
	"5": [
		[-255, 7, 8, 126],
		[1, 1, 0, 0],
		[2, 2, 0, 2],
		[3, 3, 0, 6],
		[4, 4, 3, 14],
		[12, 5, 6, 30],
		[-256, 7, 32, 127, "lower"],
		[76, 6, 32, 62],
	],
	"6": [
		[-2048, 5, 10, 28],
		[-1024, 4, 9, 8],
		[-512, 4, 8, 9],
		[-256, 4, 7, 10],
		[-128, 5, 6, 29],
		[-64, 5, 5, 30],
		[-32, 4, 5, 11],
		[0, 2, 7, 0],
		[128, 3, 7, 2],
		[256, 3, 8, 3],
		[512, 4, 9, 12],
		[1024, 4, 10, 13],
		[-2049, 6, 32, 62, "lower"],
		[2048, 6, 32, 63],
	],
	"7": [
		[-1024, 4, 9, 8],
		[-512, 3, 8, 0],
		[-256, 4, 7, 9],
		[-128, 5, 6, 26],
		[-64, 5, 5, 27],
		[-32, 4, 5, 10],
		[0, 4, 5, 11],
		[32, 5, 5, 28],
		[64, 5, 6, 29],
		[128, 4, 7, 12],
		[256, 3, 8, 1],
		[512, 3, 9, 2],
		[1024, 3, 10, 3],
		[-1025, 5, 32, 30, "lower"],
		[2048, 5, 32, 31],
	],
	"8": [
		[-15, 8, 3, 252],
		[-7, 9, 1, 508],
		[-5, 8, 1, 253],
		[-3, 9, 0, 509],
		[-2, 7, 0, 124],
		[-1, 4, 0, 10],
		[0, 2, 1, 0],
		[2, 5, 0, 26],
		[3, 6, 0, 58],
		[4, 3, 4, 4],
		[20, 6, 1, 59],
		[22, 4, 4, 11],
		[38, 4, 5, 12],
		[70, 5, 6, 27],
		[134, 5, 7, 28],
		[262, 6, 7, 60],
		[390, 7, 8, 125],
		[646, 6, 10, 61],
		[-16, 9, 32, 510, "lower"],
		[1670, 9, 32, 511],
		[2, 1],
	],
	"9": [
		[-31, 8, 4, 252],
		[-15, 9, 2, 508],
		[-11, 8, 2, 253],
		[-7, 9, 1, 509],
		[-5, 7, 1, 124],
		[-3, 4, 1, 10],
		[-1, 3, 1, 2],
		[1, 3, 1, 3],
		[3, 5, 1, 26],
		[5, 6, 1, 58],
		[7, 3, 5, 4],
		[39, 6, 2, 59],
		[43, 4, 5, 11],
		[75, 4, 6, 12],
		[139, 5, 7, 27],
		[267, 5, 8, 28],
		[523, 6, 8, 60],
		[779, 7, 9, 125],
		[1291, 6, 11, 61],
		[-32, 9, 32, 510, "lower"],
		[3339, 9, 32, 511],
		[2, 0],
	],
	"10": [
		[-21, 7, 4, 122],
		[-5, 8, 0, 252],
		[-4, 7, 0, 123],
		[-3, 5, 0, 24],
		[-2, 2, 2, 0],
		[2, 5, 0, 25],
		[3, 6, 0, 54],
		[4, 7, 0, 124],
		[5, 8, 0, 253],
		[6, 2, 6, 1],
		[70, 5, 5, 26],
		[102, 6, 5, 55],
		[134, 6, 6, 56],
		[198, 6, 7, 57],
		[326, 6, 8, 58],
		[582, 6, 9, 59],
		[1094, 6, 10, 60],
		[2118, 7, 11, 125],
		[-22, 8, 32, 254, "lower"],
		[4166, 8, 32, 255],
		[2, 2],
	],
	"11": [
		[1, 1, 0, 0],
		[2, 2, 1, 2],
		[4, 4, 0, 12],
		[5, 4, 1, 13],
		[7, 5, 1, 28],
		[9, 5, 2, 29],
		[13, 6, 2, 60],
		[17, 7, 2, 122],
		[21, 7, 3, 123],
		[29, 7, 4, 124],
		[45, 7, 5, 125],
		[77, 7, 6, 126],
		[141, 7, 32, 127],
	],
	"12": [
		[1, 1, 0, 0],
		[2, 2, 0, 2],
		[3, 3, 1, 6],
		[5, 5, 0, 28],
		[6, 5, 1, 29],
		[8, 6, 1, 60],
		[10, 7, 0, 122],
		[11, 7, 1, 123],
		[13, 7, 2, 124],
		[17, 7, 3, 125],
		[25, 7, 4, 126],
		[41, 8, 5, 254],
		[73, 8, 32, 255],
	],
	"13": [
		[1, 1, 0, 0],
		[2, 3, 0, 4],
		[3, 4, 0, 12],
		[4, 5, 0, 28],
		[5, 4, 1, 13],
		[7, 3, 3, 5],
		[15, 6, 1, 58],
		[17, 6, 2, 59],
		[21, 6, 3, 60],
		[29, 6, 4, 61],
		[45, 6, 5, 62],
		[77, 7, 6, 126],
		[141, 7, 32, 127],
	],
	"14": [
		[-2, 3, 0, 4],
		[-1, 3, 0, 5],
		[0, 1, 0, 0],
		[1, 3, 0, 6],
		[2, 3, 0, 7],
	],
	"15": [
		[-24, 7, 4, 124],
		[-8, 6, 2, 60],
		[-4, 5, 1, 28],
		[-2, 4, 0, 12],
		[-1, 3, 0, 4],
		[0, 1, 0, 0],
		[1, 3, 0, 5],
		[2, 4, 0, 13],
		[3, 5, 1, 29],
		[5, 6, 2, 61],
		[9, 7, 4, 125],
		[-25, 7, 32, 126, "lower"],
		[25, 7, 32, 127],
	],
};

const MAX_INT_32 = 2 ** 31 - 1;
const MIN_INT_32 = -(2 ** 31);

// ---- budgets: one decode at a time (the decoder is synchronous) ----
let MAX_PIXELS = Infinity;
let DEADLINE = 0;
let SPENT = 0;
let TICKS = 0;
const checkTime = (): void => {
	if (DEADLINE && (++TICKS & 63) === 0 && performance.now() > DEADLINE)
		throw new ImageDecodeError("timeout", "JBIG2 decode passed the deadline");
};
/** A bitmap of w x h is about to be decoded: within the page budget, and all bitmaps together within four pages. */
const spend = (w: number, h: number): void => {
	const n = w * h;
	if (!(n <= MAX_PIXELS)) throw new ImageDecodeError("limit", "JBIG2 region larger than the pixel budget");
	SPENT += n;
	if (SPENT > 4 * MAX_PIXELS) throw new ImageDecodeError("limit", "JBIG2 data decodes to too many pixels");
};
const corrupt = (m: string): ImageDecodeError => new ImageDecodeError("corrupt", m);
const unsupported = (m: string): ImageDecodeError => new ImageDecodeError("unsupported", m);

const log2 = (x: number): number => (x > 0 ? Math.ceil(Math.log2(x)) : 0);
const readInt8 = (data: Uint8Array, offset: number): number => (data[offset]! << 24) >> 24;
const readUint16 = (data: Uint8Array, offset: number): number => (data[offset]! << 8) | data[offset + 1]!;
const readUint32 = (data: Uint8Array, offset: number): number =>
	((data[offset]! << 24) | (data[offset + 1]! << 16) | (data[offset + 2]! << 8) | data[offset + 3]!) >>> 0;

class ContextCache {
	private map = new Map<string, Int8Array>();
	getContexts(id: string): Int8Array {
		let c = this.map.get(id);
		if (!c) {
			c = new Int8Array(1 << 16);
			this.map.set(id, c);
		}
		return c;
	}
}

class DecodingContext {
	data: Uint8Array;
	start: number;
	end: number;
	private dec: ArithmeticDecoder | null = null;
	private cache: ContextCache | null = null;
	constructor(data: Uint8Array, start: number, end: number) {
		this.data = data;
		this.start = start;
		this.end = end;
	}
	get decoder(): ArithmeticDecoder {
		return this.dec || (this.dec = new ArithmeticDecoder(this.data, this.start, this.end));
	}
	get contextCache(): ContextCache {
		return this.cache || (this.cache = new ContextCache());
	}
}

const decodeInteger = (contextCache: ContextCache, procedure: string, decoder: ArithmeticDecoder): number | null => {
	const contexts = contextCache.getContexts(procedure);
	let prev = 1;
	const readBits = (length: number): number => {
		let v = 0;
		for (let i = 0; i < length; i++) {
			const bit = decoder.readBit(contexts, prev);
			prev = prev < 256 ? (prev << 1) | bit : (((prev << 1) | bit) & 511) | 256;
			v = (v << 1) | bit;
		}
		return v >>> 0;
	};
	const sign = readBits(1);
	const value = readBits(1)
		? readBits(1)
			? readBits(1)
				? readBits(1)
					? readBits(1)
						? readBits(32) + 4436
						: readBits(12) + 340
					: readBits(8) + 84
				: readBits(6) + 20
			: readBits(4) + 4
		: readBits(2);
	let signedValue: number | undefined;
	if (sign === 0) signedValue = value;
	else if (value > 0) signedValue = -value;
	if (signedValue !== undefined && signedValue >= MIN_INT_32 && signedValue <= MAX_INT_32) return signedValue;
	return null;
};

const decodeIAID = (contextCache: ContextCache, decoder: ArithmeticDecoder, codeLength: number): number => {
	const contexts = contextCache.getContexts("IAID");
	let prev = 1;
	for (let i = 0; i < codeLength; i++) {
		const bit = decoder.readBit(contexts, prev);
		prev = (prev << 1) | bit;
	}
	if (codeLength < 31) return prev & ((1 << codeLength) - 1);
	return prev & 0x7fffffff;
};

const decodeBitmapTemplate0 = (width: number, height: number, decodingContext: DecodingContext): Bitmap => {
	const decoder = decodingContext.decoder;
	const contexts = decodingContext.contextCache.getContexts("GB");
	const bitmap: Bitmap = [];
	let contextLabel: number, i: number, j: number, pixel: number, row: Uint8Array, row1: Uint8Array, row2: Uint8Array;
	const OLD_PIXEL_MASK = 0x7bf7;
	for (i = 0; i < height; i++) {
		checkTime();
		row = bitmap[i] = new Uint8Array(width);
		row1 = i < 1 ? row : bitmap[i - 1]!;
		row2 = i < 2 ? row : bitmap[i - 2]!;
		contextLabel =
			(row2[0]! << 13) |
			(row2[1]! << 12) |
			(row2[2]! << 11) |
			(row1[0]! << 7) |
			(row1[1]! << 6) |
			(row1[2]! << 5) |
			(row1[3]! << 4);
		for (j = 0; j < width; j++) {
			row[j] = pixel = decoder.readBit(contexts, contextLabel);
			contextLabel =
				((contextLabel & OLD_PIXEL_MASK) << 1) |
				(j + 3 < width ? row2[j + 3]! << 11 : 0) |
				(j + 4 < width ? row1[j + 4]! << 4 : 0) |
				pixel;
		}
	}
	return bitmap;
};

const decodeBitmap = (
	mmr: boolean,
	width: number,
	height: number,
	templateIndex: number,
	prediction: boolean,
	skip: Bitmap | null,
	at: readonly Point[],
	decodingContext: DecodingContext,
): Bitmap => {
	spend(width, height);
	if (mmr) {
		const input = new Reader(decodingContext.data, decodingContext.start, decodingContext.end);
		return decodeMMRBitmap(input, width, height, false);
	}
	if (
		templateIndex === 0 &&
		!skip &&
		!prediction &&
		at.length === 4 &&
		at[0]!.x === 3 &&
		at[0]!.y === -1 &&
		at[1]!.x === -3 &&
		at[1]!.y === -1 &&
		at[2]!.x === 2 &&
		at[2]!.y === -2 &&
		at[3]!.x === -2 &&
		at[3]!.y === -2
	)
		return decodeBitmapTemplate0(width, height, decodingContext);
	const useskip = !!skip;
	const template = CODING_TEMPLATES[templateIndex]!.concat(at);
	template.sort((a, b) => a.y - b.y || a.x - b.x);
	const templateLength = template.length;
	const templateX = new Int8Array(templateLength);
	const templateY = new Int8Array(templateLength);
	const changingTemplateEntries: number[] = [];
	let reuseMask = 0,
		minX = 0,
		maxX = 0,
		minY = 0;
	let c: number, k: number;
	for (k = 0; k < templateLength; k++) {
		const t = template[k]!;
		templateX[k] = t.x;
		templateY[k] = t.y;
		minX = Math.min(minX, t.x);
		maxX = Math.max(maxX, t.x);
		minY = Math.min(minY, t.y);
		if (k < templateLength - 1 && t.y === template[k + 1]!.y && t.x === template[k + 1]!.x - 1)
			reuseMask |= 1 << (templateLength - 1 - k);
		else changingTemplateEntries.push(k);
	}
	const changingEntriesLength = changingTemplateEntries.length;
	const changingTemplateX = new Int8Array(changingEntriesLength);
	const changingTemplateY = new Int8Array(changingEntriesLength);
	const changingTemplateBit = new Uint16Array(changingEntriesLength);
	for (c = 0; c < changingEntriesLength; c++) {
		k = changingTemplateEntries[c]!;
		changingTemplateX[c] = template[k]!.x;
		changingTemplateY[c] = template[k]!.y;
		changingTemplateBit[c] = 1 << (templateLength - 1 - k);
	}
	const sbbLeft = -minX;
	const sbbTop = -minY;
	const sbbRight = width - maxX;
	const pseudoPixelContext = REUSED_CONTEXTS[templateIndex]!;
	let row = new Uint8Array(width);
	const bitmap: Bitmap = [];
	const decoder = decodingContext.decoder;
	const contexts = decodingContext.contextCache.getContexts("GB");
	let ltp = 0,
		j: number,
		i0: number,
		j0: number,
		contextLabel = 0,
		bit: number,
		shift: number;
	for (let i = 0; i < height; i++) {
		checkTime();
		if (prediction) {
			const sltp = decoder.readBit(contexts, pseudoPixelContext);
			ltp ^= sltp;
			if (ltp) {
				bitmap.push(row);
				continue;
			}
		}
		row = new Uint8Array(row);
		bitmap.push(row);
		for (j = 0; j < width; j++) {
			if (useskip && skip[i]![j]) {
				row[j] = 0;
				continue;
			}
			if (j >= sbbLeft && j < sbbRight && i >= sbbTop) {
				contextLabel = (contextLabel << 1) & reuseMask;
				for (k = 0; k < changingEntriesLength; k++) {
					i0 = i + changingTemplateY[k]!;
					j0 = j + changingTemplateX[k]!;
					bit = bitmap[i0]![j0]!;
					if (bit) {
						bit = changingTemplateBit[k]!;
						contextLabel |= bit;
					}
				}
			} else {
				contextLabel = 0;
				shift = templateLength - 1;
				for (k = 0; k < templateLength; k++, shift--) {
					j0 = j + templateX[k]!;
					if (j0 >= 0 && j0 < width) {
						i0 = i + templateY[k]!;
						if (i0 >= 0) {
							bit = bitmap[i0]![j0]!;
							if (bit) contextLabel |= bit << shift;
						}
					}
				}
			}
			const pixel = decoder.readBit(contexts, contextLabel);
			row[j] = pixel;
		}
	}
	return bitmap;
};

const decodeRefinement = (
	width: number,
	height: number,
	templateIndex: number,
	referenceBitmap: Bitmap,
	offsetX: number,
	offsetY: number,
	prediction: boolean,
	at: readonly Point[] | undefined,
	decodingContext: DecodingContext,
): Bitmap => {
	spend(width, height);
	let codingTemplate: readonly Point[] = REFINEMENT_TEMPLATES[templateIndex]!.coding;
	if (templateIndex === 0) codingTemplate = codingTemplate.concat([at![0]!]);
	const codingTemplateLength = codingTemplate.length;
	const codingTemplateX = new Int32Array(codingTemplateLength);
	const codingTemplateY = new Int32Array(codingTemplateLength);
	let k: number;
	for (k = 0; k < codingTemplateLength; k++) {
		codingTemplateX[k] = codingTemplate[k]!.x;
		codingTemplateY[k] = codingTemplate[k]!.y;
	}
	let referenceTemplate: readonly Point[] = REFINEMENT_TEMPLATES[templateIndex]!.reference;
	if (templateIndex === 0) referenceTemplate = referenceTemplate.concat([at![1]!]);
	const referenceTemplateLength = referenceTemplate.length;
	const referenceTemplateX = new Int32Array(referenceTemplateLength);
	const referenceTemplateY = new Int32Array(referenceTemplateLength);
	for (k = 0; k < referenceTemplateLength; k++) {
		referenceTemplateX[k] = referenceTemplate[k]!.x;
		referenceTemplateY[k] = referenceTemplate[k]!.y;
	}
	const referenceWidth = referenceBitmap[0]!.length;
	const referenceHeight = referenceBitmap.length;
	const pseudoPixelContext = REFINEMENT_REUSED_CONTEXTS[templateIndex]!;
	const bitmap: Bitmap = [];
	const decoder = decodingContext.decoder;
	const contexts = decodingContext.contextCache.getContexts("GR");
	let ltp = 0;
	for (let i = 0; i < height; i++) {
		checkTime();
		if (prediction) {
			const sltp = decoder.readBit(contexts, pseudoPixelContext);
			ltp ^= sltp;
			if (ltp) throw unsupported("JBIG2 refinement prediction is not supported");
		}
		const row = new Uint8Array(width);
		bitmap.push(row);
		for (let j = 0; j < width; j++) {
			let i0: number, j0: number;
			let contextLabel = 0;
			for (k = 0; k < codingTemplateLength; k++) {
				i0 = i + codingTemplateY[k]!;
				j0 = j + codingTemplateX[k]!;
				if (i0 < 0 || j0 < 0 || j0 >= width) contextLabel <<= 1;
				else contextLabel = (contextLabel << 1) | bitmap[i0]![j0]!;
			}
			for (k = 0; k < referenceTemplateLength; k++) {
				i0 = i + referenceTemplateY[k]! - offsetY;
				j0 = j + referenceTemplateX[k]! - offsetX;
				if (i0 < 0 || i0 >= referenceHeight || j0 < 0 || j0 >= referenceWidth) contextLabel <<= 1;
				else contextLabel = (contextLabel << 1) | referenceBitmap[i0]![j0]!;
			}
			const pixel = decoder.readBit(contexts, contextLabel);
			row[j] = pixel;
		}
	}
	return bitmap;
};

type SymbolHuffmanTables = {
	tableDeltaHeight: HuffmanTable;
	tableDeltaWidth: HuffmanTable;
	tableBitmapSize: HuffmanTable;
	tableAggregateInstances: HuffmanTable;
};
type TextHuffmanTables = {
	symbolIDTable: HuffmanTable;
	tableFirstS: HuffmanTable;
	tableDeltaS: HuffmanTable;
	tableDeltaT: HuffmanTable;
};

const decodeSymbolDictionary = (
	huffman: boolean,
	refinement: boolean,
	symbols: Bitmap[],
	numberOfNewSymbols: number,
	_numberOfExportedSymbols: number,
	huffmanTables: SymbolHuffmanTables | undefined,
	templateIndex: number,
	at: readonly Point[] | undefined,
	refinementTemplateIndex: number,
	refinementAt: readonly Point[] | undefined,
	decodingContext: DecodingContext,
	huffmanInput: Reader | undefined,
): Bitmap[] => {
	if (huffman && refinement) throw unsupported("JBIG2 symbol refinement with Huffman is not supported");
	const newSymbols: Bitmap[] = [];
	let currentHeight = 0;
	let symbolCodeLength = log2(symbols.length + numberOfNewSymbols);
	const decoder = decodingContext.decoder;
	const contextCache = decodingContext.contextCache;
	let tableB1: HuffmanTable | undefined, symbolWidths: number[] | undefined;
	if (huffman) {
		tableB1 = getStandardTable(1);
		symbolWidths = [];
		symbolCodeLength = Math.max(symbolCodeLength, 1);
	}
	while (newSymbols.length < numberOfNewSymbols) {
		checkTime();
		const deltaHeight = huffman
			? huffmanTables!.tableDeltaHeight.decode(huffmanInput!)
			: decodeInteger(contextCache, "IADH", decoder);
		currentHeight += deltaHeight as number;
		let currentWidth = 0,
			totalWidth = 0;
		const firstSymbol = huffman ? symbolWidths!.length : 0;
		for (;;) {
			checkTime();
			const deltaWidth = huffman
				? huffmanTables!.tableDeltaWidth.decode(huffmanInput!)
				: decodeInteger(contextCache, "IADW", decoder);
			if (deltaWidth === null) break;
			currentWidth += deltaWidth;
			totalWidth += currentWidth;
			let bitmap: Bitmap;
			if (refinement) {
				const numberOfInstances = decodeInteger(contextCache, "IAAI", decoder) as number;
				if (numberOfInstances > 1) {
					bitmap = decodeTextRegion(
						huffman,
						refinement,
						currentWidth,
						currentHeight,
						0,
						numberOfInstances,
						1,
						symbols.concat(newSymbols),
						symbolCodeLength,
						false,
						0,
						1,
						0,
						huffmanTables as unknown as TextHuffmanTables,
						refinementTemplateIndex,
						refinementAt,
						decodingContext,
						0,
						huffmanInput,
					);
				} else {
					const symbolId = decodeIAID(contextCache, decoder, symbolCodeLength);
					const rdx = decodeInteger(contextCache, "IARDX", decoder) as number;
					const rdy = decodeInteger(contextCache, "IARDY", decoder) as number;
					const symbol =
						symbolId < symbols.length ? symbols[symbolId]! : newSymbols[symbolId - symbols.length]!;
					bitmap = decodeRefinement(
						currentWidth,
						currentHeight,
						refinementTemplateIndex,
						symbol,
						rdx,
						rdy,
						false,
						refinementAt,
						decodingContext,
					);
				}
				newSymbols.push(bitmap);
			} else if (huffman) {
				symbolWidths!.push(currentWidth);
			} else {
				bitmap = decodeBitmap(
					false,
					currentWidth,
					currentHeight,
					templateIndex,
					false,
					null,
					at!,
					decodingContext,
				);
				newSymbols.push(bitmap);
			}
		}
		if (huffman && !refinement) {
			const input = huffmanInput!;
			const bitmapSize = huffmanTables!.tableBitmapSize.decode(input);
			input.byteAlign();
			let collectiveBitmap: Bitmap;
			if (bitmapSize === 0) {
				collectiveBitmap = readUncompressedBitmap(input, totalWidth, currentHeight);
			} else {
				const originalEnd = input.end;
				const bitmapEnd = input.position + (bitmapSize as number);
				input.end = bitmapEnd;
				spend(totalWidth, currentHeight);
				collectiveBitmap = decodeMMRBitmap(input, totalWidth, currentHeight, false);
				input.end = originalEnd;
				input.position = bitmapEnd;
			}
			const numberOfSymbolsDecoded = symbolWidths!.length;
			if (firstSymbol === numberOfSymbolsDecoded - 1) {
				newSymbols.push(collectiveBitmap);
			} else {
				let i: number,
					y: number,
					xMin = 0,
					xMax: number,
					bitmapWidth: number,
					symbolBitmap: Bitmap;
				for (i = firstSymbol; i < numberOfSymbolsDecoded; i++) {
					bitmapWidth = symbolWidths![i]!;
					xMax = xMin + bitmapWidth;
					symbolBitmap = [];
					for (y = 0; y < currentHeight; y++) symbolBitmap.push(collectiveBitmap[y]!.subarray(xMin, xMax));
					newSymbols.push(symbolBitmap);
					xMin = xMax;
				}
			}
		}
	}
	const exportedSymbols: Bitmap[] = [],
		flags: boolean[] = [];
	let currentFlag = false,
		i: number,
		ii: number;
	const totalSymbolsLength = symbols.length + numberOfNewSymbols;
	while (flags.length < totalSymbolsLength) {
		checkTime();
		let runLength = (
			huffman ? tableB1!.decode(huffmanInput!) : decodeInteger(contextCache, "IAEX", decoder)
		) as number;
		if (runLength > totalSymbolsLength - flags.length) runLength = totalSymbolsLength - flags.length + 1;
		while (runLength--) flags.push(currentFlag);
		currentFlag = !currentFlag;
	}
	for (i = 0, ii = symbols.length; i < ii; i++) if (flags[i]) exportedSymbols.push(symbols[i]!);
	for (let j = 0; j < numberOfNewSymbols; i++, j++) if (flags[i]) exportedSymbols.push(newSymbols[j]!);
	return exportedSymbols;
};

const decodeTextRegion = (
	huffman: boolean,
	refinement: boolean,
	width: number,
	height: number,
	defaultPixelValue: number,
	numberOfSymbolInstances: number,
	stripSize: number,
	inputSymbols: Bitmap[],
	symbolCodeLength: number,
	transposed: boolean,
	dsOffset: number,
	referenceCorner: number,
	combinationOperator: number,
	huffmanTables: TextHuffmanTables | undefined,
	refinementTemplateIndex: number,
	refinementAt: readonly Point[] | undefined,
	decodingContext: DecodingContext,
	logStripSize: number,
	huffmanInput: Reader | undefined,
): Bitmap => {
	if (huffman && refinement) throw unsupported("JBIG2 refinement with Huffman is not supported");
	spend(width, height);
	const bitmap: Bitmap = [];
	let i: number, row: Uint8Array | undefined;
	for (i = 0; i < height; i++) {
		row = new Uint8Array(width);
		if (defaultPixelValue) row.fill(defaultPixelValue);
		bitmap.push(row);
	}
	const decoder = decodingContext.decoder;
	const contextCache = decodingContext.contextCache;
	let stripT = huffman
		? -(huffmanTables!.tableDeltaT.decode(huffmanInput!) as number)
		: -(decodeInteger(contextCache, "IADT", decoder) as number);
	let firstS = 0;
	i = 0;
	while (i < numberOfSymbolInstances) {
		checkTime();
		const deltaT = huffman
			? huffmanTables!.tableDeltaT.decode(huffmanInput!)
			: decodeInteger(contextCache, "IADT", decoder);
		stripT += deltaT as number;
		const deltaFirstS = huffman
			? huffmanTables!.tableFirstS.decode(huffmanInput!)
			: decodeInteger(contextCache, "IAFS", decoder);
		firstS += deltaFirstS as number;
		let currentS = firstS;
		for (;;) {
			checkTime();
			let currentT = 0;
			if (stripSize > 1)
				currentT = (
					huffman ? huffmanInput!.readBits(logStripSize) : decodeInteger(contextCache, "IAIT", decoder)
				) as number;
			const t = stripSize * stripT + currentT;
			const symbolId = (
				huffman
					? huffmanTables!.symbolIDTable.decode(huffmanInput!)
					: decodeIAID(contextCache, decoder, symbolCodeLength)
			) as number;
			const applyRefinement =
				refinement && (huffman ? huffmanInput!.readBit() : decodeInteger(contextCache, "IARI", decoder));
			let symbolBitmap = inputSymbols[symbolId]!;
			let symbolWidth = symbolBitmap[0]!.length;
			let symbolHeight = symbolBitmap.length;
			if (applyRefinement) {
				const rdw = decodeInteger(contextCache, "IARDW", decoder) as number;
				const rdh = decodeInteger(contextCache, "IARDH", decoder) as number;
				const rdx = decodeInteger(contextCache, "IARDX", decoder) as number;
				const rdy = decodeInteger(contextCache, "IARDY", decoder) as number;
				symbolWidth += rdw;
				symbolHeight += rdh;
				symbolBitmap = decodeRefinement(
					symbolWidth,
					symbolHeight,
					refinementTemplateIndex,
					symbolBitmap,
					(rdw >> 1) + rdx,
					(rdh >> 1) + rdy,
					false,
					refinementAt,
					decodingContext,
				);
			}
			let increment = 0;
			if (!transposed) {
				if (referenceCorner > 1) currentS += symbolWidth - 1;
				else increment = symbolWidth - 1;
			} else if (!(referenceCorner & 1)) {
				currentS += symbolHeight - 1;
			} else {
				increment = symbolHeight - 1;
			}
			const offsetT = t - (referenceCorner & 1 ? 0 : symbolHeight - 1);
			const offsetS = currentS - (referenceCorner & 2 ? symbolWidth - 1 : 0);
			let s2: number, t2: number, symbolRow: Uint8Array;
			if (transposed) {
				for (s2 = 0; s2 < symbolHeight; s2++) {
					row = bitmap[offsetS + s2];
					if (!row) continue;
					symbolRow = symbolBitmap[s2]!;
					const maxWidth = Math.min(width - offsetT, symbolWidth);
					switch (combinationOperator) {
						case 0:
							for (t2 = 0; t2 < maxWidth; t2++) row[offsetT + t2]! |= symbolRow[t2]!;
							break;
						case 2:
							for (t2 = 0; t2 < maxWidth; t2++) row[offsetT + t2]! ^= symbolRow[t2]!;
							break;
						default:
							throw unsupported(`JBIG2 operator ${combinationOperator} is not supported`);
					}
				}
			} else {
				for (t2 = 0; t2 < symbolHeight; t2++) {
					row = bitmap[offsetT + t2];
					if (!row) continue;
					symbolRow = symbolBitmap[t2]!;
					switch (combinationOperator) {
						case 0:
							for (s2 = 0; s2 < symbolWidth; s2++) row[offsetS + s2]! |= symbolRow[s2]!;
							break;
						case 2:
							for (s2 = 0; s2 < symbolWidth; s2++) row[offsetS + s2]! ^= symbolRow[s2]!;
							break;
						default:
							throw unsupported(`JBIG2 operator ${combinationOperator} is not supported`);
					}
				}
			}
			i++;
			const deltaS = huffman
				? huffmanTables!.tableDeltaS.decode(huffmanInput!)
				: decodeInteger(contextCache, "IADS", decoder);
			if (deltaS === null) break;
			currentS += increment + deltaS + dsOffset;
		}
	}
	return bitmap;
};

const decodePatternDictionary = (
	mmr: boolean,
	patternWidth: number,
	patternHeight: number,
	maxPatternIndex: number,
	template: number,
	decodingContext: DecodingContext,
): Bitmap[] => {
	const at: Point[] = [];
	if (!mmr) {
		at.push({ x: -patternWidth, y: 0 });
		if (template === 0) at.push({ x: -3, y: -1 }, { x: 2, y: -2 }, { x: -2, y: -2 });
	}
	const collectiveWidth = (maxPatternIndex + 1) * patternWidth;
	const collectiveBitmap = decodeBitmap(
		mmr,
		collectiveWidth,
		patternHeight,
		template,
		false,
		null,
		at,
		decodingContext,
	);
	const patterns: Bitmap[] = [];
	for (let i = 0; i <= maxPatternIndex; i++) {
		checkTime();
		const patternBitmap: Bitmap = [];
		const xMin = patternWidth * i;
		const xMax = xMin + patternWidth;
		for (let y = 0; y < patternHeight; y++) patternBitmap.push(collectiveBitmap[y]!.subarray(xMin, xMax));
		patterns.push(patternBitmap);
	}
	return patterns;
};

const decodeHalftoneRegion = (
	mmr: boolean,
	patterns: Bitmap[],
	template: number,
	regionWidth: number,
	regionHeight: number,
	defaultPixelValue: number,
	enableSkip: boolean,
	combinationOperator: number,
	gridWidth: number,
	gridHeight: number,
	gridOffsetX: number,
	gridOffsetY: number,
	gridVectorX: number,
	gridVectorY: number,
	decodingContext: DecodingContext,
): Bitmap => {
	const skip = null;
	if (enableSkip) throw unsupported("JBIG2 halftone skip is not supported");
	if (combinationOperator !== 0)
		throw unsupported(`JBIG2 operator "${combinationOperator}" is not supported in halftone region`);
	spend(regionWidth, regionHeight);
	const regionBitmap: Bitmap = [];
	let i: number, j: number, row: Uint8Array;
	for (i = 0; i < regionHeight; i++) {
		row = new Uint8Array(regionWidth);
		if (defaultPixelValue) row.fill(defaultPixelValue);
		regionBitmap.push(row);
	}
	const numberOfPatterns = patterns.length;
	const pattern0 = patterns[0]!;
	const patternWidth = pattern0[0]!.length,
		patternHeight = pattern0.length;
	const bitsPerValue = log2(numberOfPatterns);
	const at: Point[] = [];
	if (!mmr) {
		at.push({ x: template <= 1 ? 3 : 2, y: -1 });
		if (template === 0) at.push({ x: -3, y: -1 }, { x: 2, y: -2 }, { x: -2, y: -2 });
	}
	const grayScaleBitPlanes: Bitmap[] = [];
	let mmrInput: Reader | undefined, bitmap: Bitmap;
	if (mmr) mmrInput = new Reader(decodingContext.data, decodingContext.start, decodingContext.end);
	for (i = bitsPerValue - 1; i >= 0; i--) {
		if (mmr) {
			spend(gridWidth, gridHeight);
			bitmap = decodeMMRBitmap(mmrInput!, gridWidth, gridHeight, true);
		} else bitmap = decodeBitmap(false, gridWidth, gridHeight, template, false, skip, at, decodingContext);
		grayScaleBitPlanes[i] = bitmap;
	}
	let mg: number,
		ng: number,
		bit: number,
		patternIndex: number,
		patternBitmap: Bitmap,
		x: number,
		y: number,
		patternRow: Uint8Array,
		regionRow: Uint8Array;
	for (mg = 0; mg < gridHeight; mg++) {
		checkTime();
		for (ng = 0; ng < gridWidth; ng++) {
			bit = 0;
			patternIndex = 0;
			for (j = bitsPerValue - 1; j >= 0; j--) {
				bit ^= grayScaleBitPlanes[j]![mg]![ng]!;
				patternIndex |= bit << j;
			}
			patternBitmap = patterns[patternIndex]!;
			x = (gridOffsetX + mg * gridVectorY + ng * gridVectorX) >> 8;
			y = (gridOffsetY + mg * gridVectorX - ng * gridVectorY) >> 8;
			if (x >= 0 && x + patternWidth <= regionWidth && y >= 0 && y + patternHeight <= regionHeight) {
				for (i = 0; i < patternHeight; i++) {
					regionRow = regionBitmap[y + i]!;
					patternRow = patternBitmap[i]!;
					for (j = 0; j < patternWidth; j++) regionRow[x + j]! |= patternRow[j]!;
				}
			} else {
				let regionX: number, regionY: number;
				for (i = 0; i < patternHeight; i++) {
					regionY = y + i;
					if (regionY < 0 || regionY >= regionHeight) continue;
					regionRow = regionBitmap[regionY]!;
					patternRow = patternBitmap[i]!;
					for (j = 0; j < patternWidth; j++) {
						regionX = x + j;
						if (regionX >= 0 && regionX < regionWidth) regionRow[regionX]! |= patternRow[j]!;
					}
				}
			}
		}
	}
	return regionBitmap;
};

// ---- segments ----
type SegmentHeader = {
	number: number;
	type: number;
	typeName: string;
	deferredNonRetain: boolean;
	retainBits: number[];
	referredTo: number[];
	pageAssociation: number;
	length: number;
	headerEnd: number;
};
type Segment = { header: SegmentHeader; data: Uint8Array; start: number; end: number };

const RegionSegmentInformationFieldLength = 17;
const readRegionSegmentInformation = (data: Uint8Array, start: number): RegionInfo => ({
	width: readUint32(data, start),
	height: readUint32(data, start + 4),
	x: readUint32(data, start + 8),
	y: readUint32(data, start + 12),
	combinationOperator: data[start + 16]! & 7,
});

const readSegmentHeader = (data: Uint8Array, start: number): SegmentHeader => {
	const number = readUint32(data, start);
	const flags = data[start + 4]!;
	const segmentType = flags & 0x3f;
	const typeName = SEGMENT_TYPES[segmentType];
	if (!typeName) throw corrupt("invalid JBIG2 segment type: " + segmentType);
	const deferredNonRetain = !!(flags & 0x80);
	const pageAssociationFieldSize = !!(flags & 0x40);
	const referredFlags = data[start + 5]!;
	let referredToCount = (referredFlags >> 5) & 7;
	const retainBits = [referredFlags & 31];
	let position = start + 6;
	if (referredToCount === 7) {
		referredToCount = readUint32(data, position - 1) & 0x1fffffff;
		position += 3;
		let bytes = (referredToCount + 8) >> 3;
		retainBits[0] = data[position++]!;
		while (--bytes > 0) retainBits.push(data[position++]!);
	} else if (referredToCount === 5 || referredToCount === 6) {
		throw corrupt("invalid JBIG2 referred-to flags");
	}
	let referredToSegmentNumberSize = 4;
	if (number <= 256) referredToSegmentNumberSize = 1;
	else if (number <= 65536) referredToSegmentNumberSize = 2;
	const referredTo: number[] = [];
	let i: number, ii: number;
	for (i = 0; i < referredToCount; i++) {
		checkTime();
		let n: number;
		if (referredToSegmentNumberSize === 1) n = data[position]!;
		else if (referredToSegmentNumberSize === 2) n = readUint16(data, position);
		else n = readUint32(data, position);
		referredTo.push(n);
		position += referredToSegmentNumberSize;
	}
	let pageAssociation: number;
	if (!pageAssociationFieldSize) pageAssociation = data[position++]!;
	else {
		pageAssociation = readUint32(data, position);
		position += 4;
	}
	let length = readUint32(data, position);
	position += 4;
	if (length === 0xffffffff) {
		if (segmentType === 38) {
			const genericRegionInfo = readRegionSegmentInformation(data, position);
			const genericRegionSegmentFlags = data[position + RegionSegmentInformationFieldLength]!;
			const genericRegionMmr = !!(genericRegionSegmentFlags & 1);
			const searchPatternLength = 6;
			const searchPattern = new Uint8Array(searchPatternLength);
			if (!genericRegionMmr) {
				searchPattern[0] = 0xff;
				searchPattern[1] = 0xac;
			}
			searchPattern[2] = (genericRegionInfo.height >>> 24) & 0xff;
			searchPattern[3] = (genericRegionInfo.height >> 16) & 0xff;
			searchPattern[4] = (genericRegionInfo.height >> 8) & 0xff;
			searchPattern[5] = genericRegionInfo.height & 0xff;
			for (i = position, ii = data.length; i < ii; i++) {
				let j = 0;
				while (j < searchPatternLength && searchPattern[j] === data[i + j]) j++;
				if (j === searchPatternLength) {
					length = i + searchPatternLength;
					break;
				}
			}
			if (length === 0xffffffff) throw corrupt("JBIG2 segment end was not found");
		} else {
			throw corrupt("invalid unknown JBIG2 segment length");
		}
	}
	return {
		number,
		type: segmentType,
		typeName,
		deferredNonRetain,
		retainBits,
		referredTo,
		pageAssociation,
		length,
		headerEnd: position,
	};
};

const readSegments = (data: Uint8Array, start: number, end: number): Segment[] => {
	const segments: Segment[] = [];
	let position = start;
	while (position < end) {
		checkTime();
		const header = readSegmentHeader(data, position);
		position = header.headerEnd;
		const segment: Segment = { header, data, start: position, end: position + header.length };
		position += header.length;
		segments.push(segment);
		if (header.type === 51) break;
	}
	return segments;
};

type PageInfo = {
	width: number;
	height?: number;
	resolutionX: number;
	resolutionY: number;
	lossless: boolean;
	refinement: boolean;
	defaultPixelValue: number;
	combinationOperator: number;
	requiresBuffer: boolean;
	combinationOperatorOverride: boolean;
};

const readAt = (data: Uint8Array, position: number, count: number): Point[] => {
	const at: Point[] = [];
	for (let i = 0; i < count; i++)
		at.push({ x: readInt8(data, position + 2 * i), y: readInt8(data, position + 2 * i + 1) });
	return at;
};

class SimpleSegmentVisitor {
	currentPageInfo: PageInfo | null = null;
	buffer: Uint8ClampedArray | null = null;
	symbols: Record<number, Bitmap[]> = {};
	patterns: Record<number, Bitmap[]> = {};
	customTables: Record<number, HuffmanTable> = {};

	onPageInformation(info: PageInfo): void {
		spend(info.width, info.height ?? 0);
		this.currentPageInfo = info;
		const rowSize = (info.width + 7) >> 3;
		const buffer = new Uint8ClampedArray(info.height === undefined ? 0 : rowSize * info.height);
		if (info.defaultPixelValue) buffer.fill(0xff);
		this.buffer = buffer;
	}

	drawBitmap(regionInfo: RegionInfo, bitmap: Bitmap): void {
		const pageInfo = this.currentPageInfo;
		const buffer = this.buffer;
		if (!pageInfo || !buffer) throw corrupt("JBIG2 region before the page information");
		const width = regionInfo.width,
			height = regionInfo.height;
		const rowSize = (pageInfo.width + 7) >> 3;
		const combinationOperator = pageInfo.combinationOperatorOverride
			? regionInfo.combinationOperator
			: pageInfo.combinationOperator;
		const mask0 = 128 >> (regionInfo.x & 7);
		let offset0 = regionInfo.y * rowSize + (regionInfo.x >> 3);
		let i: number, j: number, mask: number, offset: number;
		switch (combinationOperator) {
			case 0:
				for (i = 0; i < height; i++) {
					checkTime();
					mask = mask0;
					offset = offset0;
					for (j = 0; j < width; j++) {
						if (bitmap[i]![j]) buffer[offset] = buffer[offset]! | mask;
						mask >>= 1;
						if (!mask) {
							mask = 128;
							offset++;
						}
					}
					offset0 += rowSize;
				}
				break;
			case 2:
				for (i = 0; i < height; i++) {
					checkTime();
					mask = mask0;
					offset = offset0;
					for (j = 0; j < width; j++) {
						if (bitmap[i]![j]) buffer[offset] = buffer[offset]! ^ mask;
						mask >>= 1;
						if (!mask) {
							mask = 128;
							offset++;
						}
					}
					offset0 += rowSize;
				}
				break;
			default:
				throw unsupported(`JBIG2 operator ${combinationOperator} is not supported`);
		}
	}

	process(segment: Segment): void {
		const header = segment.header;
		const data = segment.data,
			end = segment.end;
		let position = segment.start;
		let at: Point[];
		switch (header.type) {
			case 0: {
				const flags = readUint16(data, position);
				const huffman = !!(flags & 1);
				const refinement = !!(flags & 2);
				const huffmanDHSelector = (flags >> 2) & 3;
				const huffmanDWSelector = (flags >> 4) & 3;
				const bitmapSizeSelector = (flags >> 6) & 1;
				const aggregationInstancesSelector = (flags >> 7) & 1;
				const template = (flags >> 10) & 3;
				const refinementTemplate = (flags >> 12) & 1;
				position += 2;
				let dictAt: Point[] | undefined, refinementAt: Point[] | undefined;
				if (!huffman) {
					const atLength = template === 0 ? 4 : 1;
					dictAt = readAt(data, position, atLength);
					position += 2 * atLength;
				}
				if (refinement && !refinementTemplate) {
					refinementAt = readAt(data, position, 2);
					position += 4;
				}
				const numberOfExportedSymbols = readUint32(data, position);
				position += 4;
				const numberOfNewSymbols = readUint32(data, position);
				position += 4;
				let huffmanTables: SymbolHuffmanTables | undefined, huffmanInput: Reader | undefined;
				if (huffman) {
					huffmanTables = getSymbolDictionaryHuffmanTables(
						huffmanDHSelector,
						huffmanDWSelector,
						bitmapSizeSelector,
						aggregationInstancesSelector,
						header.referredTo,
						this.customTables,
					);
					huffmanInput = new Reader(data, position, end);
				}
				const inputSymbols: Bitmap[] = [];
				for (const referredSegment of header.referredTo) {
					const referredSymbols = this.symbols[referredSegment];
					if (referredSymbols) inputSymbols.push(...referredSymbols);
				}
				const decodingContext = new DecodingContext(data, position, end);
				this.symbols[header.number] = decodeSymbolDictionary(
					huffman,
					refinement,
					inputSymbols,
					numberOfNewSymbols,
					numberOfExportedSymbols,
					huffmanTables,
					template,
					dictAt,
					refinementTemplate,
					refinementAt,
					decodingContext,
					huffmanInput,
				);
				return;
			}
			case 6:
			case 7: {
				const info = readRegionSegmentInformation(data, position);
				position += RegionSegmentInformationFieldLength;
				const flags = readUint16(data, position);
				position += 2;
				const huffman = !!(flags & 1);
				const refinement = !!(flags & 2);
				const logStripSize = (flags >> 2) & 3;
				const stripSize = 1 << logStripSize;
				const referenceCorner = (flags >> 4) & 3;
				const transposed = !!(flags & 64);
				const combinationOperator = (flags >> 7) & 3;
				const defaultPixelValue = (flags >> 9) & 1;
				const dsOffset = (flags << 17) >> 27;
				const refinementTemplate = (flags >> 15) & 1;
				let huffmanFS = 0,
					huffmanDS = 0,
					huffmanDT = 0;
				if (huffman) {
					const hf = readUint16(data, position);
					position += 2;
					huffmanFS = hf & 3;
					huffmanDS = (hf >> 2) & 3;
					huffmanDT = (hf >> 4) & 3;
				}
				let refinementAt: Point[] | undefined;
				if (refinement && !refinementTemplate) {
					refinementAt = readAt(data, position, 2);
					position += 4;
				}
				const numberOfSymbolInstances = readUint32(data, position);
				position += 4;
				const inputSymbols: Bitmap[] = [];
				for (const referredSegment of header.referredTo) {
					const referredSymbols = this.symbols[referredSegment];
					if (referredSymbols) inputSymbols.push(...referredSymbols);
				}
				const symbolCodeLength = log2(inputSymbols.length);
				let huffmanTables: TextHuffmanTables | undefined, huffmanInput: Reader | undefined;
				if (huffman) {
					huffmanInput = new Reader(data, position, end);
					huffmanTables = getTextRegionHuffmanTables(
						huffmanFS,
						huffmanDS,
						huffmanDT,
						refinement,
						header.referredTo,
						this.customTables,
						inputSymbols.length,
						huffmanInput,
					);
				}
				const decodingContext = new DecodingContext(data, position, end);
				const bitmap = decodeTextRegion(
					huffman,
					refinement,
					info.width,
					info.height,
					defaultPixelValue,
					numberOfSymbolInstances,
					stripSize,
					inputSymbols,
					symbolCodeLength,
					transposed,
					dsOffset,
					referenceCorner,
					combinationOperator,
					huffmanTables,
					refinementTemplate,
					refinementAt,
					decodingContext,
					logStripSize,
					huffmanInput,
				);
				this.drawBitmap(info, bitmap);
				return;
			}
			case 16: {
				const flags = data[position++]!;
				const mmr = !!(flags & 1);
				const template = (flags >> 1) & 3;
				const patternWidth = data[position++]!;
				const patternHeight = data[position++]!;
				const maxPatternIndex = readUint32(data, position);
				position += 4;
				const decodingContext = new DecodingContext(data, position, end);
				this.patterns[header.number] = decodePatternDictionary(
					mmr,
					patternWidth,
					patternHeight,
					maxPatternIndex,
					template,
					decodingContext,
				);
				return;
			}
			case 22:
			case 23: {
				const info = readRegionSegmentInformation(data, position);
				position += RegionSegmentInformationFieldLength;
				const flags = data[position++]!;
				const mmr = !!(flags & 1);
				const template = (flags >> 1) & 3;
				const enableSkip = !!(flags & 8);
				const combinationOperator = (flags >> 4) & 7;
				const defaultPixelValue = (flags >> 7) & 1;
				const gridWidth = readUint32(data, position);
				position += 4;
				const gridHeight = readUint32(data, position);
				position += 4;
				const gridOffsetX = readUint32(data, position) & 0xffffffff;
				position += 4;
				const gridOffsetY = readUint32(data, position) & 0xffffffff;
				position += 4;
				const gridVectorX = readUint16(data, position);
				position += 2;
				const gridVectorY = readUint16(data, position);
				position += 2;
				const patterns = this.patterns[header.referredTo[0]!]!;
				const decodingContext = new DecodingContext(data, position, end);
				const bitmap = decodeHalftoneRegion(
					mmr,
					patterns,
					template,
					info.width,
					info.height,
					defaultPixelValue,
					enableSkip,
					combinationOperator,
					gridWidth,
					gridHeight,
					gridOffsetX,
					gridOffsetY,
					gridVectorX,
					gridVectorY,
					decodingContext,
				);
				this.drawBitmap(info, bitmap);
				return;
			}
			case 38:
			case 39: {
				const info = readRegionSegmentInformation(data, position);
				position += RegionSegmentInformationFieldLength;
				const flags = data[position++]!;
				const mmr = !!(flags & 1);
				const template = (flags >> 1) & 3;
				const prediction = !!(flags & 8);
				at = [];
				if (!mmr) {
					const atLength = template === 0 ? 4 : 1;
					at = readAt(data, position, atLength);
					position += 2 * atLength;
				}
				const decodingContext = new DecodingContext(data, position, end);
				const bitmap = decodeBitmap(
					mmr,
					info.width,
					info.height,
					template,
					prediction,
					null,
					at,
					decodingContext,
				);
				this.drawBitmap(info, bitmap);
				return;
			}
			case 48: {
				const pageSegmentFlags = data[position + 16]!;
				const height = readUint32(data, position + 4);
				const info: PageInfo = {
					width: readUint32(data, position),
					resolutionX: readUint32(data, position + 8),
					resolutionY: readUint32(data, position + 12),
					lossless: !!(pageSegmentFlags & 1),
					refinement: !!(pageSegmentFlags & 2),
					defaultPixelValue: (pageSegmentFlags >> 2) & 1,
					combinationOperator: (pageSegmentFlags >> 3) & 3,
					requiresBuffer: !!(pageSegmentFlags & 32),
					combinationOperatorOverride: !!(pageSegmentFlags & 64),
				};
				if (height !== 0xffffffff) info.height = height;
				this.onPageInformation(info);
				return;
			}
			case 49:
			case 50:
			case 51:
			case 62:
				return;
			case 53:
				this.customTables[header.number] = decodeTablesSegment(data, position, end);
				return;
			default:
				throw unsupported(`JBIG2 segment type ${header.typeName}(${header.type}) is not implemented`);
		}
	}
}

// ---- Huffman tables ----
class HuffmanLine {
	isOOB: boolean;
	rangeLow: number;
	prefixLength: number;
	rangeLength: number;
	prefixCode: number;
	isLowerRange: boolean;
	constructor(lineData: readonly (number | string)[]) {
		if (lineData.length === 2) {
			this.isOOB = true;
			this.rangeLow = 0;
			this.prefixLength = lineData[0] as number;
			this.rangeLength = 0;
			this.prefixCode = lineData[1] as number;
			this.isLowerRange = false;
		} else {
			this.isOOB = false;
			this.rangeLow = lineData[0] as number;
			this.prefixLength = lineData[1] as number;
			this.rangeLength = lineData[2] as number;
			this.prefixCode = lineData[3] as number;
			this.isLowerRange = lineData[4] === "lower";
		}
	}
}

class HuffmanTreeNode {
	children: (HuffmanTreeNode | undefined)[] = [];
	isLeaf: boolean;
	rangeLength = 0;
	rangeLow = 0;
	isLowerRange = false;
	isOOB = false;
	constructor(line: HuffmanLine | null) {
		if (line) {
			this.isLeaf = true;
			this.rangeLength = line.rangeLength;
			this.rangeLow = line.rangeLow;
			this.isLowerRange = line.isLowerRange;
			this.isOOB = line.isOOB;
		} else {
			this.isLeaf = false;
		}
	}
	buildTree(line: HuffmanLine, shift: number): void {
		const bit = (line.prefixCode >> shift) & 1;
		if (shift <= 0) {
			this.children[bit] = new HuffmanTreeNode(line);
		} else {
			const node = this.children[bit] || (this.children[bit] = new HuffmanTreeNode(null));
			node.buildTree(line, shift - 1);
		}
	}
}

class HuffmanTable {
	rootNode: HuffmanTreeNode;
	constructor(lines: HuffmanLine[], prefixCodesDone: boolean) {
		if (!prefixCodesDone) this.assignPrefixCodes(lines);
		this.rootNode = new HuffmanTreeNode(null);
		for (let i = 0, ii = lines.length; i < ii; i++) {
			const line = lines[i]!;
			if (line.prefixLength > 0) this.rootNode.buildTree(line, line.prefixLength - 1);
		}
	}
	decode(reader: Reader): number | null {
		// walk down the tree (the same steps as the recursive walk)
		let node = this.rootNode;
		for (;;) {
			if (node.isLeaf) {
				if (node.isOOB) return null;
				const htOffset = reader.readBits(node.rangeLength);
				return node.rangeLow + (node.isLowerRange ? -htOffset : htOffset);
			}
			const next = node.children[reader.readBit()];
			if (!next) throw corrupt("invalid JBIG2 Huffman data");
			node = next;
		}
	}
	private assignPrefixCodes(lines: HuffmanLine[]): void {
		const linesLength = lines.length;
		let prefixLengthMax = 0;
		for (let i = 0; i < linesLength; i++) prefixLengthMax = Math.max(prefixLengthMax, lines[i]!.prefixLength);
		const histogram = new Uint32Array(prefixLengthMax + 1);
		for (let i = 0; i < linesLength; i++) histogram[lines[i]!.prefixLength]!++;
		let currentLength = 1,
			firstCode = 0,
			currentCode: number,
			currentTemp: number,
			line: HuffmanLine;
		histogram[0] = 0;
		while (currentLength <= prefixLengthMax) {
			firstCode = (firstCode + histogram[currentLength - 1]!) << 1;
			currentCode = firstCode;
			currentTemp = 0;
			while (currentTemp < linesLength) {
				line = lines[currentTemp]!;
				if (line.prefixLength === currentLength) {
					line.prefixCode = currentCode;
					currentCode++;
				}
				currentTemp++;
			}
			currentLength++;
		}
	}
}

const decodeTablesSegment = (data: Uint8Array, start: number, end: number): HuffmanTable => {
	const flags = data[start]!;
	const lowestValue = readUint32(data, start + 1) & 0xffffffff;
	const highestValue = readUint32(data, start + 5) & 0xffffffff;
	const reader = new Reader(data, start + 9, end);
	const prefixSizeBits = ((flags >> 1) & 7) + 1;
	const rangeSizeBits = ((flags >> 4) & 7) + 1;
	const lines: HuffmanLine[] = [];
	let prefixLength: number,
		rangeLength: number,
		currentRangeLow = lowestValue;
	do {
		checkTime();
		prefixLength = reader.readBits(prefixSizeBits);
		rangeLength = reader.readBits(rangeSizeBits);
		lines.push(new HuffmanLine([currentRangeLow, prefixLength, rangeLength, 0]));
		currentRangeLow += 1 << rangeLength;
	} while (currentRangeLow < highestValue);
	prefixLength = reader.readBits(prefixSizeBits);
	lines.push(new HuffmanLine([lowestValue - 1, prefixLength, 32, 0, "lower"]));
	prefixLength = reader.readBits(prefixSizeBits);
	lines.push(new HuffmanLine([highestValue, prefixLength, 32, 0]));
	if (flags & 1) {
		prefixLength = reader.readBits(prefixSizeBits);
		lines.push(new HuffmanLine([prefixLength, 0]));
	}
	return new HuffmanTable(lines, false);
};

const standardTablesCache: Record<number, HuffmanTable> = {};
const getStandardTable = (number: number): HuffmanTable => {
	let table = standardTablesCache[number];
	if (table) return table;
	const src = STANDARD_TABLES[number];
	if (!src) throw corrupt(`JBIG2 standard table B.${number} does not exist`);
	table = new HuffmanTable(
		src.map((l) => new HuffmanLine(l)),
		true,
	);
	standardTablesCache[number] = table;
	return table;
};

class Reader implements ByteReader {
	data: Uint8Array;
	start: number;
	end: number;
	position: number;
	private shift = -1;
	private currentByte = 0;
	constructor(data: Uint8Array, start: number, end: number) {
		this.data = data;
		this.start = start;
		this.end = end;
		this.position = start;
	}
	readBit(): number {
		if (this.shift < 0) {
			if (this.position >= this.end) throw corrupt("end of JBIG2 data while reading a bit");
			this.currentByte = this.data[this.position++]!;
			this.shift = 7;
		}
		const bit = (this.currentByte >> this.shift) & 1;
		this.shift--;
		return bit;
	}
	readBits(numBits: number): number {
		let result = 0,
			i: number;
		for (i = numBits - 1; i >= 0; i--) result |= this.readBit() << i;
		return result;
	}
	byteAlign(): void {
		this.shift = -1;
	}
	next(): number {
		if (this.position >= this.end) return -1;
		return this.data[this.position++]!;
	}
}

const getCustomHuffmanTable = (
	index: number,
	referredTo: number[],
	customTables: Record<number, HuffmanTable>,
): HuffmanTable => {
	let currentIndex = 0;
	for (let i = 0, ii = referredTo.length; i < ii; i++) {
		const table = customTables[referredTo[i]!];
		if (table) {
			if (index === currentIndex) return table;
			currentIndex++;
		}
	}
	throw corrupt("can't find a custom JBIG2 Huffman table");
};

const getTextRegionHuffmanTables = (
	huffmanFS: number,
	huffmanDS: number,
	huffmanDT: number,
	refinement: boolean,
	referredTo: number[],
	customTables: Record<number, HuffmanTable>,
	numberOfSymbols: number,
	reader: Reader,
): TextHuffmanTables => {
	const codes: HuffmanLine[] = [];
	for (let i = 0; i <= 34; i++) {
		const codeLength = reader.readBits(4);
		codes.push(new HuffmanLine([i, codeLength, 0, 0]));
	}
	const runCodesTable = new HuffmanTable(codes, false);
	codes.length = 0;
	for (let i = 0; i < numberOfSymbols;) {
		checkTime();
		const codeLength = runCodesTable.decode(reader) as number;
		if (codeLength >= 32) {
			let repeatedLength: number, numberOfRepeats: number, j: number;
			switch (codeLength) {
				case 32:
					if (i === 0) throw corrupt("no previous value in the JBIG2 symbol ID table");
					numberOfRepeats = reader.readBits(2) + 3;
					repeatedLength = codes[i - 1]!.prefixLength;
					break;
				case 33:
					numberOfRepeats = reader.readBits(3) + 3;
					repeatedLength = 0;
					break;
				case 34:
					numberOfRepeats = reader.readBits(7) + 11;
					repeatedLength = 0;
					break;
				default:
					throw corrupt("invalid code length in the JBIG2 symbol ID table");
			}
			for (j = 0; j < numberOfRepeats; j++) {
				codes.push(new HuffmanLine([i, repeatedLength, 0, 0]));
				i++;
			}
		} else {
			codes.push(new HuffmanLine([i, codeLength, 0, 0]));
			i++;
		}
	}
	reader.byteAlign();
	const symbolIDTable = new HuffmanTable(codes, false);
	let customIndex = 0,
		tableFirstS: HuffmanTable,
		tableDeltaS: HuffmanTable,
		tableDeltaT: HuffmanTable;
	switch (huffmanFS) {
		case 0:
		case 1:
			tableFirstS = getStandardTable(huffmanFS + 6);
			break;
		case 3:
			tableFirstS = getCustomHuffmanTable(customIndex, referredTo, customTables);
			customIndex++;
			break;
		default:
			throw corrupt("invalid JBIG2 Huffman FS selector");
	}
	switch (huffmanDS) {
		case 0:
		case 1:
		case 2:
			tableDeltaS = getStandardTable(huffmanDS + 8);
			break;
		case 3:
			tableDeltaS = getCustomHuffmanTable(customIndex, referredTo, customTables);
			customIndex++;
			break;
		default:
			throw corrupt("invalid JBIG2 Huffman DS selector");
	}
	switch (huffmanDT) {
		case 0:
		case 1:
		case 2:
			tableDeltaT = getStandardTable(huffmanDT + 11);
			break;
		case 3:
			tableDeltaT = getCustomHuffmanTable(customIndex, referredTo, customTables);
			break;
		default:
			throw corrupt("invalid JBIG2 Huffman DT selector");
	}
	if (refinement) throw unsupported("JBIG2 refinement with Huffman is not supported");
	return { symbolIDTable, tableFirstS, tableDeltaS, tableDeltaT };
};

const getSymbolDictionaryHuffmanTables = (
	huffmanDHSelector: number,
	huffmanDWSelector: number,
	bitmapSizeSelector: number,
	aggregationInstancesSelector: number,
	referredTo: number[],
	customTables: Record<number, HuffmanTable>,
): SymbolHuffmanTables => {
	let customIndex = 0,
		tableDeltaHeight: HuffmanTable,
		tableDeltaWidth: HuffmanTable;
	switch (huffmanDHSelector) {
		case 0:
		case 1:
			tableDeltaHeight = getStandardTable(huffmanDHSelector + 4);
			break;
		case 3:
			tableDeltaHeight = getCustomHuffmanTable(customIndex, referredTo, customTables);
			customIndex++;
			break;
		default:
			throw corrupt("invalid JBIG2 Huffman DH selector");
	}
	switch (huffmanDWSelector) {
		case 0:
		case 1:
			tableDeltaWidth = getStandardTable(huffmanDWSelector + 2);
			break;
		case 3:
			tableDeltaWidth = getCustomHuffmanTable(customIndex, referredTo, customTables);
			customIndex++;
			break;
		default:
			throw corrupt("invalid JBIG2 Huffman DW selector");
	}
	let tableBitmapSize: HuffmanTable, tableAggregateInstances: HuffmanTable;
	if (bitmapSizeSelector) {
		tableBitmapSize = getCustomHuffmanTable(customIndex, referredTo, customTables);
		customIndex++;
	} else {
		tableBitmapSize = getStandardTable(1);
	}
	if (aggregationInstancesSelector)
		tableAggregateInstances = getCustomHuffmanTable(customIndex, referredTo, customTables);
	else tableAggregateInstances = getStandardTable(1);
	return { tableDeltaHeight, tableDeltaWidth, tableBitmapSize, tableAggregateInstances };
};

const readUncompressedBitmap = (reader: Reader, width: number, height: number): Bitmap => {
	spend(width, height);
	const bitmap: Bitmap = [];
	for (let y = 0; y < height; y++) {
		checkTime();
		const row = new Uint8Array(width);
		bitmap.push(row);
		for (let x = 0; x < width; x++) row[x] = reader.readBit();
		reader.byteAlign();
	}
	return bitmap;
};

const decodeMMRBitmap = (input: ByteReader, width: number, height: number, endOfBlock: boolean): Bitmap => {
	const decoder = new CCITTFaxDecoder(input, {
		K: -1,
		Columns: width,
		Rows: height,
		BlackIs1: true,
		EndOfBlock: endOfBlock,
		EndOfLine: false,
		EncodedByteAlign: false,
	});
	const bitmap: Bitmap = [];
	let currentByte = 0,
		eof = false;
	for (let y = 0; y < height; y++) {
		checkTime();
		const row = new Uint8Array(width);
		bitmap.push(row);
		let shift = -1;
		for (let x = 0; x < width; x++) {
			if (shift < 0) {
				currentByte = decoder.readNextChar();
				if (currentByte === -1) {
					currentByte = 0;
					eof = true;
				}
				shift = 7;
			}
			row[x] = (currentByte >> shift) & 1;
			shift--;
		}
	}
	if (endOfBlock && !eof) {
		const lookForEOFLimit = 5;
		for (let i = 0; i < lookForEOFLimit; i++) if (decoder.readNextChar() === -1) break;
	}
	return bitmap;
};

/**
 * The JBIG2Decode filter: the page bitmap, 1 bit per pixel, most significant bit first, rows padded to a byte,
 * 1 = white. `globals` is the JBIG2Globals stream. Throws ImageDecodeError ("corrupt", "unsupported", "limit",
 * "timeout").
 */
export const decodeJBIG2 = (
	data: Uint8Array,
	globals: Uint8Array | null,
	limits: { maxPixels: number; deadline: number },
): { width: number; height: number; data: Uint8Array } => {
	MAX_PIXELS = limits.maxPixels;
	DEADLINE = limits.deadline;
	SPENT = 0;
	TICKS = 0;
	const visitor = new SimpleSegmentVisitor();
	try {
		for (const chunk of globals ? [globals, data] : [data])
			for (const segment of readSegments(chunk, 0, chunk.length)) visitor.process(segment);
	} catch (e) {
		if (e instanceof ImageDecodeError) throw e;
		throw corrupt("JBIG2 data could not be read: " + String(e instanceof Error ? e.message : e));
	}
	const buffer = visitor.buffer;
	const page = visitor.currentPageInfo;
	if (!buffer || !page) throw corrupt("JBIG2 data has no page");
	const out = new Uint8Array(buffer.length);
	for (let i = 0; i < out.length; i++) out[i] = buffer[i]! ^ 0xff;
	return { width: page.width, height: page.height ?? 0, data: out };
};
