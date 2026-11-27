import { describe, expect, it } from "vitest";
import { bibReader, bibRecords } from "../../../src/files/readers/office/bib";
import { allText, read, utf8 } from "./helpers";

const BIB = `@comment{ignored Walnut}
@string{jn = "Journal of Kiosks"}
@article{hazel2021,
  title = {The {Moonbridge} Effect on \\"Uber Harbours},
  author = "Hazel, Ada and Atlas, Ben",
  year = 2021,
  pages = {1--10},
  journal = jn
}
@book(cobalt99, title="Amber Studio Notes", publisher={Nebula Press})`;

describe("bib", () => {
	it("keeps the citation key and the field values, drops field names, braces, accents, bookkeeping and comments", () => {
		const r = bibRecords(BIB);
		expect(r.map((x) => x.key)).toEqual(["hazel2021", "cobalt99"]);
		expect(r[0]!.text).toBe(
			"hazel2021\nThe Moonbridge Effect on Uber Harbours\nHazel, Ada and Atlas, Ben\n2021\n1--10\nJournal of Kiosks",
		);
		expect(r[1]!.text).toBe("cobalt99\nAmber Studio Notes\nNebula Press");
		const kept = bibRecords(
			"@misc{walnut7, title = {Kiosk}, file = {/home/x/a.pdf}, owner = {me}, school = {Atlas U}}",
		);
		expect(kept[0]!.text).toBe("walnut7\nKiosk\nAtlas U");
	});
	it("groups entries into units labelled by their keys", async () => {
		const r = await read(bibReader, utf8(BIB), "bib");
		expect(r.units).toHaveLength(1);
		expect(r.units[0]!.label).toBe("hazel2021 to cobalt99");
		expect(allText(r)).not.toContain("Walnut");
		const many = Array.from(
			{ length: 80 },
			(_, i) =>
				`@misc{k${i}, title = {Ledger number ${i} of the Kiosk archive and its long subtitle}, note = {${"x".repeat(40)}}}`,
		).join("\n");
		const m = await read(bibReader, utf8(many), "bib");
		expect(m.units.length).toBeGreaterThan(1);
		expect(m.units[0]!.label).toMatch(/^k0 to k\d+$/);
	});
	it("expands @string macros and month names, and joins values with #", () => {
		const r = bibRecords(
			'@string{pub = "Nebula"}\n@misc{k1, month = aug, publisher = pub # " Press" # {, Atlas}, note = {x}}',
		);
		expect(r[0]!.text).toBe("k1\nAugust\nNebula Press, Atlas\nx");
	});
	it("reads an entry with an empty key", async () => {
		const r = await read(
			bibReader,
			utf8("@Misc{,\n  Title = {Atlas of Kiosks},\n  Author = {Hazel, Ada}\n}\n"),
			"bib",
		);
		expect(r.units[0]!.label).toBe("@misc");
		expect(r.units[0]!.text).toBe("Atlas of Kiosks\nHazel, Ada");
	});
	it("does not hang on an unclosed brace", () => {
		expect(bibRecords("@article{x, title = {never closed " + "{".repeat(1000))).toHaveLength(1);
	});
});
