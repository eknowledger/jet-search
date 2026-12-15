/**
 * Keeps the pin and lower rank lists: changed from the window, ⌘K or the settings, kept right through
 * renames, moves and deletes, and checked once a session for what went while Obsidian was closed. Every
 * change is saved and sent to the workers that run; nothing is sent while nothing changes.
 */
import { checked, gone, lowerFolder, lowerNote, moved, pin } from "./lists";
import { type RankLists, Ranks } from "./ranks";

export type KeeperDeps = {
	/** The lists as saved now. */
	lists(): RankLists;
	/** New lists: saved with the settings. */
	save(next: RankLists): void;
	/** New lists: to the workers that run. */
	send(lists: RankLists): void;
	/** The lists to the notes worker, which opened without them. */
	reopened(lists: RankLists): void;
	/** Whether a note or file, or a folder, is in the vault. */
	exists: { file(path: string): boolean; folder(path: string): boolean };
};

export class PinKeeper {
	private memo: { lists: RankLists; ranks: Ranks | null } | null = null;
	private checkedOnce = false;

	constructor(private readonly d: KeeperDeps) {}

	/** The pins and lower ranks in force; null when nothing is pinned or lowered. */
	get ranks(): Ranks | null {
		const lists = this.d.lists();
		if (this.memo?.lists !== lists) this.memo = { lists, ranks: Ranks.of(lists) };
		return this.memo.ranks;
	}

	pin(path: string, on: boolean): void {
		this.set(pin(this.d.lists(), path, on));
	}

	lowerNote(path: string, on: boolean): void {
		this.set(lowerNote(this.d.lists(), path, on));
	}

	lowerFolder(folder: string, on: boolean): void {
		this.set(lowerFolder(this.d.lists(), folder, on));
	}

	/** A note, file or folder renamed or moved (the vault's event). */
	renamed(from: string, to: string): void {
		this.set(moved(this.d.lists(), from, to));
	}

	/** A note, file or folder deleted (the vault's event). */
	deleted(path: string): void {
		this.set(gone(this.d.lists(), path));
	}

	/**
	 * The search worker opened (it holds no lists then): once a session, the entries whose note or folder
	 * went while Obsidian was closed are dropped; then the lists are sent, when there are any.
	 */
	opened(): void {
		if (!this.checkedOnce) {
			this.checkedOnce = true;
			const was = this.d.lists();
			const now = checked(was, this.d.exists);
			if (now !== was) {
				this.set(now);
				return;
			}
		}
		if (this.ranks) this.d.reopened(this.d.lists());
	}

	private set(next: RankLists): void {
		if (next === this.d.lists()) return;
		this.d.save(next);
		this.d.send(next);
	}
}
