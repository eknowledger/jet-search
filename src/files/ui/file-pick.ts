import { type App, FuzzySuggestModal, type TFile } from "obsidian";

/** Pick a file (not a note) to leave out: its text is never read, its name stays searchable. */
export class FilePick extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly picked: (f: TFile) => void,
	) {
		super(app);
		this.setPlaceholder("A file to leave out");
	}

	getItems(): TFile[] {
		return this.app.vault.getFiles().filter((f) => f.extension.toLowerCase() !== "md");
	}

	getItemText(f: TFile): string {
		return f.path;
	}

	onChooseItem(f: TFile): void {
		this.picked(f);
	}
}
