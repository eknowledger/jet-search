/**
 * A sheet's text built cell by cell: a tab between the cells of a row, a newline between rows, and each cell's
 * offset, row and column (where the sheet is cut into blocks of rows). Kept compact for sheets of millions of
 * cells: the text gathers in flat pieces, not one string of millions of concatenations (each a node of its own,
 * holding on to its parts), and the positions in typed arrays that grow by doubling, not arrays of numbers.
 * Measured on a workbook of 2 million cells: its sheet held 157 MB as one concatenated string, 15 MB of text.
 */

/** Strings gathered before they are joined into one flat piece. */
const JOIN_PARTS = 4096;

export type SheetUnitText = { text: string; anchors: { off: Uint32Array; row: Uint32Array; col: Uint16Array } };

export class SheetText {
	private pieces: string[] = [];
	private parts: string[] = [];
	private len = 0;
	private lastRow = -1;
	private n = 0;
	private off = new Uint32Array(1024);
	private row = new Uint32Array(1024);
	private col = new Uint16Array(1024);

	/** Characters so far. */
	get length(): number {
		return this.len;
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
		if (this.lastRow === r) this.push("\t");
		else {
			if (this.lastRow >= 0) this.push("\n");
			this.lastRow = r;
		}
		if (this.n === this.off.length) this.grow();
		const at = this.len;
		this.off[this.n] = at;
		this.row[this.n] = r;
		this.col[this.n] = c;
		this.n++;
		this.push(text);
		return at;
	}

	/** The text and the cells' positions so far; the builder is empty again. */
	take(): SheetUnitText {
		this.pieces.push(this.parts.join(""));
		const out: SheetUnitText = {
			text: this.pieces.join(""),
			anchors: { off: this.off.slice(0, this.n), row: this.row.slice(0, this.n), col: this.col.slice(0, this.n) },
		};
		this.pieces = [];
		this.parts = [];
		this.len = 0;
		this.lastRow = -1;
		this.n = 0;
		return out;
	}

	private push(s: string): void {
		this.parts.push(s);
		this.len += s.length;
		if (this.parts.length >= JOIN_PARTS) {
			this.pieces.push(this.parts.join(""));
			this.parts = [];
		}
	}

	private grow(): void {
		const size = this.off.length * 2;
		const off = new Uint32Array(size);
		const row = new Uint32Array(size);
		const col = new Uint16Array(size);
		off.set(this.off);
		row.set(this.row);
		col.set(this.col);
		this.off = off;
		this.row = row;
		this.col = col;
	}
}
