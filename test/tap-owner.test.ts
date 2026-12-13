import { describe, expect, it } from "vitest";
import type { App } from "obsidian";
import { tapOwnerElsewhere } from "../src/internals";

/** An app with the Doubleshift plugin on, holding these shortcuts, and these commands registered (null: unreadable). */
const app = (shortcuts: unknown, commands: Record<string, unknown> | null = { "jet-search:open": {} }): App =>
	({
		plugins: {
			enabledPlugins: new Set(["obsidian-doubleshift"]),
			plugins: { "obsidian-doubleshift": shortcuts === undefined ? {} : { settings: { shortcuts } } },
		},
		commands: commands === null ? undefined : { commands },
	}) as unknown as App;

describe("who owns a double tap: the Doubleshift plugin", () => {
	it("owns it when a Shift shortcut runs a command that is there", () => {
		expect(tapOwnerElsewhere(app([{ key: "ShiftLeft", command: "jet-search:open" }]), "Shift")).toBe(
			"obsidian-doubleshift",
		);
		expect(tapOwnerElsewhere(app([{ key: "ShiftRight", command: "jet-search:open" }]), "Shift")).toBe(
			"obsidian-doubleshift",
		);
	});

	it("does not when its Shift shortcut runs a command that is not there, so the tap still opens Jet", () => {
		expect(tapOwnerElsewhere(app([{ key: "ShiftLeft", command: "gone:show-modal" }]), "Shift")).toBeNull();
	});

	it("does not when it has no Shift shortcut", () => {
		const shortcuts = [{ key: "ControlLeft", command: "jet-search:open" }];
		expect(tapOwnerElsewhere(app(shortcuts), "Shift")).toBeNull();
		expect(tapOwnerElsewhere(app([]), "Shift")).toBeNull();
	});

	it("owns it when one of several Shift shortcuts runs a command that is there", () => {
		const shortcuts = [
			{ key: "ShiftLeft", command: "gone:show-modal" },
			{ key: "ShiftRight", command: "jet-search:open" },
		];
		expect(tapOwnerElsewhere(app(shortcuts), "Shift")).toBe("obsidian-doubleshift");
	});

	it("owns a double Shift, its default, when its shortcuts cannot be read", () => {
		expect(tapOwnerElsewhere(app(undefined), "Shift")).toBe("obsidian-doubleshift");
		expect(tapOwnerElsewhere(app("not a list"), "Shift")).toBe("obsidian-doubleshift");
		expect(tapOwnerElsewhere(app(undefined), "Control")).toBeNull();
	});

	it("goes by the shortcuts' keys alone when the commands cannot be read", () => {
		expect(tapOwnerElsewhere(app([{ key: "ShiftLeft", command: "gone:x" }], null), "Shift")).toBe(
			"obsidian-doubleshift",
		);
		const control = [{ key: "ControlLeft", command: "gone:x" }];
		expect(tapOwnerElsewhere(app(control, null), "Control")).toBe("obsidian-doubleshift");
		expect(tapOwnerElsewhere(app(control, null), "Shift")).toBeNull();
	});

	it("skips shortcuts it cannot make sense of", () => {
		const odd = [null, {}, { key: "ShiftLeft" }, { key: "ShiftLeft", command: 42 }];
		expect(tapOwnerElsewhere(app(odd), "Shift")).toBeNull();
	});

	it("counts only commands that are registered, not names every object has", () => {
		for (const command of ["toString", "constructor", "__proto__"])
			expect(tapOwnerElsewhere(app([{ key: "ShiftLeft", command }]), "Shift")).toBeNull();
	});

	it("owns another key the same way, and nothing when it is off", () => {
		const shortcuts = [{ key: "ControlLeft", command: "jet-search:open" }];
		expect(tapOwnerElsewhere(app(shortcuts), "Control")).toBe("obsidian-doubleshift");
		expect(tapOwnerElsewhere(app(shortcuts), "Alt")).toBeNull();
		expect(tapOwnerElsewhere(app(undefined), "Alt")).toBeNull();
		const off = { plugins: { enabledPlugins: new Set(), plugins: {} } } as unknown as App;
		expect(tapOwnerElsewhere(off, "Shift")).toBeNull();
	});
});
