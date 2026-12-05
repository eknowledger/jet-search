import { describe, expect, it } from "vitest";
import { FlatText } from "../../../src/files/readers/common/flat";

describe("flat text", () => {
	it("gives the strings added, in order, over many pieces, and starts again empty", () => {
		const f = new FlatText();
		let want = "";
		for (let i = 0; i < 20_000; i++) {
			const s = i % 3 ? `atlas ${i}` : "\n";
			f.push(s);
			want += s;
		}
		expect(f.length).toBe(want.length);
		expect(f.take()).toBe(want);
		expect(f.length).toBe(0);
		f.push("kiosk");
		expect(f.take()).toBe("kiosk");
		expect(f.take()).toBe("");
	});
});
