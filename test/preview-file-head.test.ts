import { afterEach, describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { shortLabel } from "../src/modal/format";
import { Preview } from "../src/preview/preview";

afterEach(() => document.body.empty());

describe("the preview's header for a file with long names", () => {
	it("keeps a unit's number on the hit line and drops its title", () => {
		expect(
			shortLabel("chapter 2: The Project Gutenberg eBook of the Lost Letters prepared for schools, part 3"),
		).toBe("chapter 2, part 3");
		expect(shortLabel("message 25: Re: Sequential scans get different results")).toBe("message 25");
		for (const l of ["page 37", "slide 4", "Sheet2", "chapter 3", "Cobalt: budget"]) expect(shortLabel(l)).toBe(l);
	});

	it("puts the whole folder, name and label in tooltips, the short ones on screen", () => {
		const p = new Preview(new App() as never, document.body, () => {});
		const long = "Files/Reading/Books/Very old books/Greek/The Project Gutenberg eBook of the Lost Letters.epub";
		const label = "chapter 2: The Project Gutenberg eBook of the Lost Letters prepared for schools";
		p.showFile(
			new TFile(long),
			{
				badge: "EPUB",
				pages: 11,
				size: 1000,
				units: [{ n: 2, label, text: "the lost letters", marks: [[4, 8]] }],
			},
			2,
		);
		const hc = p.el.querySelector<HTMLElement>(".jet-hc")!;
		expect(hc.textContent).toBe("chapter 2 · hit 1 of 1");
		expect(hc.getAttribute("title")).toBe(`${label} · hit 1 of 1`);
		const ti = p.el.querySelector<HTMLElement>(".jet-pti")!;
		expect(ti.textContent).toBe("The Project Gutenberg eBook of the Lost Letters");
		expect(ti.getAttribute("title")).toBe("The Project Gutenberg eBook of the Lost Letters.epub");
		expect(p.el.querySelector(".jet-pcr")?.getAttribute("title")).toBe("Files/Reading/Books/Very old books/Greek");
		p.clear();
		expect(hc.hasAttribute("title")).toBe(false);
		expect(ti.hasAttribute("title")).toBe(false);
	});

	it("says the name matched only of a file found by its name, not of one listed by filters alone", () => {
		const p = new Preview(new App() as never, document.body, () => {});
		const row = (units: Array<{ n: number; label: string }>) => ({ badge: "CSV", pages: 1, size: 1000, units });
		p.showFile(new TFile("Cobalt/Budget.csv"), row([{ n: 0, label: "name only" }]), 0);
		expect(p.el.querySelector(".jet-hc")?.textContent).toBe("name only");
		expect(p.el.textContent).toContain("Its name matched; no page holds the words.");
		p.showFile(new TFile("Walnut/Rows.csv"), row([]), 0);
		expect(p.el.querySelector(".jet-hc")?.textContent).toBe("");
		expect(p.el.textContent).not.toContain("Its name matched");
	});
});
