/**
 * What a files answer says about meaning, for the window and Explain (the UI draws it). A hit found
 * by meaning carries `meaning` on the hit; the answer carries `meaning` on the reply: whether it was
 * used, and why not.
 */
import type { FoundBy } from "./fuse";

/** On a hit when the search went by meaning: how it was found, its closeness and where. */
export type DocMeaningMark = {
	/** "meaning": no word of the search is in the file (the "by meaning" badge); "both"; "words". */
	by: FoundBy;
	/** Closeness of its best block (cosine, -1 to 1); null: the file has no vectors yet. */
	closeness: number | null;
	/** Its best page by meaning (unit number) and the block in it (0-based). */
	page: number | null;
	block: number | null;
	/** Blocks in that page (Explain: "block 2 of 3"); null with no vectors. */
	ofBlocks: number | null;
	/** How far above the files' mean its closeness and its words stand (z-scores), and their sum. */
	meaningZ: number;
	wordsZ: number;
	fused: number;
};

/** Why a search did not go by meaning. */
export type DocMeaningSkip =
	/** Find files by meaning is off (or search by meaning is). */
	| "off"
	/** Not a question, and not a long search with long searches by meaning on. */
	| "not-question"
	/** The window asked for words only. */
	| "words-only"
	/** No word piece of the search is known to the model. */
	| "unknown-words"
	/** No file has vectors yet. */
	| "no-vectors";

/** On the reply: meaning's part in this answer, for Explain. */
export type DocMeaningInfo =
	| { used: false; reason: DocMeaningSkip }
	| {
			used: true;
			model: string;
			dims: number;
			/** Files with vectors and files still waiting for theirs. */
			files: number;
			waiting: number;
			/** Pages with a meaning, of the pages of the files whose words are searchable. */
			pages: number;
			allPages: number;
			/** Blocks scored, and the time the scan took. */
			blocks: number;
			scanMs: number;
			/** Closeness of the last hit listed (the bar to be listed by meaning); null when none. */
			lastCloseness: number | null;
			/** The words searched for (a question without its stop words). */
			words: string;
	  };

/** Files by meaning in the stats (the settings' status line: "Pages with a meaning: …"). */
export type DocMeaningStats = {
	on: boolean;
	model: string;
	files: number;
	waiting: number;
	/** Pages with a meaning, of the pages of the files whose words are searchable ("Meaning of pages"). */
	pages: number;
	allPages: number;
	blocks: number;
	bytes: number;
	building: boolean;
};
