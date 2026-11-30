import { describe, expect, it } from "vitest";
import { drainOrder } from "../../src/files/worker/drain";

const m = (id: number, op: string) => ({ id, req: { op } });

describe("messages that arrived together in the files worker", () => {
	it("answers the newest query first, the older ones as stale, and the rest after, in order", () => {
		const batch = [
			m(1, "docs:diff"),
			m(2, "docs:query"),
			m(3, "docs:changed"),
			m(4, "docs:query"),
			m(5, "docs:stats"),
		];
		const { stale, now, later } = drainOrder(batch);
		expect(stale.map((x) => x.id)).toEqual([2]);
		expect(now.map((x) => x.id)).toEqual([4]);
		expect(later.map((x) => x.id)).toEqual([1, 3, 5]);
	});

	it("without a query, handles everything now, in order", () => {
		const { stale, now, later } = drainOrder([m(1, "docs:diff"), m(2, "docs:stats")]);
		expect(stale).toEqual([]);
		expect(now.map((x) => x.id)).toEqual([1, 2]);
		expect(later).toEqual([]);
	});
});
