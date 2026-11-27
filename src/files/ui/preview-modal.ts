import { type App, SuggestModal, TFile } from "obsidian";
import type { JetFiles } from "../files";
import type { DocHitOut } from "../worker/protocol";

type Row = DocHitOut & { line: string };

/**
 * A plain list to try Files before its place in Jet's window is built: the file, its kind, the best
 * page and one line of text. Temporary.
 */
export class FilesPreviewModal extends SuggestModal<Row> {
	constructor(
		app: App,
		private readonly files: JetFiles,
	) {
		super(app);
		this.setPlaceholder("Search files (preview)");
		files.warm();
	}

	async getSuggestions(query: string): Promise<Row[]> {
		if (!query.trim()) return [];
		const r = await this.files.search(query, 20);
		if (!r) return [];
		const top = r.hits.slice(0, 10);
		const lines = await this.files
			.excerpts(
				query,
				top.map((h) => ({ path: h.path, n: h.units[0]?.n ?? 1 })),
			)
			.catch(() => []);
		const byPath = new Map(lines.map((l) => [l.path, `${l.label}: ${l.text}`]));
		return r.hits.map((h) => ({ ...h, line: byPath.get(h.path) ?? "" }));
	}

	renderSuggestion(row: Row, el: HTMLElement): void {
		el.createDiv({ text: row.path });
		const best = row.units[0]?.n ?? 0;
		el.createEl("small", {
			text: `${row.kind}${best > 0 && row.pages > 1 ? ` · ${best} of ${row.pages}` : ""}${row.line ? ` · ${row.line}` : ""}`,
		});
	}

	onChooseSuggestion(row: Row): void {
		const f = this.app.vault.getFileByPath(row.path);
		if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f);
	}
}
