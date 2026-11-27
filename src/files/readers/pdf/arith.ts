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
 * The MQ arithmetic decoder of JBIG2 (ITU-T T.88 annex E), ported from pdf.js (Mozilla Foundation, Apache License 2.0)
 * to TypeScript; the decoding steps are unchanged.
 */

const QE = Uint16Array.of(
	22017,
	13313,
	6145,
	2753,
	1313,
	545,
	22017,
	21505,
	18433,
	14337,
	12289,
	9217,
	7169,
	5633,
	22017,
	21505,
	20737,
	18433,
	14337,
	13313,
	12289,
	10241,
	9217,
	8705,
	7169,
	6145,
	5633,
	5121,
	4609,
	4353,
	2753,
	2497,
	2209,
	1313,
	1089,
	673,
	545,
	321,
	273,
	133,
	73,
	37,
	21,
	9,
	5,
	1,
	22017,
);
const NMPS = Uint8Array.of(
	1,
	2,
	3,
	4,
	5,
	38,
	7,
	8,
	9,
	10,
	11,
	12,
	13,
	29,
	15,
	16,
	17,
	18,
	19,
	20,
	21,
	22,
	23,
	24,
	25,
	26,
	27,
	28,
	29,
	30,
	31,
	32,
	33,
	34,
	35,
	36,
	37,
	38,
	39,
	40,
	41,
	42,
	43,
	44,
	45,
	45,
	46,
);
const NLPS = Uint8Array.of(
	1,
	6,
	9,
	12,
	29,
	33,
	6,
	14,
	14,
	14,
	17,
	18,
	20,
	21,
	14,
	14,
	15,
	16,
	17,
	18,
	19,
	19,
	20,
	21,
	22,
	23,
	24,
	25,
	26,
	27,
	28,
	29,
	30,
	31,
	32,
	33,
	34,
	35,
	36,
	37,
	38,
	39,
	40,
	41,
	42,
	43,
	46,
);
const SWITCH = Uint8Array.of(
	1,
	0,
	0,
	0,
	0,
	0,
	1,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	1,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
);

export class ArithmeticDecoder {
	private data: Uint8Array;
	private bp: number;
	private dataEnd: number;
	private chigh: number;
	private clow: number;
	private ct = 0;
	private a: number;
	constructor(data: Uint8Array, start: number, end: number) {
		this.data = data;
		this.bp = start;
		this.dataEnd = end;
		this.chigh = data[start]!;
		this.clow = 0;
		this.byteIn();
		this.chigh = ((this.chigh << 7) & 0xffff) | ((this.clow >> 9) & 0x7f);
		this.clow = (this.clow << 7) & 0xffff;
		this.ct -= 7;
		this.a = 0x8000;
	}
	private byteIn(): void {
		const data = this.data;
		let bp = this.bp;
		if (data[bp] === 0xff) {
			if (data[bp + 1]! > 0x8f) {
				this.clow += 0xff00;
				this.ct = 8;
			} else {
				bp++;
				this.clow += data[bp]! << 9;
				this.ct = 7;
				this.bp = bp;
			}
		} else {
			bp++;
			this.clow += bp < this.dataEnd ? data[bp]! << 8 : 0xff00;
			this.ct = 8;
			this.bp = bp;
		}
		if (this.clow > 0xffff) {
			this.chigh += this.clow >> 16;
			this.clow &= 0xffff;
		}
	}
	readBit(contexts: Int8Array, pos: number): number {
		let cxIndex = contexts[pos]! >> 1,
			cxMps = contexts[pos]! & 1;
		const qeIcx = QE[cxIndex]!;
		let d: number;
		let a = this.a - qeIcx;
		if (this.chigh < qeIcx) {
			if (a < qeIcx) {
				a = qeIcx;
				d = cxMps;
				cxIndex = NMPS[cxIndex]!;
			} else {
				a = qeIcx;
				d = 1 ^ cxMps;
				if (SWITCH[cxIndex] === 1) cxMps = d;
				cxIndex = NLPS[cxIndex]!;
			}
		} else {
			this.chigh -= qeIcx;
			if ((a & 0x8000) !== 0) {
				this.a = a;
				return cxMps;
			}
			if (a < qeIcx) {
				d = 1 ^ cxMps;
				if (SWITCH[cxIndex] === 1) cxMps = d;
				cxIndex = NLPS[cxIndex]!;
			} else {
				d = cxMps;
				cxIndex = NMPS[cxIndex]!;
			}
		}
		do {
			if (this.ct === 0) this.byteIn();
			a <<= 1;
			this.chigh = ((this.chigh << 1) & 0xffff) | ((this.clow >> 15) & 1);
			this.clow = (this.clow << 1) & 0xffff;
			this.ct--;
		} while ((a & 0x8000) === 0);
		this.a = a;
		contexts[pos] = (cxIndex << 1) | cxMps;
		return d;
	}
}
