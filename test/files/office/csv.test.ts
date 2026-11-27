import { describe, expect, it } from "vitest";
import { csvReader, csvRows, extractCsv, sniffDelimiter } from "../../../src/files/readers/office/csv";
import { allText, read, utf8 } from "./helpers";
import { encodeLegacy } from "./legacy-bytes";

describe("csv", () => {
	it("reads quoted multi-line fields and doubled quotes", () => {
		const rows = [...csvRows('name,note\r\nHazel,"line one\nline two"\nAtlas,"say ""hi"""\n')];
		expect(rows).toEqual([
			["name", "note"],
			["Hazel", "line one\nline two"],
			["Atlas", 'say "hi"'],
		]);
	});
	it("sniffs a semicolon delimiter", () => {
		expect(sniffDelimiter("a;b;c\n1;2;3\n4;5;6\n")).toBe(";");
		expect(extractCsv("a;b\n1;;3\n").text).toBe("a\tb\n1\t3");
	});
	it("one small table is one unit labelled 'table'", async () => {
		const r = await read(csvReader, utf8("city;team\nMoonbridge;Cobalt\nWalnut;Amber Studio\n"), "csv");
		expect(r.units).toEqual([
			{ n: 1, label: "table", text: "city\tteam\nMoonbridge\tCobalt\nWalnut\tAmber Studio" },
		]);
	});
	it("cuts a long table into row blocks labelled by row numbers, keeping every value", async () => {
		const lines = ["id,item,place"];
		for (let i = 1; i <= 400; i++) lines.push(`${i},Kiosk ledger entry number ${i},Nebula harbour ${i}`);
		const r = await read(csvReader, utf8(lines.join("\n")), "csv");
		expect(r.units.length).toBeGreaterThan(5);
		expect(r.units[0]!.label).toMatch(/^rows 1-\d+$/);
		const last = r.units[r.units.length - 1]!;
		expect(last.label).toMatch(/^rows \d+-401$/);
		expect(r.units.map((u) => u.text).join("\n")).toBe(extractCsv(lines.join("\n")).text);
		for (const u of r.units.slice(0, -1)) expect(u.text.length).toBeLessThanOrEqual(3000);
	});
	it("detects an undeclared legacy encoding", async () => {
		const t = "nom,remarque\nZoé,café crème à l'aube\nRenée,élève préférée près de la forêt\n".repeat(3);
		const r = await read(csvReader, encodeLegacy(t, "windows-1252"), "csv");
		expect(allText(r)).toContain("café crème");
		expect(r.flags).toContain("encoding-detected");
	});
	it("caps cells", () => {
		expect(extractCsv("a,b,c\nd,e,f\n", { maxCells: 4 }).truncated).toBe(true);
	});
});
