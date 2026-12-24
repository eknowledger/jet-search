import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { WhatsNewModal } from "../src/whats-new/dialog";
import { MediaStore, mediaUrl } from "../src/whats-new/media-store";
import type { Media, Release } from "../src/whats-new/notes";

const PINS: Media = { file: "pins.mp4", kind: "rec", w: 560, h: 362, bytes: 89_009 };
const RANKED: Media = {
	file: "ranked.webp",
	kind: "shot",
	w: 1120,
	h: 794,
	bytes: 31_850,
	legend: [
		{ part: "Pinned", what: "First whenever it matches." },
		{ part: "Ranked lower", what: "Last, under `ranked lower`." },
	],
};
const FILES: Media = { file: "files-on.mp4", kind: "rec", w: 560, h: 370, bytes: 56_431 };

const RELEASES: Release[] = [
	{
		version: "0.10.0",
		date: "2026-12-22",
		anchor: "0100---2026-12-22",
		changes: [
			{ kind: "New", name: "Pins", sentence: "Pin a note first.", detail: "", media: [PINS, RANKED] },
			{ kind: "New", name: "Months by name", sentence: "A date reads March.", detail: "" },
		],
	},
	{
		version: "0.9.0",
		date: "2026-12-12",
		anchor: "090---2026-12-12",
		changes: [{ kind: "New", name: "Files", sentence: "Search inside PDFs.", detail: "", media: [FILES] }],
	},
];

const body = (m: Media): ArrayBuffer => new Uint8Array(m.bytes).buffer;
let gets: string[] = [];
let answers: Record<string, ArrayBuffer | "fail">;
let hold: Array<() => void> = [];
const store = (): MediaStore =>
	new MediaStore({
		get: (url) =>
			new Promise((resolve, reject) => {
				gets.push(url);
				hold.push(() => {
					const a = answers[url];
					if (!a || a === "fail") reject(new Error("offline"));
					else resolve(a.slice(0));
				});
			}),
		idb: new IDBFactory(),
		// The installed version: every release's files come from the repository at its tag.
		ref: "0.10.0",
		dbName: "jet-search-whats-new-dialog-test",
		kept: () => {},
	});
/** Let every download still waiting land. */
const land = async (): Promise<void> => {
	for (let k = 0; k < 5; k++) {
		await new Promise((r) => setTimeout(r, 10));
		const h = hold;
		hold = [];
		h.forEach((f) => f());
	}
	await new Promise((r) => setTimeout(r, 20));
};
/** Let the `i`th download asked for land, and only it. */
const landOne = async (i: number): Promise<void> => {
	await new Promise((r) => setTimeout(r, 10));
	hold[i]?.();
	await new Promise((r) => setTimeout(r, 20));
};
const key = (el: Element, k: string): void => {
	el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
};
let reduce = false;
const open = (releases = RELEASES) => {
	const m = new WhatsNewModal(new App() as never, { open: vi.fn() }, releases, store());
	m.open();
	const el = m.modalEl;
	const list = el.querySelector<HTMLElement>(".jet-wn-list") as HTMLElement;
	const pane = el.querySelector<HTMLElement>(".jet-wn-pane") as HTMLElement;
	return { m, el, list, pane };
};

beforeEach(() => {
	gets = [];
	hold = [];
	reduce = false;
	answers = {
		[mediaUrl("0.10.0", "pins.mp4")]: body(PINS),
		[mediaUrl("0.10.0", "ranked.webp")]: body(RANKED),
		[mediaUrl("0.10.0", "files-on.mp4")]: body(FILES),
	};
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			disconnect(): void {}
		},
	);
	vi.stubGlobal("matchMedia", (q: string) => ({
		matches: reduce && q.includes("reduce"),
		addEventListener() {},
		removeEventListener() {},
	}));
	let n = 0;
	vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:test/${++n}`);
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe("What's new: recordings and screenshots", () => {
	it("starts downloading every file of the installed release when it opens, and none of an earlier one", async () => {
		open();
		await new Promise((r) => setTimeout(r, 20));
		expect(gets).toEqual([mediaUrl("0.10.0", "pins.mp4"), mediaUrl("0.10.0", "ranked.webp")]);
	});

	it("starts an earlier release's files only when it is opened in the map, or one of its changes is shown", async () => {
		const { el, list } = open();
		el.querySelector<HTMLElement>(".jet-wn-mapbtn")?.click();
		key(list, "End");
		await new Promise((r) => setTimeout(r, 20));
		expect(gets).not.toContain(mediaUrl("0.10.0", "files-on.mp4"));
		key(list, "ArrowRight");
		await new Promise((r) => setTimeout(r, 20));
		expect(gets).toContain(mediaUrl("0.10.0", "files-on.mp4"));
	});

	it("starts an earlier release's files when Next comes to one of its changes", async () => {
		const { pane } = open();
		key(pane, "ArrowRight");
		await new Promise((r) => setTimeout(r, 20));
		expect(gets).not.toContain(mediaUrl("0.10.0", "files-on.mp4"));
		key(pane, "ArrowRight");
		expect(pane.querySelector("h3")?.textContent).toBe("Files");
		await new Promise((r) => setTimeout(r, 20));
		expect(gets).toContain(mediaUrl("0.10.0", "files-on.mp4"));
	});

	it("marks a change in the map that has a recording or screenshots", () => {
		const { el, list } = open();
		el.querySelector<HTMLElement>(".jet-wn-mapbtn")?.click();
		// An icon only: no hover title.
		const gl = list.querySelector('[data-key="p0:0"] .jet-wn-gl');
		expect(gl?.getAttribute("data-icon")).toBe("circle-play");
		expect(gl?.hasAttribute("title")).toBe(false);
		// The release's other changes, together.
		expect(list.querySelector('[data-key="p0:1"] .jet-wn-gl')?.getAttribute("data-icon")).toBe("list");
	});

	it("shows the text at once, and the recording's place at its own size until it lands", () => {
		const { pane } = open();
		expect(pane.querySelector("h3")?.textContent).toBe("Pins");
		const frame = pane.querySelector<HTMLElement>(".jet-wn-frame");
		expect(frame?.style.getPropertyValue("--jet-wn-ratio")).toBe("560 / 362");
		expect(pane.querySelector(".jet-wn-ph")?.getAttribute("aria-label")).toBe("Recording, 87 KB, loading");
		// Its buttons are over it, from the first: the pager now, Pause and Enlarge once it lands.
		expect(pane.querySelector(".jet-wn-frame .jet-wn-ctl")?.textContent).toBe("1 of 2");
		expect(pane.querySelector(".jet-wn-sz")).toBeNull();
	});

	it("puts the recording in its place when it lands: muted, looping, playing", async () => {
		const { pane } = open();
		await land();
		const v = pane.querySelector<HTMLVideoElement>(".jet-wn-frame video");
		expect(v?.getAttribute("src")).toMatch(/^blob:/);
		expect([v?.muted, v?.loop, v?.autoplay]).toEqual([true, true, true]);
		expect(v?.getAttribute("aria-label")).toBe("Recording: Pins");
		expect(pane.querySelector('[data-k="toggle"]')?.getAttribute("aria-label")).toBe("Pause the recording");
	});

	it("keeps a playing recording as it is when another file lands", async () => {
		const { pane } = open();
		await landOne(0);
		const v = pane.querySelector("video");
		expect(v).not.toBeNull();
		await landOne(1);
		expect(pane.querySelector("video")).toBe(v);
	});

	it("keeps the keyboard in the change after Retry, and on the pager's other button at an end", async () => {
		answers[mediaUrl("0.10.0", "pins.mp4")] = "fail";
		const { pane } = open();
		await land();
		pane.querySelector<HTMLElement>(".jet-wn-retry")?.focus();
		pane.querySelector<HTMLElement>(".jet-wn-retry")?.click();
		expect(document.activeElement).toBe(pane);
		pane.querySelector<HTMLElement>('[data-k="next"]')?.focus();
		pane.querySelector<HTMLElement>('[data-k="next"]')?.click();
		expect(document.activeElement?.getAttribute("data-k")).toBe("prev");
	});

	it("pauses a recording where it is, and plays it again", async () => {
		const { pane } = open();
		await land();
		const v = pane.querySelector("video") as HTMLVideoElement;
		const pause = vi.spyOn(v, "pause").mockImplementation(() => {});
		const play = vi.spyOn(v, "play").mockResolvedValue();
		pane.querySelector<HTMLElement>('[data-k="toggle"]')?.click();
		expect(pause).toHaveBeenCalledOnce();
		expect(pane.querySelector("video")).toBe(v);
		expect(pane.querySelector('[data-k="toggle"]')?.getAttribute("aria-label")).toBe("Play the recording");
		pane.querySelector<HTMLElement>('[data-k="toggle"]')?.click();
		expect(play).toHaveBeenCalledOnce();
	});

	it("with reduced motion, does not play a recording by itself: its first frame and a play button", async () => {
		reduce = true;
		const { pane } = open();
		await land();
		const v = pane.querySelector("video") as HTMLVideoElement;
		expect(v.autoplay).toBe(false);
		const big = pane.querySelector<HTMLElement>(".jet-wn-play");
		expect(big?.getAttribute("aria-label")).toBe("Play the recording");
		const play = vi.spyOn(v, "play").mockResolvedValue();
		big?.click();
		expect(play).toHaveBeenCalledOnce();
		expect(pane.querySelector(".jet-wn-play")).toBeNull();
	});

	it("shows a change's next file with the pager, a screenshot as a picture", async () => {
		const { pane } = open();
		await land();
		pane.querySelector<HTMLElement>('[data-k="next"]')?.click();
		expect(pane.querySelector(".jet-wn-frame img")?.getAttribute("alt")).toBe("Screenshot: Pins");
		expect(pane.querySelector(".jet-wn-ctl")?.textContent).toBe("2 of 2EnlargeF");
		expect(pane.querySelector<HTMLButtonElement>('[data-k="next"]')?.disabled).toBe(true);
	});

	it("says a file could not be loaded, keeps the text, and tries again on Retry", async () => {
		answers[mediaUrl("0.10.0", "pins.mp4")] = "fail";
		const { pane } = open();
		await land();
		expect(pane.querySelector(".jet-wn-ph-t")?.textContent).toBe(
			"Couldn't load the recording. The text above says what changed.",
		);
		expect(pane.querySelector(".jet-wn-s")?.textContent).toBe("Pin a note first.");
		answers[mediaUrl("0.10.0", "pins.mp4")] = body(PINS);
		pane.querySelector<HTMLElement>(".jet-wn-retry")?.click();
		expect(pane.querySelector(".jet-wn-ph")?.getAttribute("aria-label")).toBe("Recording, 87 KB, loading");
		await land();
		expect(pane.querySelector("video")).not.toBeNull();
	});

	it("puts Pause and Enlarge over a recording once it lands, each with its key", async () => {
		const { pane } = open();
		await land();
		const ctl = pane.querySelector(".jet-wn-frame .jet-wn-ctl");
		expect(ctl?.querySelector('[data-k="toggle"]')?.getAttribute("aria-keyshortcuts")).toBe("Space");
		const big = ctl?.querySelector('[data-k="big"]');
		expect(big?.getAttribute("aria-label")).toBe("Enlarge the recording");
		expect(big?.getAttribute("aria-keyshortcuts")).toBe("F");
		expect(big?.textContent).toBe("EnlargeF");
	});

	it("enlarges the recording to Obsidian's window with F or Enlarge, at the same moment, and goes back with F or Esc", async () => {
		const { m, el, pane } = open();
		await land();
		const v = pane.querySelector("video") as HTMLVideoElement;
		v.currentTime = 2.5;
		key(pane, "f");
		const big = el.querySelector<HTMLElement>(".jet-wn-big");
		expect(big?.getAttribute("role")).toBe("dialog");
		expect(big?.getAttribute("aria-label")).toBe("Recording: Pins, enlarged");
		expect(big?.querySelector(".jet-wn-bn")?.textContent).toBe("Pins");
		expect(big?.querySelector(".jet-wn-bw")?.textContent).toBe("1 of 2 in 0.10.0");
		const bv = big?.querySelector("video") as HTMLVideoElement;
		expect(bv.getAttribute("src")).toBe(v.getAttribute("src"));
		expect(bv.currentTime).toBe(2.5);
		// The enlarged view itself takes the keys, so Space is its Pause, not its Back button's click.
		expect(document.activeElement).toBe(big);
		bv.currentTime = 4;
		key(big as HTMLElement, "F");
		expect(el.querySelector(".jet-wn-big")).toBeNull();
		expect((pane.querySelector("video") as HTMLVideoElement).currentTime).toBe(4);
		expect(document.activeElement?.getAttribute("data-k")).toBe("big");
		pane.querySelector<HTMLElement>('[data-k="big"]')?.click();
		expect(el.querySelector(".jet-wn-big")).not.toBeNull();
		m.scope.press("Escape");
		expect(el.querySelector(".jet-wn-big")).toBeNull();
		expect(m.isOpen).toBe(true);
	});

	it("pauses and plays with Space in the enlarged view, which stays open", async () => {
		const { el, pane } = open();
		await land();
		key(pane, "f");
		const big = el.querySelector<HTMLElement>(".jet-wn-big") as HTMLElement;
		const bv = big.querySelector("video") as HTMLVideoElement;
		const pause = vi.spyOn(bv, "pause");
		key(document.activeElement as HTMLElement, " ");
		expect(el.querySelector(".jet-wn-big")).toBe(big);
		expect(pause).toHaveBeenCalled();
		expect(big.querySelector(".jet-wn-bp")?.textContent).toBe("Play");
	});

	it("goes to the next change's file with → in the enlarged view, and back to the window at a change without one", async () => {
		const { el, pane } = open();
		await land();
		key(pane, "f");
		const big = () => el.querySelector<HTMLElement>(".jet-wn-big");
		key(big() as HTMLElement, "ArrowRight");
		expect(pane.querySelector("h3")?.textContent).toBe("More in 0.10.0");
		expect(big()).toBeNull();
		key(pane, "ArrowLeft");
		key(pane, "f");
		key(big() as HTMLElement, "ArrowLeft");
		expect(big()?.querySelector(".jet-wn-bn")?.textContent).toBe("Pins");
	});

	it("plays and pauses the recording with Space, and leaves Space to a button that has the keys", async () => {
		const { pane } = open();
		await land();
		const v = pane.querySelector("video") as HTMLVideoElement;
		const pause = vi.spyOn(v, "pause").mockImplementation(() => {});
		key(pane, " ");
		expect(pause).toHaveBeenCalledOnce();
		expect(pane.querySelector('[data-k="toggle"]')?.getAttribute("aria-label")).toBe("Play the recording");
		const done = document.querySelector<HTMLElement>(".jet-wn-done") as HTMLElement;
		const ev = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
		done.dispatchEvent(ev);
		expect(ev.defaultPrevented).toBe(false);
	});

	it("enlarges a file still on its way, redraws it when it lands, and leaves the window under it out of reach", async () => {
		const { el, pane } = open();
		key(pane, "f");
		const big = () => el.querySelector<HTMLElement>(".jet-wn-big");
		expect(big()?.querySelector(".jet-wn-bm")?.textContent).toBe("Loading…");
		expect(el.querySelector(".jet-wn-content")?.hasAttribute("inert")).toBe(true);
		await land();
		expect(big()?.querySelector("video")).not.toBeNull();
		key(big() as HTMLElement, "F");
		expect(big()).toBeNull();
		expect(el.querySelector(".jet-wn-content")?.hasAttribute("inert")).toBe(false);
	});

	it("says in the enlarged view when its file could not be loaded, with Retry", async () => {
		answers[mediaUrl("0.10.0", "pins.mp4")] = "fail";
		const { el, pane } = open();
		await land();
		key(pane, "f");
		expect(el.querySelector(".jet-wn-big .jet-wn-retry")).not.toBeNull();
	});

	it("leaves Space to the change when it has no recording, so it scrolls", () => {
		const { pane } = open();
		key(pane, "ArrowRight");
		const ev = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
		pane.dispatchEvent(ev);
		expect(ev.defaultPrevented).toBe(false);
	});

	it("shows a still with its numbered list beside it, the parts read out in order", async () => {
		const { pane } = open();
		await land();
		expect(pane.querySelector(".jet-wn-legend")).toBeNull();
		pane.querySelector<HTMLElement>('[data-k="next"]')?.click();
		const media = pane.querySelector(".jet-wn-media");
		expect(media?.classList.contains("has-legend")).toBe(true);
		expect(media?.querySelector(".jet-wn-stage .jet-wn-frame img")).not.toBeNull();
		const list = media?.querySelector("ol.jet-wn-legend");
		expect(list?.getAttribute("aria-label")).toBe("The numbers on the screenshot");
		const items = [...(list?.querySelectorAll("li") ?? [])];
		expect(items.map((li) => li.querySelector(".jet-wn-ln")?.textContent)).toEqual(["1", "2"]);
		expect(items[0]?.querySelector(".jet-wn-ln")?.getAttribute("aria-hidden")).toBe("true");
		expect(items.map((li) => li.querySelector(".jet-wn-lp")?.textContent)).toEqual(["Pinned", "Ranked lower"]);
		expect(items[1]?.querySelector(".jet-wn-lw code")?.textContent).toBe("ranked lower");
	});

	it("downloads a still alone, with no poster, and says so calmly with Retry when it fails", async () => {
		const SHOT: Media = { ...RANKED, file: "keys.webp" };
		const ONE: Release[] = [
			{
				version: "0.10.0",
				date: "2026-12-22",
				anchor: "0100---2026-12-22",
				changes: [{ kind: "New", name: "Your keys", sentence: "Choose them.", detail: "", media: [SHOT] }],
			},
		];
		answers[mediaUrl("0.10.0", "keys.webp")] = "fail";
		const { pane } = open(ONE);
		await land();
		expect(gets).toEqual([mediaUrl("0.10.0", "keys.webp")]);
		expect(pane.querySelector(".jet-wn-ph-t")?.textContent).toBe(
			"Couldn't load the screenshot. The text above says what changed.",
		);
		// Its list is text, and stays.
		expect(pane.querySelectorAll(".jet-wn-legend li")).toHaveLength(2);
		answers[mediaUrl("0.10.0", "keys.webp")] = body(SHOT);
		pane.querySelector<HTMLElement>(".jet-wn-retry")?.click();
		await land();
		expect(pane.querySelector(".jet-wn-frame img")?.getAttribute("alt")).toBe("Screenshot: Your keys");
		expect(pane.querySelector('[data-k="toggle"]')).toBeNull();
		expect(pane.querySelector('[data-k="big"]')?.getAttribute("aria-label")).toBe("Enlarge the screenshot");
	});

	it("enlarges a screenshot too", async () => {
		const { el, pane } = open();
		await land();
		pane.querySelector<HTMLElement>('[data-k="next"]')?.click();
		key(pane, "f");
		expect(el.querySelector(".jet-wn-big img")?.getAttribute("alt")).toBe("Screenshot: Pins");
		expect(el.querySelector(".jet-wn-big")?.getAttribute("aria-label")).toBe("Screenshot: Pins, enlarged");
	});

	describe("a recording's poster", () => {
		const CLIP: Media = {
			file: "answers.mp4",
			kind: "rec",
			w: 1280,
			h: 800,
			bytes: 451_000,
			poster: { file: "answers.poster.webp", bytes: 38_000 },
		};
		const WITH: Release[] = [
			{
				version: "0.10.0",
				date: "2026-12-22",
				anchor: "0100---2026-12-22",
				changes: [{ kind: "New", name: "Answers", sentence: "Ask a question.", detail: "", media: [CLIP] }],
			},
		];
		beforeEach(() => {
			answers[mediaUrl("0.10.0", "answers.mp4")] = new Uint8Array(451_000).buffer;
			answers[mediaUrl("0.10.0", "answers.poster.webp")] = new Uint8Array(38_000).buffer;
		});

		it("is downloaded with its recording, first", async () => {
			open(WITH);
			await new Promise((r) => setTimeout(r, 20));
			expect(gets).toEqual([mediaUrl("0.10.0", "answers.poster.webp"), mediaUrl("0.10.0", "answers.mp4")]);
		});

		it("fills the recording's place while the recording downloads, with the bar still going", async () => {
			const { pane } = open(WITH);
			expect(pane.querySelector(".jet-wn-ph")).not.toBeNull();
			await landOne(0);
			const img = pane.querySelector<HTMLImageElement>(".jet-wn-frame img.jet-wn-img");
			expect(img?.getAttribute("src")).toMatch(/^blob:/);
			expect(img?.getAttribute("alt")).toBe("Recording: Answers, loading");
			expect(pane.querySelector(".jet-wn-frame .jet-wn-bar")).not.toBeNull();
			await landOne(1);
			expect(pane.querySelector(".jet-wn-frame video")).not.toBeNull();
			expect(pane.querySelector(".jet-wn-frame img")).toBeNull();
		});

		it("stands for the first frame enlarged too, with a play button", async () => {
			reduce = true;
			const { el, pane } = open(WITH);
			await land();
			key(pane, "f");
			const bv = el.querySelector(".jet-wn-big video") as HTMLVideoElement;
			expect(bv.getAttribute("poster")).toMatch(/^blob:/);
			const play = vi.spyOn(bv, "play").mockResolvedValue();
			el.querySelector<HTMLElement>(".jet-wn-big .jet-wn-play")?.click();
			expect(play).toHaveBeenCalledOnce();
		});

		it("stands for the first frame when motion is reduced", async () => {
			reduce = true;
			const { pane } = open(WITH);
			await land();
			const v = pane.querySelector("video") as HTMLVideoElement;
			expect(v.autoplay).toBe(false);
			expect(v.getAttribute("poster")).toMatch(/^blob:/);
		});
	});

	it("lets go of every picture it made when it closes", async () => {
		const { m } = open();
		await land();
		m.close();
		expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test/1");
	});
});
