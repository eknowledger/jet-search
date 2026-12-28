import { describe, expect, it } from "vitest";
import { Queue } from "../src/whats-new/queue";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("What's new's downloads, a few at a time", () => {
	it("lets as many start as it holds, and the next one in when one is done", async () => {
		const q = new Queue(2);
		const started: string[] = [];
		for (const k of ["a", "b", "c", "d"]) void q.take(k).then((go) => go && started.push(k));
		await tick();
		expect(started).toEqual(["a", "b"]);
		q.give();
		await tick();
		expect(started).toEqual(["a", "b", "c"]);
	});

	it("lets the files asked for first go ahead of those waiting, in the order asked", async () => {
		const q = new Queue(1);
		const started: string[] = [];
		for (const k of ["a", "b", "c", "d"]) void q.take(k).then((go) => go && started.push(k));
		q.first(["d", "x", "c"]);
		await tick();
		q.give();
		await tick();
		q.give();
		await tick();
		q.give();
		await tick();
		expect(started).toEqual(["a", "d", "c", "b"]);
	});

	it("lets files named before they wait go ahead too, and a later page's ahead of an earlier one's", async () => {
		const q = new Queue(1);
		const started: string[] = [];
		q.first(["c"]);
		q.first(["d"]);
		for (const k of ["a", "b", "c", "d"]) void q.take(k).then((go) => go && started.push(k));
		for (let i = 0; i < 3; i++) {
			await tick();
			q.give();
		}
		await tick();
		expect(started).toEqual(["a", "d", "c", "b"]);
	});

	it("starts nothing more once stopped, and tells those waiting", async () => {
		const q = new Queue(1);
		const told: Array<[string, boolean]> = [];
		for (const k of ["a", "b"]) void q.take(k).then((go) => told.push([k, go]));
		await tick();
		q.stop();
		await tick();
		void q.take("c").then((go) => told.push(["c", go]));
		await tick();
		expect(told).toEqual([
			["a", true],
			["b", false],
			["c", false],
		]);
	});
});
