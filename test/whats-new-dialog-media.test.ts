import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { WhatsNewModal } from "../src/whats-new/dialog";
import { ANSWER_MS, MediaStore, mediaUrl, mirrorUrl } from "../src/whats-new/media-store";
import type { Media, Release } from "../src/whats-new/notes";

/** The SHA-256 of `n` zero bytes: what `body` sends for a file of that size. */
const zeros = (n: number): string => createHash("sha256").update(new Uint8Array(n)).digest("hex");
const PINS: Media = { file: "pins.mp4", kind: "rec", w: 560, h: 362, bytes: 89_009, sha256: zeros(89_009) };
const RANKED: Media = {
	file: "ranked.webp",
	kind: "shot",
	w: 1120,
	h: 794,
	bytes: 31_850,
	sha256: zeros(31_850),
	parts: [
		{ part: "Pinned", what: "First whenever it matches.", box: [0.1, 0.2, 0.3, 0.1] },
		{ part: "Ranked lower", what: "Last, under `ranked lower`.", box: [0.5, 0.8, 0.4, 0.15] },
	],
};
const FILES: Media = { file: "files-on.mp4", kind: "rec", w: 560, h: 370, bytes: 56_431, sha256: zeros(56_431) };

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
/** The test running: a store made in an earlier one asks nothing of it, and what it does is not counted. */
let run = 0;
/** The files the store is getting, and those it has finished with (here or failed), by name. */
let loading = new Set<string>();
let handled = new Set<string>();
const store = (): MediaStore => {
	const mine = run;
	const s = new MediaStore({
		get: (url) =>
			new Promise((resolve, reject) => {
				if (mine !== run) return;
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
		// The waits between tries end at once; the wait for an answer never does.
		wait: (ms) => (ms === ANSWER_MS ? new Promise<void>(() => {}) : Promise.resolve()),
	});
	s.onChange((v, m) => {
		if (mine !== run) return;
		// Retry gets a file again: it is not finished until it lands again.
		const now = s.state(v, m) === "loading";
		(now ? loading : handled).add(m.file);
		(now ? handled : loading).delete(m.file);
	});
	return s;
};
/** These downloads asked for, once they are, and still only these a moment later. */
const askedFor = async (urls: string[]): Promise<void> => {
	await vi.waitFor(() => expect(gets).toEqual(urls));
	await new Promise((r) => setTimeout(r, 20));
	expect(gets).toEqual(urls);
};
/** Let every download land, those asked while others land too, until the store is getting none. */
const land = async (): Promise<void> => {
	await vi.waitFor(() => {
		const h = hold;
		hold = [];
		h.forEach((f) => f());
		expect([...loading]).toEqual([]);
	});
};
/** Let the `i`th download asked for land, and only it: once it is asked, and back once the store has it. */
const landOne = async (i: number): Promise<void> => {
	await vi.waitFor(() => expect(hold[i]).toBeDefined());
	const file = gets[i]?.split("/").pop() ?? "";
	hold[i]?.();
	await vi.waitFor(() => expect(handled.has(file)).toBe(true));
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
	// Every figure in sight, as with no observer; the "in sight" cases give it one.
	vi.stubGlobal("IntersectionObserver", undefined);
	run++;
	gets = [];
	hold = [];
	loading = new Set();
	handled = new Set();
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
		await askedFor([mediaUrl("0.10.0", "pins.mp4"), mediaUrl("0.10.0", "ranked.webp")]);
	});

	it("starts an earlier release's files only when it is opened in the map, or one of its changes is shown", async () => {
		const { el, list } = open();
		el.querySelector<HTMLElement>(".jet-wn-mapbtn")?.click();
		key(list, "End");
		await new Promise((r) => setTimeout(r, 20));
		expect(gets).not.toContain(mediaUrl("0.10.0", "files-on.mp4"));
		key(list, "ArrowRight");
		await vi.waitFor(() => expect(gets).toContain(mediaUrl("0.10.0", "files-on.mp4")));
	});

	it("starts an earlier release's files when Next comes to one of its changes", async () => {
		const { pane } = open();
		key(pane, "ArrowRight");
		await new Promise((r) => setTimeout(r, 20));
		expect(gets).not.toContain(mediaUrl("0.10.0", "files-on.mp4"));
		key(pane, "ArrowRight");
		expect(pane.querySelector("h3")?.textContent).toBe("Files");
		await vi.waitFor(() => expect(gets).toContain(mediaUrl("0.10.0", "files-on.mp4")));
	});

	it("downloads the files of the page on screen ahead of the release's others still waiting", async () => {
		const shot = (file: string): Media => ({ file, kind: "shot", w: 10, h: 10, bytes: 4, sha256: zeros(4) });
		const [a, b, c, d, e] = ["a.webp", "b.webp", "c.webp", "d.webp", "e.webp"].map(shot) as Media[];
		const many: Release[] = [
			{
				version: "0.10.0",
				date: "2026-12-22",
				anchor: "0100---2026-12-22",
				changes: [
					{ kind: "New", name: "One", sentence: "One.", detail: "", media: [a as Media, b as Media] },
					{ kind: "New", name: "Two", sentence: "Two.", detail: "", media: [c as Media, d as Media] },
					{ kind: "New", name: "Three", sentence: "Three.", detail: "", media: [e as Media] },
				],
			},
		];
		for (const m of [a, b, c, d, e]) answers[mediaUrl("0.10.0", (m as Media).file)] = body(m as Media);
		const { pane } = open(many);
		// Three at a time, in the release's order: the page on screen's are among them.
		await askedFor(["a.webp", "b.webp", "c.webp"].map((f) => mediaUrl("0.10.0", f)));
		key(pane, "ArrowRight");
		key(pane, "ArrowRight");
		expect(pane.querySelector("h3")?.textContent).toBe("Three");
		await landOne(0);
		// The third page's file goes before the second page's last one.
		await askedFor(["a.webp", "b.webp", "c.webp", "e.webp"].map((f) => mediaUrl("0.10.0", f)));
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
		// Its buttons come with it: Pause and Enlarge once it lands.
		expect(pane.querySelector(".jet-wn-frame .jet-wn-ctl")).toBeNull();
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

	it("keeps the keyboard in the change after Retry", async () => {
		answers[mediaUrl("0.10.0", "pins.mp4")] = "fail";
		const { pane } = open();
		await land();
		pane.querySelector<HTMLElement>(".jet-wn-retry")?.focus();
		pane.querySelector<HTMLElement>(".jet-wn-retry")?.click();
		expect(document.activeElement).toBe(pane);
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

	it("shows every file of a change one under another, in order, a screenshot as a picture", async () => {
		const { pane } = open();
		await land();
		const figs = [...pane.querySelectorAll(".jet-wn-stack > figure.jet-wn-fig")];
		expect(figs.map((f) => f.getAttribute("data-i"))).toEqual(["0", "1"]);
		expect(figs[0]?.querySelector("video")?.getAttribute("aria-label")).toBe("Recording: Pins");
		expect(figs[1]?.querySelector(".jet-wn-frame img")?.getAttribute("alt")).toBe("Screenshot: Pins");
		expect(figs[1]?.querySelector(".jet-wn-ctl")?.textContent).toBe("EnlargeF");
		// The text says what is below, as the first may fill the page; no pager: the page scrolls to the next one.
		expect(pane.querySelector("p.jet-wn-below")?.textContent).toBe("Below: a recording and a screenshot.");
		expect(pane.querySelector('[data-k="next"], [data-k="prev"]')).toBeNull();
	});

	it("redraws only the file that landed: the recording above keeps playing while the still under it lands", async () => {
		const { pane } = open();
		await landOne(0);
		const v = pane.querySelector("video");
		expect(pane.querySelector('[data-i="1"] .jet-wn-ph')).not.toBeNull();
		await landOne(1);
		expect(pane.querySelector('[data-i="1"] img')).not.toBeNull();
		expect(pane.querySelector("video")).toBe(v);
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

	it("puts a still's parts over it as numbered dots, each named for a screen reader, and says to point at them", async () => {
		const { pane } = open();
		await land();
		const fig = pane.querySelector<HTMLElement>('[data-i="1"]');
		const frame = fig?.querySelector<HTMLElement>(".jet-wn-frame");
		expect(frame?.classList.contains("has-parts")).toBe(true);
		const dots = [...(frame?.querySelectorAll<HTMLButtonElement>("button.jet-wn-dot") ?? [])];
		expect(dots.map((d) => d.textContent)).toEqual(["1", "2"]);
		expect(dots.map((d) => d.getAttribute("aria-label"))).toEqual([
			"1. Pinned: First whenever it matches.",
			"2. Ranked lower: Last, under ranked lower.",
		]);
		// At the corner of its box, as a share of the still: placed by CSS, nothing measured.
		expect([dots[0]?.style.getPropertyValue("--x"), dots[0]?.style.getPropertyValue("--y")]).toEqual([
			"10.00%",
			"20.00%",
		]);
		expect(frame?.querySelector(".jet-wn-plab")?.getAttribute("aria-hidden")).toBe("true");
		expect(fig?.querySelector("figcaption")?.textContent).toBe("Point at a number to see what it is: 2 parts.");
	});

	it("lights a part and says what it is while a dot is pointed at or has the keys, and keeps it on a click", async () => {
		const { pane } = open();
		await land();
		const frame = pane.querySelector<HTMLElement>('[data-i="1"] .jet-wn-frame') as HTMLElement;
		const [one, two] = [...frame.querySelectorAll<HTMLButtonElement>("button.jet-wn-dot")];
		const spot = frame.querySelector<HTMLElement>(".jet-wn-spot") as HTMLElement;
		const label = frame.querySelector<HTMLElement>(".jet-wn-plab") as HTMLElement;
		expect(frame.classList.contains("is-spot")).toBe(false);
		one?.dispatchEvent(new PointerEvent("pointerenter"));
		expect(frame.classList.contains("is-spot")).toBe(true);
		expect(["--l", "--t", "--w", "--h"].map((k) => spot.style.getPropertyValue(k))).toEqual([
			"10.00%",
			"20.00%",
			"30.00%",
			"10.00%",
		]);
		expect(label.querySelector(".jet-wn-pn")?.textContent).toBe("Pinned");
		expect(label.textContent).toBe("PinnedFirst whenever it matches.");
		// High on the still, below its box; low on it, above.
		expect([label.classList.contains("is-above"), label.style.getPropertyValue("--y")]).toEqual([false, "30.00%"]);
		one?.dispatchEvent(new PointerEvent("pointerleave"));
		expect(frame.classList.contains("is-spot")).toBe(false);
		two?.dispatchEvent(new FocusEvent("focus"));
		expect([label.classList.contains("is-above"), label.style.getPropertyValue("--y")]).toEqual([true, "80.00%"]);
		expect(label.querySelector("code")?.textContent).toBe("ranked lower");
		expect(two?.classList.contains("is-on")).toBe(true);
		two?.dispatchEvent(new FocusEvent("blur"));
		expect(frame.classList.contains("is-spot")).toBe(false);
		// A click (a tap) keeps it until the next click, or a click on the still.
		one?.click();
		one?.dispatchEvent(new PointerEvent("pointerleave"));
		expect([frame.classList.contains("is-spot"), label.querySelector(".jet-wn-pn")?.textContent]).toEqual([
			true,
			"Pinned",
		]);
		frame.querySelector<HTMLElement>("img")?.click();
		expect(frame.classList.contains("is-spot")).toBe(false);
	});

	it("puts a label inside its box when the box leaves too little room above and below it", async () => {
		const BIG: Media = {
			...RANKED,
			file: "big.webp",
			parts: [{ part: "All", what: "Most of it.", box: [0.02, 0.15, 0.96, 0.75] }],
		};
		const ONE: Release[] = [
			{
				version: "0.10.0",
				date: "2026-12-22",
				anchor: "0100---2026-12-22",
				changes: [{ kind: "New", name: "Big", sentence: "A big part.", detail: "", media: [BIG] }],
			},
		];
		answers[mediaUrl("0.10.0", "big.webp")] = body(BIG);
		const { pane } = open(ONE);
		await land();
		pane.querySelector(".jet-wn-dot")?.dispatchEvent(new PointerEvent("pointerenter"));
		const label = pane.querySelector<HTMLElement>(".jet-wn-plab");
		expect([label?.classList.contains("is-above"), label?.style.getPropertyValue("--y")]).toEqual([
			false,
			"15.00%",
		]);
	});

	it("keeps the enlarged file at the first or last page, where ← or → has nowhere to go", async () => {
		const { el, pane } = open();
		await land();
		pane.querySelector<HTMLElement>('[data-i="1"] [data-k="big"]')?.click();
		key(el.querySelector(".jet-wn-big") as HTMLElement, "ArrowLeft");
		expect(el.querySelector(".jet-wn-big img")?.getAttribute("alt")).toBe("Screenshot: Pins");
	});

	it("keeps a playing recording when its poster lands after it, and gives it the poster", async () => {
		const CLIP: Media = {
			file: "answers.mp4",
			kind: "rec",
			w: 1280,
			h: 800,
			bytes: 451_000,
			sha256: zeros(451_000),
			poster: { file: "answers.poster.webp", bytes: 38_000, sha256: zeros(38_000) },
		};
		const ONE: Release[] = [
			{
				version: "0.10.0",
				date: "2026-12-22",
				anchor: "0100---2026-12-22",
				changes: [{ kind: "New", name: "Answers", sentence: "Ask.", detail: "", media: [CLIP] }],
			},
		];
		answers[mediaUrl("0.10.0", "answers.mp4")] = new Uint8Array(451_000).buffer;
		answers[mediaUrl("0.10.0", "answers.poster.webp")] = new Uint8Array(38_000).buffer;
		const { pane } = open(ONE);
		// The poster is asked for first; the recording lands first.
		await landOne(1);
		const v = pane.querySelector("video");
		expect(v?.getAttribute("poster")).toBeNull();
		await landOne(0);
		expect(pane.querySelector("video")).toBe(v);
		expect(v?.getAttribute("poster")).toMatch(/^blob:/);
	});

	describe("in sight", () => {
		let sights: Array<{ cb: IntersectionObserverCallback; els: Set<Element> }> = [];
		beforeEach(() => {
			sights = [];
			vi.stubGlobal(
				"IntersectionObserver",
				class {
					private readonly s: { cb: IntersectionObserverCallback; els: Set<Element> };
					constructor(cb: IntersectionObserverCallback) {
						this.s = { cb, els: new Set() };
						sights.push(this.s);
					}
					observe(el: Element) {
						this.s.els.add(el);
					}
					disconnect() {
						this.s.els.clear();
					}
				},
			);
		});
		const see = (el: Element, isIntersecting: boolean) =>
			sights[0]?.cb([{ target: el, isIntersecting } as unknown as IntersectionObserverEntry], {} as never);

		it("makes a recording a video only once it is in sight, and pauses it out of sight", async () => {
			const { pane } = open();
			await land();
			const fig = pane.querySelector<HTMLElement>('[data-i="0"]') as HTMLElement;
			expect(sights[0]?.els.has(fig)).toBe(true);
			// Landed, out of sight: no video yet, its place stands for it.
			expect(fig.querySelector("video")).toBeNull();
			expect(fig.querySelector(".jet-wn-ph")?.getAttribute("aria-label")).toBe("Recording: Pins");
			see(fig, true);
			const v = fig.querySelector("video") as HTMLVideoElement;
			expect(v?.autoplay).toBe(true);
			const pause = vi.spyOn(v, "pause").mockImplementation(() => {});
			const play = vi.spyOn(v, "play").mockResolvedValue();
			see(fig, false);
			expect(pause).toHaveBeenCalledOnce();
			see(fig, true);
			expect(play).toHaveBeenCalledOnce();
			expect(fig.querySelector("video")).toBe(v);
			// Paused by hand, it stays paused when it comes back into sight.
			fig.querySelector<HTMLElement>('[data-k="toggle"]')?.click();
			see(fig, false);
			see(fig, true);
			expect(play).toHaveBeenCalledOnce();
		});

		it("makes the video when its file lands while it is already in sight", async () => {
			const { pane } = open();
			const fig = pane.querySelector<HTMLElement>('[data-i="0"]') as HTMLElement;
			see(fig, true);
			expect(fig.querySelector("video")).toBeNull();
			await land();
			expect(fig.querySelector("video")).not.toBeNull();
		});

		it("watches only the page shown: a move lets the last page's figures go", async () => {
			const { pane } = open();
			key(pane, "ArrowRight");
			expect(sights[0]?.els.size).toBe(0);
		});
	});

	it("keeps a still's parts when it is enlarged", async () => {
		const { el, pane } = open();
		await land();
		pane.querySelector<HTMLElement>('[data-i="1"] [data-k="big"]')?.click();
		const big = el.querySelector(".jet-wn-big .jet-wn-bf");
		expect(big?.querySelector("img")?.getAttribute("alt")).toBe("Screenshot: Pins");
		expect(big?.querySelectorAll("button.jet-wn-dot")).toHaveLength(2);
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
		// GitHub, then the mirror at the same tag; no answer from either.
		expect(gets).toEqual([mediaUrl("0.10.0", "keys.webp"), mirrorUrl("0.10.0", "keys.webp")]);
		expect(pane.querySelector(".jet-wn-ph-t")?.textContent).toBe(
			"Couldn't load the screenshot. The text above says what changed.",
		);
		// No dots over a still that is not there.
		expect(pane.querySelector(".jet-wn-dot, figcaption")).toBeNull();
		answers[mediaUrl("0.10.0", "keys.webp")] = body(SHOT);
		pane.querySelector<HTMLElement>(".jet-wn-retry")?.click();
		await land();
		expect(pane.querySelector(".jet-wn-frame img")?.getAttribute("alt")).toBe("Screenshot: Your keys");
		expect(pane.querySelector('[data-k="toggle"]')).toBeNull();
		expect(pane.querySelector('[data-k="big"]')?.getAttribute("aria-label")).toBe("Enlarge the screenshot");
	});

	it("enlarges a screenshot too, with its own Enlarge or with F while it has the keys", async () => {
		const { el, pane } = open();
		await land();
		pane.querySelector<HTMLElement>('[data-i="1"] .jet-wn-dot')?.focus();
		key(pane.querySelector('[data-i="1"] .jet-wn-dot') as HTMLElement, "f");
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
			sha256: zeros(451_000),
			poster: { file: "answers.poster.webp", bytes: 38_000, sha256: zeros(38_000) },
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
			await askedFor([mediaUrl("0.10.0", "answers.poster.webp"), mediaUrl("0.10.0", "answers.mp4")]);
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
