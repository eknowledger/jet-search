import { describe, expect, it } from "vitest";
import { App } from "obsidian";
import { normalizeData } from "../src/data";
import { JetHost } from "../src/host";
import type { FilesApi } from "../src/files/ui/api";
import type { Search } from "../src/search";
import { notesSearched } from "./searched-notes";

/** The host with a files API that records what each of a file's buttons asks of it. */
const setup = () => {
	const calls: string[] = [];
	const app = new App() as never;
	const host = new JetHost(
		app,
		notesSearched(app),
		() => normalizeData(null),
		() => {},
		() => false,
		() => ({}) as Search,
		undefined,
		undefined,
		undefined,
		{} as never,
	);
	host.filesApi = {
		retry: async (p: readonly string[]) => void calls.push(`retry ${p.join(",")}`),
		indexAnyway: async (p: readonly string[]) => void calls.push(`anyway ${p.join(",")}`),
		never: async (p: readonly string[]) => void calls.push(`never ${p.join(",")}`),
		unnever: async (p: readonly string[]) => void calls.push(`unnever ${p.join(",")}`),
	} as unknown as FilesApi;
	return { host, calls };
};

describe("a file's buttons in the explain pane", () => {
	it("Index anyway lifts the size limit for the file, and Retry reads it again within it", async () => {
		const { host, calls } = setup();
		await host.explain?.act("anyway", "Archive/Atlas.pdf");
		await host.explain?.act("retry", "Inbox/Report.pdf");
		await host.explain?.act("never", "Mail/Old.mbox");
		await host.explain?.act("again", "Mail/Old.mbox");
		expect(calls).toEqual([
			"anyway Archive/Atlas.pdf",
			"retry Inbox/Report.pdf",
			"never Mail/Old.mbox",
			"unnever Mail/Old.mbox",
		]);
	});
});
