import { describe, expect, it } from "vitest";
import { MAX_PASSES } from "../../src/files/pool/budget";
import { ReadQueue } from "../../src/files/worker/queue";

const all = () => true;

describe("the queue of files to read", () => {
	it("gives the files in order while they fit", () => {
		const q = new ReadQueue(
			[
				{ id: 1, cost: 10 },
				{ id: 2, cost: 90 },
				{ id: 3, cost: 10 },
			],
			50,
		);
		expect([q.take(all, all), q.take(all, all), q.take(all, all), q.take(all, all)]).toEqual([
			{ id: 1, cost: 10 },
			{ id: 2, cost: 90 },
			{ id: 3, cost: 10 },
			null,
		]);
	});

	it("passes a file that does not fit for the next one that does, and gives it once it fits", () => {
		const q = new ReadQueue(
			[
				{ id: 1, cost: 90 },
				{ id: 2, cost: 95 },
				{ id: 3, cost: 10 },
				{ id: 4, cost: 20 },
			],
			50,
		);
		const under = (room: number) => (cost: number) => cost <= room;
		expect(q.take(under(30), all)).toEqual({ id: 3, cost: 10 });
		expect(q.take(under(30), all)).toEqual({ id: 4, cost: 20 });
		expect(q.take(under(30), all)).toBeNull();
		expect(q.take(under(100), all)).toEqual({ id: 1, cost: 90 });
		expect(q.take(under(100), all)).toEqual({ id: 2, cost: 95 });
	});

	it("lets a file that does not fit be passed a few times only, then gives nothing until it fits", () => {
		const files = [{ id: 0, cost: 90 }, ...Array.from({ length: 20 }, (_, i) => ({ id: i + 1, cost: 10 }))];
		const q = new ReadQueue(files, 50);
		const room30 = (cost: number) => cost <= 30;
		const taken: number[] = [];
		for (let i = 0; i < 20; i++) {
			const e = q.take(room30, all);
			if (!e) break;
			taken.push(e.id);
		}
		expect(taken).toEqual(Array.from({ length: MAX_PASSES }, (_, i) => i + 1));
		expect(q.take(all, all)).toEqual({ id: 0, cost: 90 });
		expect(q.take(room30, all)).toEqual({ id: MAX_PASSES + 1, cost: 10 });
	});

	it("counts the passes on across a queue built again", () => {
		const files = [{ id: 0, cost: 90 }, ...Array.from({ length: 20 }, (_, i) => ({ id: i + 1, cost: 10 }))];
		const passes = new Map<number, number>();
		const room30 = (cost: number) => cost <= 30;
		const first = new ReadQueue(files, 50, passes);
		for (let i = 0; i < 3; i++) expect(first.take(room30, all)).not.toBeNull();
		// Built again from the files still waiting: three more passes, then nothing until the costly one fits.
		const again = new ReadQueue([files[0]!, ...files.slice(4)], 50, passes);
		for (let i = 0; i < MAX_PASSES - 3; i++) expect(again.take(room30, all)).not.toBeNull();
		expect(again.take(room30, all)).toBeNull();
		expect(again.take(all, all)).toEqual({ id: 0, cost: 90 });
		expect(passes.size).toBe(0);
	});

	it("keeps the counts of the files it holds only", () => {
		const passes = new Map([
			[1, 3],
			[99, 5],
		]);
		new ReadQueue([{ id: 1, cost: 90 }], 50, passes);
		expect([...passes]).toEqual([[1, 3]]);
	});

	it("lets nothing pass a crash suspect that does not fit", () => {
		const q = new ReadQueue(
			[
				{ id: 1, cost: 90, solo: true },
				{ id: 2, cost: 10 },
			],
			50,
		);
		expect(q.take((c) => c <= 30, all)).toBeNull();
		expect(q.take(all, all)).toEqual({ id: 1, cost: 90, solo: true });
	});

	it("drops files read or changed meanwhile, and gives a file put back first", () => {
		const q = new ReadQueue(
			[
				{ id: 1, cost: 10 },
				{ id: 2, cost: 10 },
				{ id: 3, cost: 90 },
			],
			50,
		);
		expect(q.take(all, (id) => id !== 1)).toEqual({ id: 2, cost: 10 });
		q.putBack({ id: 2, cost: 10 });
		expect(q.take(all, all)).toEqual({ id: 2, cost: 10 });
		expect(q.take(all, all)).toEqual({ id: 3, cost: 90 });
		expect(q.take(all, all)).toBeNull();
	});
});
