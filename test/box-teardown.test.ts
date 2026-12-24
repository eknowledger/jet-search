/**
 * A test that leaves a window open leaves its search box with it: the shared teardown destroys every box after
 * each test, as Jet's unload does, so none of its timers runs once the test's page is gone.
 */
import { describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { JetModal, type ModalHost } from "../src/modal/jet-modal";
import type { SearchBox } from "../src/modal/search-box";

const host: ModalHost = {
	placeholder: "",
	list: (_t, paint) => paint([]),
	open: () => {},
	hints: () => [],
	closed: () => {},
	previewOn: () => false,
	setPreviewOn: () => {},
	actions: () => [],
	act: () => false,
};

describe("the search box a test leaves behind", () => {
	let left: SearchBox | null = null;

	it("is left open, focused, as a test can end", () => {
		const m = new JetModal(new App() as never, host, "lava");
		m.open();
		m.box.focus();
		left = m.box;
		// A focus change: the editor looks again 10 ms later, by a timer of its own.
		m.box.view.contentDOM.blur();
		expect(left.view.destroyed).toBe(false);
	});

	it("was destroyed after that test, and its late focus change books no frame", async () => {
		expect(left?.view.destroyed).toBe(true);
		const frame = vi.spyOn(window, "requestAnimationFrame");
		await new Promise((r) => setTimeout(r, 30));
		expect(frame).not.toHaveBeenCalled();
		frame.mockRestore();
	});
});
