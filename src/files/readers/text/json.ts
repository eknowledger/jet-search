import { type FileReader, ReadError, type ReadFlag } from "../types";
import { isDigest, result, textOf } from "./common";
import { windowUnits } from "./windows";

/**
 * The words of a JSON value: its keys and string values, in order, without recursion (a deeply
 * nested file must not overflow the stack). Numbers, booleans, nulls and checksums carry no words.
 */
export const jsonWords = (value: unknown, maxChars: number): { text: string; truncated: boolean } => {
	const out: string[] = [];
	let size = 0;
	const stack: unknown[] = [value];
	while (stack.length) {
		const v = stack.pop();
		if (typeof v === "string") {
			if (isDigest(v)) continue; // a lock file's checksum is no words
			out.push(v);
			size += v.length + 1;
		} else if (Array.isArray(v)) for (let i = v.length - 1; i >= 0; i--) stack.push(v[i]);
		else if (v && typeof v === "object") {
			const entries = Object.entries(v as Record<string, unknown>);
			for (let i = entries.length - 1; i >= 0; i--) {
				const [k, x] = entries[i] as [string, unknown];
				stack.push(x);
				stack.push(k);
			}
		}
		if (size > maxChars) return { text: out.join("\n").slice(0, maxChars), truncated: true };
	}
	return { text: out.join("\n"), truncated: false };
};

/** The parsed file: one JSON value, or JSON Lines (one value per line, bad lines skipped). */
export const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		const values: unknown[] = [];
		let bad = 0;
		for (const line of text.split("\n")) {
			const l = line.trim();
			if (!l) continue;
			try {
				values.push(JSON.parse(l) as unknown);
			} catch {
				bad++;
			}
		}
		if (!values.length || bad > values.length) throw new ReadError("corrupt", "not JSON");
		return values;
	}
};

/** JSON and JSON Lines: the keys and string values, as windows of text. */
export const jsonReader: FileReader = {
	id: "json",
	version: 2,
	exts: ["json", "jsonl", "ndjson", "geojson", "json5", "webmanifest"],
	read(bytes, ctx) {
		const flags: ReadFlag[] = [];
		const value = parseJson(textOf(bytes, ctx, flags));
		const w = jsonWords(value, ctx.limits.maxOutputChars);
		if (w.truncated) flags.push("truncated");
		const units = windowUnits(w.text, ctx, flags);
		return result("json", { meta: { count: units.length }, units, flags });
	},
};
