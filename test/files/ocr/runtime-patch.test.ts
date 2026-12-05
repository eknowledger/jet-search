import { describe, expect, it } from "vitest";
import { onlyAt, replaceOnce } from "../../../src/files/ocr/runtime-patch";

describe("changes to the OCR runtime's code", () => {
	it("finds a part that is there exactly once", () => {
		expect(onlyAt("a=1;b=2;", "b=2", "test code")).toBe(4);
		expect(() => onlyAt("a=1;", "b=2", "test code")).toThrow("the test code is not the expected one");
		expect(() => onlyAt("b=2;b=2;", "b=2", "test code")).toThrow("the test code is not the expected one");
	});

	it("replaces a text that is there exactly once", () => {
		expect(replaceOnce("a=1;b=2;", "b=2", "b=3", "test code")).toBe("a=1;b=3;");
		expect(() => replaceOnce("a=1;", "b=2", "b=3", "test code")).toThrow(/test code/);
		expect(() => replaceOnce("b=2;b=2;", "b=2", "b=3", "test code")).toThrow(/test code/);
	});

	it("replaces a pattern that matches exactly once, with what its groups make", () => {
		const out = replaceOnce("x=[1,2];", /\[(\d),(\d)\]/, (_all, a, b) => `[${b},${a}]`, "test code");
		expect(out).toBe("x=[2,1];");
		expect(() => replaceOnce("x=[1,2];y=[3,4];", /\[(\d),(\d)\]/, "[]", "test code")).toThrow(/test code/);
		expect(() => replaceOnce("x=1;", /\[(\d),(\d)\]/, "[]", "test code")).toThrow(/test code/);
	});
});
