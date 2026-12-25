/** The title order's collator is made the first time a list is sorted by title, never when the plugin loads. */
import { describe, expect, it, vi } from "vitest";

describe("the title order", () => {
	it("makes its one collator at the first sort by title, not when its module loads at Obsidian's start", async () => {
		vi.resetModules();
		const made = vi.spyOn(Intl, "Collator");
		try {
			const { itemCompare } = await import("../src/modal/both");
			expect(made).not.toHaveBeenCalled();
			const rows = [{ title: "Walnut 10" }, { title: "atlas" }, { title: "Walnut 9" }];
			expect(rows.sort(itemCompare("title") ?? undefined).map((r) => r.title)).toEqual([
				"atlas",
				"Walnut 9",
				"Walnut 10",
			]);
			rows.sort(itemCompare("title") ?? undefined);
			expect(made).toHaveBeenCalledTimes(1);
		} finally {
			made.mockRestore();
		}
	});
});
