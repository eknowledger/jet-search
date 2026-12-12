import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import type { StemLanguage } from "../src/engine/stem";
import { corpus, digest, searches } from "./files/corpus";

/**
 * What notes searches find, pinned: the generated files' pages as notes (their terms as the body, a few
 * words of the first page as the name), searched in every way, each answer kept as a digest, with the
 * spelling suggested for it and its explanation. The word lookups the notes and files engines share must
 * leave every digest as it is.
 */

const c = corpus(21, 200);
const list = searches(c, 22);
const empty = fieldsFromMarkdown("x.md", "").fields;
const notes: NoteInput[] = c.files.flatMap((f) =>
	f.units.map((u, i) => {
		const path = `n/${f.fileId}-${i}.md`;
		return {
			path,
			mtime: f.fileId,
			fields: { ...empty, name: u.terms.slice(0, 3), body: [...u.terms] },
			linkTargets: [],
		};
	}),
);

const answers = (e: JetEngine): Record<string, string> => {
	const out: Record<string, string> = {};
	list.forEach((s, i) => {
		const any = i % 7 === 0;
		const r = e.query(s.q, { limit: 20, now: 0, ...(any ? { anyWord: true } : {}) });
		const top = r.hits[0]?.path ?? null;
		out[`${i} ${s.label}${any ? ", any word" : ""}`] = digest([r, e.suggest(s.q), e.explain(s.q, top, { now: 0 })]);
	});
	return out;
};

describe("notes search results", () => {
	for (const stemming of [[], ["en", "de", "ar", "fr"]] as StemLanguage[][]) {
		const config = stemming.length ? stemming.join(" ") : "no word forms";
		it(`are the same for one segment and pending notes (${config})`, () => {
			const e = new JetEngine();
			e.configure({ stemming });
			e.build(notes.slice(0, -40));
			e.upsertMany(notes.slice(-40));
			expect(answers(e)).toMatchSnapshot();
		});
	}
});
