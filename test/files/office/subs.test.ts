import { describe, expect, it } from "vitest";
import { clock, extractSubs, subsReader } from "../../../src/files/readers/office/subs";
import { allText, read, utf8 } from "./helpers";
import { utf16 } from "./legacy-bytes";

describe("subtitles", () => {
	it("reads srt cues, strips tags and styling codes, keeps start times", () => {
		const srt =
			"1\n00:00:01,500 --> 00:00:03,000\n<i>Hazel</i> opens the {\\an8}kiosk\n\n2\n01:02:03,004 --> 01:02:05,000\nAtlas\nreplies\n";
		const r = extractSubs(srt);
		expect(r.text).toBe("Hazel opens the kiosk\nAtlas replies");
		expect([...r.t]).toEqual([1500, 3723004]);
		expect(clock(3723004)).toBe("01:02:03");
	});
	it("removes subtitle markup only, and keeps other text in angle brackets", () => {
		const srt =
			'1\n00:00:01,000 --> 00:00:02,000\n<Kiosk theme song>\n\n2\n00:00:03,000 --> 00:00:04,000\n<font color="#fff"><b>Atlas</b></font> <c.yellow>sings</c> <00:00:03.500>on <v Hazel>cue</v>\n';
		expect(extractSubs(srt).text).toBe("<Kiosk theme song>\nAtlas sings on cue");
	});
	it("reads WebVTT in UTF-16 with a byte-order mark", async () => {
		const vtt = "WEBVTT\n\n00:01.000 --> 00:02.000\n<v Walnut>Moonbridge at dawn</v>\n";
		const r = await read(subsReader, utf16(vtt, false), "vtt");
		expect(allText(r)).toBe("Moonbridge at dawn");
		expect(r.units[0]!.label).toBe("from 00:00:01");
	});
	it("keeps WebVTT notes, the title and named cue identifiers apart, and leaves styles and regions out", async () => {
		const vtt =
			"WEBVTT - Kiosk launch\nKind: captions\n\nSTYLE\n::cue { color: lime }\n\nREGION\nid:fred width:40%\n\n" +
			"NOTE narration of the Atlas demo\nby Hazel\n\nintro\n00:01.000 --> 00:02.000\nMoonbridge at dawn\n\n" +
			"2\n00:03.000 --> 00:04.000\nWalnut at dusk\n";
		const r = await read(subsReader, utf8(vtt), "vtt");
		expect(r.units.map((u) => u.label)).toEqual(["from 00:00:01", "notes and cue names"]);
		expect(r.units[0]!.text).toBe("Moonbridge at dawn\nWalnut at dusk");
		expect(r.units[1]!.text).toBe("Kiosk launch\nnarration of the Atlas demo\nby Hazel\nintro");
		expect(allText(r)).not.toMatch(/lime|fred|captions/);
	});
	it("starts a new unit when a cue comes well after the unit's first, so a line's label is near its own time", async () => {
		const at = (n: number, t: string, line: string): string => `${n}\n${t},000 --> ${t},900\n${line}`;
		const srt = [
			at(1, "00:00:01", "Hazel opens the kiosk"),
			at(2, "00:00:04", "Atlas replies"),
			at(3, "00:01:47", "Moonbridge at dawn"),
			at(4, "00:03:48", "Good night, Cobalt"),
		].join("\n\n");
		const r = await read(subsReader, utf8(srt), "srt");
		expect(r.units.map((u) => [u.label, u.text])).toEqual([
			["from 00:00:01", "Hazel opens the kiosk\nAtlas replies"],
			["from 00:01:47", "Moonbridge at dawn"],
			["from 00:03:48", "Good night, Cobalt"],
		]);
		expect(allText(r)).not.toMatch(/\d\d:\d\d/);
	});
	it("groups many cues into units labelled by their first cue", async () => {
		const cues: string[] = [];
		for (let i = 0; i < 300; i++)
			cues.push(
				`${i + 1}\n00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")},000 --> 00:59:59,000\nCue ${i} of the Nebula documentary narration`,
			);
		const r = await read(subsReader, utf8(cues.join("\n\n")), "srt");
		expect(r.units.length).toBeGreaterThan(3);
		expect(r.units[0]!.label).toBe("from 00:00:00");
		expect(r.units[1]!.label).toMatch(/^from 00:0\d:\d\d$/);
		expect(r.units.map((u) => u.text).join("\n")).toBe(extractSubs(cues.join("\n\n")).text);
	});
});
