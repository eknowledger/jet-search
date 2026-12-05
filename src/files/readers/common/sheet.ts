/**
 * Spreadsheet text kept compact for sheets of millions of cells and tables of hundreds of thousands of shared
 * strings: text gathers in flat pieces, not one string of millions of concatenations (each a node of its own,
 * holding on to its parts) nor as many small strings, and positions in typed arrays that grow by doubling, not
 * arrays of numbers. Measured on a workbook of 2 million cells: its sheet held 157 MB as one concatenated
 * string, 15 MB of text; on one of 300,000 shared strings, the table held 49 MB as strings for 14 M characters.
 */

/** Strings gathered before they are joined into one flat piece. */
const JOIN_PARTS = 4096;

/** Text added in order, joined into flat pieces as it goes. */
class FlatText {
	private pieces: string[] = [];
	private parts: string[] = [];
	length = 0;

	push(s: string): void {
		this.parts.push(s);
		this.length += s.length;
		if (this.parts.length >= JOIN_PARTS) {
			this.pieces.push(this.parts.join(""));
			this.parts = [];
		}
	}

	/** All the text, as one string; empty again after. */
	take(): string {
		this.pieces.push(this.parts.join(""));
		const text = this.pieces.join("");
		this.pieces = [];
		this.parts = [];
		this.length = 0;
		return text;
	}
}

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
	private readonly text = new FlatText();
	private lastRow = -1;
	private n = 0;
	private off = new Uint32Array(1024);
	private row = new Uint32Array(1024);
	private col = new Uint16Array(1024);

	/** Characters so far. */
	get length(): number {
		return this.text.length;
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
		if (this.lastRow === r) this.text.push("\t");
		else {
			if (this.lastRow >= 0) this.text.push("\n");
			this.lastRow = r;
		}
		if (this.n === this.off.length) {
			this.off = grown(this.off);
			this.row = grown(this.row);
			this.col = grown(this.col);
		}
		const at = this.text.length;
		this.off[this.n] = at;
		this.row[this.n] = r;
		this.col[this.n] = c;
		this.n++;
		this.text.push(text);
		return at;
	}

	/** The text and the cells' positions so far; the builder is empty again. */
	take(): SheetUnitText {
		const n = this.n;
		const out: SheetUnitText = {
			text: this.text.take(),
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
