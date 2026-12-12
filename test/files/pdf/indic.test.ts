import { describe, expect, it } from "vitest";
import { repairIndic } from "../../../src/files/readers/pdf/indic";

/** A word in screen order: each vowel sign written ahead of its consonant comes before it. */
describe("Indic text from a PDF", () => {
	it("puts a vowel sign that starts a word after its consonant", () => {
		expect(repairIndic("एक िकताब और")).toBe("एक किताब और");
		expect(repairIndic("െപട്ടി")).toBe("പെട്ടി");
	});

	it("puts every such sign right on a page in screen order, two-part vowels and clusters too", () => {
		// "kotta" (fort) is a two-part vowel around its consonant, "sneham" a cluster joined by virama
		const page = "ൈദവം ൈകയിൽ ൈവകി ൈനർമ്മല്യം േകാട്ട ൈതലം ൈമതാനം\nൈകവശം േസ്നഹം പാെല ൈപസ";
		expect(repairIndic(page)).toBe("ദൈവം കൈയിൽ വൈകി നൈർമ്മല്യം കോട്ട തൈലം മൈതാനം\nകൈവശം സ്നേഹം പാലെ പൈസ");
	});

	it("leaves a page in reading order as it is", () => {
		const page = "किताब दिन पानी लिखना विद्यालय\nമേശ പെട്ടി കോട്ട";
		expect(repairIndic(page)).toBe(page);
		expect(repairIndic("plain Latin text")).toBe("plain Latin text");
	});
});
