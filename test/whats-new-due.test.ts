import { describe, expect, it } from "vitest";
import { compareVersions, higher, rowDue } from "../src/whats-new/due";

describe("What's new: when the row is due", () => {
	it("compares versions by their numbers, not their text", () => {
		expect(compareVersions("0.10.0", "0.9.2")).toBeGreaterThan(0);
		expect(compareVersions("0.9.2", "0.9.2")).toBe(0);
		expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
		expect(compareVersions("0.9.1", "0.9.2")).toBeLessThan(0);
	});

	it("takes the higher of the synced and the device's version, and ignores what is not a version", () => {
		expect(higher("0.9.2", "0.10.0")).toBe("0.10.0");
		expect(higher("0.10.0", "0.9.2")).toBe("0.10.0");
		expect(higher(null, "0.9.2")).toBe("0.9.2");
		expect(higher("0.9.2", null)).toBe("0.9.2");
		expect(higher("nonsense", "0.9.2")).toBe("0.9.2");
		expect(higher(null, null)).toBeNull();
	});

	it("is due after an update, patch releases too, until this version is seen", () => {
		expect(rowDue({ on: true, seen: "0.9.2", current: "0.10.0" })).toBe(true);
		expect(rowDue({ on: true, seen: "0.9.1", current: "0.9.2" })).toBe(true);
		expect(rowDue({ on: true, seen: "0.10.0", current: "0.10.0" })).toBe(false);
	});

	it("is due for someone updating from before What's new existed: nothing seen yet", () => {
		expect(rowDue({ on: true, seen: null, current: "0.10.0" })).toBe(true);
	});

	it("is never due when turned off, or after going back to an older version", () => {
		expect(rowDue({ on: false, seen: "0.9.2", current: "0.10.0" })).toBe(false);
		expect(rowDue({ on: true, seen: "0.11.0", current: "0.10.0" })).toBe(false);
	});
});
