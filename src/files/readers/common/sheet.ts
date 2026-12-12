/**
 * Spreadsheet text kept compact for sheets of millions of cells and tables of hundreds of thousands of shared
 * strings: text gathers in flat pieces, not one string of millions of concatenations (each a node of its own,
 * holding on to its parts) nor as many small strings, and positions in typed arrays that grow by doubling, not
 * arrays of numbers. Measured on a workbook of 2 million cells: its sheet held 157 MB as one concatenated
 * string, 15 MB of text; on one of 300,000 shared strings, the table held 49 MB as strings for 14 M characters.
 */

import { FlatText } from "./flat";

/** A copy of `a` twice as long. */
const grown = <T extends Uint32Array | Uint16Array>(a: T): T => {
	const b = new (a.constructor as new (n: number) => T)(a.length * 2);
	b.set(a);
	return b;
};

export type SheetUnitText = { text: string; anchors: { off: Uint32Array; row: Uint32Array; col: Uint16Array } };

/**
 * A sheet's text built cell by cell: a tab between the cells of a row, a newline between rows, and each cell's
 * offset, row and column (where the sheet is cut into blocks of rows).
 */
export class SheetText {
	private readonly out = new FlatText();
	private lastRow = -1;
	private n = 0;
	private off = new Uint32Array(1024);
	private row = new Uint32Array(1024);
	private col = new Uint16Array(1024);

	/** Characters so far. */
	get length(): number {
		return this.out.length;
	}

	/** Cells so far. */
	get cells(): number {
		return this.n;
	}

	/** Whether a cell in row `r` starts a new row after the cells so far. */
	startsRow(r: number): boolean {
		return this.lastRow >= 0 && this.lastRow !== r;
	}

	/** Adds a cell's text after the cells before it; returns the cell's offset in the text. */
	add(r: number, c: number, text: string): number {
		if (this.lastRow === r) this.out.push("\t");
		else {
			if (this.lastRow >= 0) this.out.push("\n");
			this.lastRow = r;
		}
		if (this.n === this.off.length) {
			this.off = grown(this.off);
			this.row = grown(this.row);
			this.col = grown(this.col);
		}
		const at = this.out.length;
		this.off[this.n] = at;
		this.row[this.n] = r;
		this.col[this.n] = c;
		this.n++;
		this.out.push(text);
		return at;
	}

	/** Text that is no cell's (a paragraph outside the cells), added as it is. */
	text(s: string): void {
		this.out.push(s);
	}

	/** The text and the cells' positions so far; the builder is empty again. */
	take(): SheetUnitText {
		const n = this.n;
		const out: SheetUnitText = {
			text: this.out.take(),
			anchors: { off: this.off.slice(0, n), row: this.row.slice(0, n), col: this.col.slice(0, n) },
		};
		this.lastRow = -1;
		this.n = 0;
		return out;
	}
}

/** Strings by number (a workbook's shared strings): all added, then sealed, then read. */
export class StringTable {
	private readonly text = new FlatText();
	private all = "";
	private n = 0;
	/** Where each string starts, and where the last one ends. */
	private at = new Uint32Array(1024);

	get size(): number {
		return this.n;
	}

	add(s: string): void {
		if (this.n + 1 >= this.at.length) this.at = grown(this.at);
		this.text.push(s);
		this.n++;
		this.at[this.n] = this.text.length;
	}

	/** No more strings: they can be read. */
	seal(): void {
		this.all = this.text.take();
	}

	/** The string numbered `i`; empty for a number that is not one of them. */
	get(i: number): string {
		return Number.isInteger(i) && i >= 0 && i < this.n ? this.all.slice(this.at[i], this.at[i + 1]) : "";
	}
}

/**
 * What cells also are, written plainly (the number behind "$1,234.50"), each with its cell's offset in the sheet
 * text: the strings in one flat string, the offsets in a typed array, so values cut from the sheet's XML do not
 * keep that XML. All added in order, then sealed, then read.
 */
export class PlainValues {
	private readonly strings = new StringTable();
	private at = new Uint32Array(256);

	get size(): number {
		return this.strings.size;
	}

	add(cellOffset: number, text: string): void {
		if (this.size === this.at.length) this.at = grown(this.at);
		this.at[this.size] = cellOffset;
		this.strings.add(text);
	}

	/** No more values: they can be read. */
	seal(): void {
		this.strings.seal();
	}

	/** The offset of value `i`'s cell, and the value. */
	cellAt(i: number): number {
		return this.at[i] as number;
	}

	text(i: number): string {
		return this.strings.get(i);
	}
}
