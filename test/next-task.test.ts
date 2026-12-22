import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextTask } from "../src/modal/next-task";
import { fakeTasks } from "./fake-tasks";

describe("one callback in a task of its own", () => {
	let tasks: ReturnType<typeof fakeTasks>;
	beforeEach(() => (tasks = fakeTasks()));
	afterEach(() => tasks.restore());

	it("never runs in the code that asks for it, only in the task after", () => {
		let runs = 0;
		const t = new NextTask(() => runs++);
		t.request();
		expect(runs).toBe(0);
		expect(t.pending).toBe(true);
		tasks.run();
		expect(runs).toBe(1);
		expect(t.pending).toBe(false);
	});

	it("asked for many times before the task: one task, run once", () => {
		let runs = 0;
		const t = new NextTask(() => runs++);
		t.request();
		t.request();
		t.request();
		expect(tasks.posted()).toBe(1);
		tasks.run();
		expect(runs).toBe(1);
	});

	it("cancelled: does not run, and can be asked for again", () => {
		let runs = 0;
		const t = new NextTask(() => runs++);
		t.request();
		t.cancel();
		expect(t.pending).toBe(false);
		tasks.run();
		expect(runs).toBe(0);
		t.request();
		tasks.run();
		expect(runs).toBe(1);
	});

	it("cancelled and asked for again before the first task: runs once, in the newer task", () => {
		let runs = 0;
		const t = new NextTask(() => runs++);
		t.request();
		t.cancel();
		t.request();
		expect(tasks.posted()).toBe(2);
		tasks.run();
		expect(runs).toBe(1);
		expect(t.pending).toBe(false);
	});

	it("cancelled with nothing asked for: nothing happens", () => {
		const t = new NextTask(() => {});
		t.cancel();
		expect(tasks.posted()).toBe(0);
		expect(tasks.channels()).toBe(0);
	});

	it("asked for again while it runs: runs again in the task after", () => {
		let runs = 0;
		const t = new NextTask(() => {
			if (++runs === 1) t.request();
		});
		t.request();
		tasks.run();
		expect(runs).toBe(1);
		expect(t.pending).toBe(true);
		tasks.run();
		expect(runs).toBe(2);
		expect(t.pending).toBe(false);
	});

	it("makes its channel at the first request and keeps it for the next ones", () => {
		const t = new NextTask(() => {});
		expect(tasks.channels()).toBe(0);
		for (let i = 0; i < 5; i++) {
			t.request();
			tasks.run();
		}
		expect(tasks.channels()).toBe(1);
	});

	it("closed: a task asked for does not run, and nothing is asked for again", () => {
		let runs = 0;
		const t = new NextTask(() => runs++);
		t.request();
		t.close();
		expect(t.pending).toBe(false);
		tasks.run();
		expect(runs).toBe(0);
		t.request();
		expect(t.pending).toBe(false);
		expect(tasks.posted()).toBe(1);
		tasks.run();
		expect(runs).toBe(0);
		expect(tasks.channels()).toBe(1);
	});

	it("with the page's own channel: runs in a task after the code that asked", async () => {
		tasks.restore();
		const order: string[] = [];
		const t = new NextTask(() => order.push("task"));
		t.request();
		order.push("after");
		await new Promise<void>((r) => setTimeout(r, 20));
		expect(order).toEqual(["after", "task"]);
		t.close();
	});
});
