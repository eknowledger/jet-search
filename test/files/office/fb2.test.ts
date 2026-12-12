import { describe, expect, it } from "vitest";
import { fb2Reader } from "../../../src/files/readers/office/fb2";
import { allText, read, utf8 } from "./helpers";
import { encodeLegacy } from "./legacy-bytes";
import { concat } from "./helpers";

describe("fb2", () => {
	it("reads windows-1251 text and leaves the binary out", async () => {
		const xml =
			'<?xml version="1.0" encoding="windows-1251"?><FictionBook><body><title><p>Звёздная ночь</p></title>' +
			"<section><p>Хейзел читает книгу.</p><empty-line/><p>Atlas</p></section></body>" +
			'<binary id="c.jpg" content-type="image/jpeg">QUFBQUJCQkI=</binary></FictionBook>';
		const r = await read(fb2Reader, encodeLegacy(xml, "windows-1251"), "fb2");
		const t = allText(r);
		expect(t).toContain("Звёздная ночь");
		expect(t).toContain("Хейзел читает книгу.");
		expect(t).not.toContain("QUFB");
		expect(r.units[0]!.label).toBe("book");
		expect(r.flags).toEqual([]);
	});
	it("does not fail on cut XML", async () => {
		const r = await read(fb2Reader, concat([utf8("<FictionBook><body><p>Cobalt"), utf8("<p")]), "fb2");
		expect(allText(r)).toContain("Cobalt");
	});
});
