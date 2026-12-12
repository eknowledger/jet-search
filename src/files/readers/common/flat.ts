/**
 * Text added in order and joined into flat pieces as it goes, for readers that build millions of small strings
 * into one: a string grown by `+=` is a tree of as many nodes, each holding on to its parts, and a part cut from
 * the XML being read keeps that whole stretch of XML alive with it. Joined, two parts or more are copied into a
 * new string and let go; a text of one part only is that part as it came.
 */

/** Strings gathered before they are joined into one flat piece. */
const JOIN_PARTS = 4096;

export class FlatText {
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
