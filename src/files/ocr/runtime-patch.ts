/**
 * Changes Jet makes to the OCR runtime's code (gpu-pool.ts, gpu-submit.ts, gpu-transfer.ts, reduce-key.ts,
 * wasm-binary.ts) are each written for one build of it, pinned with its pack. Each finds what it changes exactly
 * once, or throws: a runtime that is not the expected one is refused, rather than run without the change unnoticed.
 */

/** Code that is not the one a change was written for: it stays so, trying again does not help. */
export class UnexpectedCode extends Error {
	constructor(name: string) {
		super(`the ${name} is not the expected one`);
		this.name = "UnexpectedCode";
	}
}

export const unexpected = (name: string): UnexpectedCode => new UnexpectedCode(name);

/** Where `part` is in `src`; throws unless it is there exactly once. */
export const onlyAt = (src: string, part: string, name: string): number => {
	const at = src.indexOf(part);
	if (at < 0 || src.indexOf(part, at + 1) >= 0) throw unexpected(name);
	return at;
};

/**
 * `src` with its one occurrence of `find` (a text, or a pattern whose groups `by` is given) replaced by `by`.
 * Throws unless `find` is there exactly once.
 */
export const replaceOnce = (
	src: string,
	find: string | RegExp,
	by: string | ((all: string, ...groups: string[]) => string),
	name: string,
): string => {
	let at: number;
	let all: string;
	let groups: string[];
	if (typeof find === "string") {
		at = onlyAt(src, find, name);
		all = find;
		groups = [];
	} else {
		const found = [
			...src.matchAll(new RegExp(find.source, find.flags.includes("g") ? find.flags : `${find.flags}g`)),
		];
		if (found.length !== 1) throw unexpected(name);
		const m = found[0]!;
		at = m.index;
		all = m[0];
		groups = m.slice(1);
	}
	const text = typeof by === "string" ? by : by(all, ...groups);
	return src.slice(0, at) + text + src.slice(at + all.length);
};
