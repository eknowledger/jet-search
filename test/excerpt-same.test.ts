import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { sameAnswers, sameCases, sameTexts } from "./excerpt-same";

const root = join(__dirname, "..");
const golden = join(__dirname, "fixtures/excerpt-answers.txt.gz");

describe("excerpt answers", () => {
	it("are the ones recorded before patterns were shared between notes", () => {
		const texts = sameTexts(root);
		const answers = sameAnswers(texts, sameCases(texts));
		if (process.env.RECORD_EXCERPT_ANSWERS) writeFileSync(golden, gzipSync(answers.join("\n")));
		const recorded = gunzipSync(readFileSync(golden)).toString("utf8").split("\n");
		expect(answers.length).toBe(recorded.length);
		for (let i = 0; i < answers.length; i++) if (answers[i] !== recorded[i]) expect(answers[i]).toBe(recorded[i]);
		// Not a trivial set: excerpts, marks and phrases in every script.
		expect(answers.length).toBeGreaterThan(2000);
	});
});
