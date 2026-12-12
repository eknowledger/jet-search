import { afterEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import { reasonOf, type SkippedFile, type SkipReason } from "../../src/files/ui/api";
import {
	inView,
	layoutOf,
	linesOf,
	REASONS,
	SkippedModal,
	type SkippedIo,
	type View,
} from "../../src/files/ui/skipped";

const sk = (path: string, reason: SkipReason, size = 1000, code: string = reason): SkippedFile => ({
	path,
	size,
	mtime: 0,
	reason,
	code,
});
const VIEW: View = { chip: "all", filter: "", group: "reason", sort: "name", open: new Set() };

const many = (n: number): SkippedFile[] =>
	Array.from({ length: n }, (_, i) =>
		sk(`Scans/scan-${String(i).padStart(5, "0")}.pdf`, (["scan", "password", "size", "damaged"] as const)[i % 4]),
	);

const io = (files: SkippedFile[], calls: string[] = []): SkippedIo => ({
	load: async () => ({ skipped: files, never: [], folders: [] }),
	retry: async (p) => void calls.push(`retry ${p.join(",")}`),
	indexAnyway: async (p) => void calls.push(`anyway ${p.join(",")}`),
	never: async (p) => void calls.push(`never ${p.join(",")}`),
	unnever: async (p) => void calls.push(`unnever ${p.join(",")}`),
	reveal: () => {},
	open: () => {},
	setUpScans: () => void calls.push("set up scans"),
	raiseLimit: () => void calls.push("raise limit"),
	openSettings: () => {},
	maxMB: () => 200,
	filesIn: () => 0,
});

describe("a skipped file's group", () => {
	it("is Too large for the size limit, and Over a reading limit for pages, unzip size and time", () => {
		const codes = ["over-size", "size", "over-limit", "limit", "pages", "timeout"];
		expect(codes.map(reasonOf)).toEqual(["size", "size", "reading", "reading", "reading", "reading"]);
	});
});

describe("the skipped files list", () => {
	it("groups by reason in a fixed order, three rows each, then Show N more", () => {
		const files = [
			sk("b.pdf", "password"),
			sk("a.pdf", "password"),
			sk("c.pdf", "password"),
			sk("d.pdf", "password"),
			sk("s.pdf", "scan"),
		];
		const l = linesOf(files, VIEW);
		expect(
			l.map((x) =>
				x.type === "row" ? x.file.path : x.type === "group" ? `[${x.reason} ${x.count}]` : `+${x.n}`,
			),
		).toEqual(["[scan 1]", "s.pdf", "[password 4]", "a.pdf", "b.pdf", "c.pdf", "+1"]);
		// Opened, or that reason's chip: all its rows.
		expect(linesOf(files, { ...VIEW, open: new Set(["password"]) }).filter((x) => x.type === "row")).toHaveLength(
			5,
		);
		expect(linesOf(files, { ...VIEW, chip: "password" }).filter((x) => x.type === "row")).toHaveLength(4);
		expect(linesOf(files, { ...VIEW, filter: "S." }).filter((x) => x.type === "row")).toHaveLength(1);
	});

	it("only the lines in view are drawn: the same for 37 rows or 10,000", () => {
		const big = linesOf(many(10_000), { ...VIEW, chip: "scan" });
		const { tops, height } = layoutOf(big);
		expect(big.length).toBe(2501);
		const [a, b] = inView(tops, height, 50_000, 420);
		expect(b - a).toBeLessThan(25);
		expect(tops[a] as number).toBeLessThanOrEqual(50_000);
	});
});

describe("the Skipped files window", () => {
	afterEach(() => document.body.replaceChildren());

	const count = (): number => document.querySelectorAll(".fx-sk-list *").length;

	it("about the same number of elements for 37 skipped files as for 10,000", async () => {
		const small = new SkippedModal(new App() as never, io(many(37)));
		small.open();
		await new Promise((r) => setTimeout(r, 0));
		const few = count();
		small.close();
		const big = new SkippedModal(new App() as never, io(many(10_000)));
		big.open();
		await new Promise((r) => setTimeout(r, 0));
		// Every group open: 10,000 rows in the list, few in the page.
		document.querySelector<HTMLElement>(".fx-sk-chip:nth-child(2)")?.click();
		const lots = count();
		expect(few).toBeGreaterThan(20);
		expect(lots).toBeLessThan(400);
		expect(document.querySelector(".fx-sk-space")?.getAttribute("style")).toContain(`height: ${56 + 2500 * 44}px`);
		big.close();
	});

	it("tabs with counts, reason chips, a group's buttons; Never index offers Undo", async () => {
		const calls: string[] = [];
		const files = [
			sk("Contracts/NDA.docx", "password"),
			sk("Taxes/2023-return.pdf", "password"),
			sk("Archive/Atlas.pdf", "size", 612e6),
		];
		const m = new SkippedModal(new App() as never, io(files, calls));
		m.open();
		await new Promise((r) => setTimeout(r, 0));
		expect(document.querySelector(".fx-sk-sub")?.textContent).toBe("3 skipped.");
		expect([...document.querySelectorAll(".fx-sk-tab")].map((t) => t.textContent)).toEqual([
			"Skipped3",
			"Never indexed0",
		]);
		expect([...document.querySelectorAll(".fx-sk-chip")].map((t) => t.textContent)).toEqual([
			"All3",
			"Password2",
			"Too large1",
		]);
		const grp = [...document.querySelectorAll(".fx-sk-grp")].map((g) =>
			[...g.querySelectorAll("button")].map((b) => b.textContent),
		);
		expect(grp).toEqual([["Retry all 2", "Never index these"], ["Raise limit…"]]);
		const atlas = [...document.querySelectorAll(".fx-sk-row")].find((r) => r.textContent?.includes("Atlas.pdf"));
		expect(atlas?.querySelector(".l2")?.textContent).toBe("Limit 200 MB");
		expect([...(atlas?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual([
			"Index anyway",
			"Never index",
		]);
		(atlas?.querySelectorAll("button")[1] as HTMLElement | undefined)?.click();
		await new Promise((r) => setTimeout(r, 0));
		await new Promise((r) => setTimeout(r, 0));
		expect(calls).toEqual(["never Archive/Atlas.pdf"]);
		expect(document.querySelector(".fx-sk-toast")?.textContent).toBe("Atlas.pdf left out.Undo");
		document.querySelector<HTMLElement>(".fx-sk-toast u")?.click();
		await new Promise((r) => setTimeout(r, 0));
		expect(calls).toEqual(["never Archive/Atlas.pdf", "unnever Archive/Atlas.pdf"]);
		m.close();
	});

	it("a file over 2 GB, the most Jet reads, is not offered Index anyway; at 2 GB, Raise limit… is not offered", async () => {
		// At exactly 2,000 MB a file is still read; one byte more is not.
		const MB = 1024 * 1024;
		const files = [sk("Archive/Atlas.pdf", "size", 2000 * MB), sk("Mail/Archive.mbox", "size", 2000 * MB + 1)];
		for (const [maxMB, raise] of [
			[200, true],
			[2000, false],
		] as const) {
			const m = new SkippedModal(new App() as never, { ...io(files), maxMB: () => maxMB });
			m.open();
			await new Promise((r) => setTimeout(r, 0));
			const group = [...document.querySelectorAll(".fx-sk-grp button")].map((b) => b.textContent);
			expect(group.includes("Raise limit…")).toBe(raise);
			// Only Atlas.pdf can be read anyway: one file, so no group button for it.
			expect(group.filter((b) => b?.startsWith("Index"))).toEqual([]);
			const mbox = [...document.querySelectorAll(".fx-sk-row")].find((r) =>
				r.textContent?.includes("Archive.mbox"),
			);
			expect(mbox?.querySelector(".l2")?.textContent).toBe("Over 2 GB, the most Jet reads");
			expect([...(mbox?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual(["Never index"]);
			const atlas = [...document.querySelectorAll(".fx-sk-row")].find((r) =>
				r.textContent?.includes("Atlas.pdf"),
			);
			expect([...(atlas?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual([
				"Index anyway",
				"Never index",
			]);
			m.close();
		}
	});

	it("too large and over a reading limit are two groups, and each file is offered only what can help it", async () => {
		const MB = 1024 * 1024;
		const calls: string[] = [];
		const files = [
			sk("Atlas/Raw/Survey recordings.zip", "size", 640e6, "over-size"),
			sk("Walnut/Walnut site photos.pptx", "size", 312e6, "over-size"),
			sk("Hazel/Hazel field notes.pdf", "reading", 48e6, "timeout"),
			sk("Nebula/Nebula catalogue.pdf", "reading", 96e6, "over-limit"),
		];
		const open = async (list: SkippedFile[]): Promise<SkippedModal> => {
			const m = new SkippedModal(new App() as never, io(list, calls));
			m.open();
			await new Promise((r) => setTimeout(r, 0));
			return m;
		};
		const rowOf = (name: string): Element | undefined =>
			[...document.querySelectorAll(".fx-sk-row")].find((r) => r.textContent?.includes(name));
		const labels = (el: Element | undefined | null): Array<string | null> =>
			[...(el?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
		const click = async (el: Element | undefined | null, label: string): Promise<void> => {
			[...(el?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === label)?.click();
			await new Promise((r) => setTimeout(r, 0));
		};
		let m = await open(files);
		expect([...document.querySelectorAll(".fx-sk-chip")].map((t) => t.textContent)).toEqual([
			"All4",
			"Too large2",
			"Over a reading limit2",
		]);
		const groups = [...document.querySelectorAll(".fx-sk-grp")];
		expect(groups.map((g) => g.querySelector(".n")?.textContent)).toEqual(["Too large2", "Over a reading limit2"]);
		expect(groups.map((g) => g.querySelector(".d")?.textContent)).toEqual([
			"Over 200 MB.",
			"Over 6,000 pages, 512 MB unzipped, 20 seconds of reading, or another reading limit.",
		]);
		expect(groups.map(labels)).toEqual([
			["Raise limit…", "Index all 2 anyway", "Never index these"],
			["Never index these"],
		]);
		// A slow file gets Retry (a longer time); one with too many pages, nothing that would fail again.
		expect(rowOf("Hazel field notes")?.querySelector(".l2")?.textContent).toBe("Reading took too long");
		expect(labels(rowOf("Hazel field notes"))).toEqual(["Retry", "Never index"]);
		expect(rowOf("Nebula catalogue")?.querySelector(".l2")?.textContent).toBe("More than Jet reads of one file");
		expect(labels(rowOf("Nebula catalogue"))).toEqual(["Never index"]);
		await click(groups[0], "Index all 2 anyway");
		await click(rowOf("Hazel field notes"), "Retry");
		expect(calls).toEqual([
			"anyway Atlas/Raw/Survey recordings.zip,Walnut/Walnut site photos.pptx",
			"retry Hazel/Hazel field notes.pdf",
		]);
		m.close();
		// A file over the most Jet reads is left out of the group's Index anyway, which then says how many it reads.
		calls.length = 0;
		m = await open([...files, sk("Mail/Archive.mbox", "size", 2000 * MB + 1, "over-size")]);
		const big = document.querySelector(".fx-sk-grp");
		expect(labels(big)).toEqual(["Raise limit…", "Index 2 anyway", "Never index these"]);
		await click(big, "Index 2 anyway");
		expect(calls).toEqual(["anyway Atlas/Raw/Survey recordings.zip,Walnut/Walnut site photos.pptx"]);
		m.close();
	});

	it("a group's buttons count and act on the files the filter shows, never on those it hides", async () => {
		const calls: string[] = [];
		const files = [
			sk("Walnut/Walnut plans.pdf", "size", 640e6, "over-size"),
			sk("Walnut/Walnut photos.pptx", "size", 312e6, "over-size"),
			sk("Atlas/Survey recordings.zip", "size", 700e6, "over-size"),
			sk("Walnut/Walnut scans.pdf", "password"),
			sk("Walnut/Walnut deeds.pdf", "password"),
			sk("Atlas/Atlas return.pdf", "password"),
		];
		const m = new SkippedModal(new App() as never, io(files, calls));
		m.open();
		await new Promise((r) => setTimeout(r, 0));
		const input = document.querySelector<HTMLInputElement>(".fx-sk-bar input");
		if (input) input.value = "walnut";
		input?.dispatchEvent(new Event("input"));
		const groups = [...document.querySelectorAll(".fx-sk-grp")];
		const labels = groups.map((g) => [...g.querySelectorAll("button")].map((b) => b.textContent));
		expect(labels).toEqual([
			["Retry all 2", "Never index these"],
			["Raise limit…", "Index all 2 anyway", "Never index these"],
		]);
		for (const [g, label] of [
			[1, "Index all 2 anyway"],
			[0, "Retry all 2"],
		] as const) {
			[...(groups[g]?.querySelectorAll<HTMLElement>("button") ?? [])]
				.find((b) => b.textContent === label)
				?.click();
			await new Promise((r) => setTimeout(r, 0));
		}
		expect(calls).toEqual([
			"anyway Walnut/Walnut plans.pdf,Walnut/Walnut photos.pptx",
			"retry Walnut/Walnut scans.pdf,Walnut/Walnut deeds.pdf",
		]);
		m.close();
	});

	it("Set up… and Raise limit… close the window, so the setting they go to is in view", async () => {
		for (const [reason, label, call] of [
			["scan", "Set up…", "set up scans"],
			["size", "Raise limit…", "raise limit"],
		] as const) {
			const calls: string[] = [];
			const m = new SkippedModal(new App() as never, io([sk(`Inbox/${reason}.pdf`, reason)], calls));
			m.open();
			await new Promise((r) => setTimeout(r, 0));
			const b = [...document.querySelectorAll<HTMLElement>(".fx-sk-grp button")].find(
				(x) => x.textContent === label,
			);
			b?.click();
			expect(calls).toEqual([call]);
			expect(document.querySelector(".fx-sk-grp")).toBeNull();
		}
	});

	it("every group says why its files are skipped, a password too", async () => {
		// Four groups a window: only the lines in view are drawn.
		const said: string[] = [];
		for (let i = 0; i < REASONS.length; i += 4) {
			const files = REASONS.slice(i, i + 4).map((r) => sk(`Inbox/${r.id}.pdf`, r.id));
			const m = new SkippedModal(new App() as never, io(files));
			m.open();
			await new Promise((r) => setTimeout(r, 0));
			said.push(
				...[...document.querySelectorAll(".fx-sk-grp")].map((g) => g.querySelector(".d")?.textContent ?? ""),
			);
			m.close();
		}
		expect(said).toHaveLength(REASONS.length);
		expect(said.filter((d) => !d)).toEqual([]);
		expect(said[REASONS.findIndex((r) => r.id === "password")]).toBe(
			"Remove the password in the file's own app, then Retry.",
		);
	});

	it("nothing skipped: said so", async () => {
		const m = new SkippedModal(new App() as never, io([]));
		m.open();
		await new Promise((r) => setTimeout(r, 0));
		expect(document.querySelector(".fx-sk-sub")?.textContent).toBe("All files are searchable.");
		expect(document.querySelector(".fx-sk-empty")?.textContent).toBe("No skipped files");
		m.close();
	});
});
