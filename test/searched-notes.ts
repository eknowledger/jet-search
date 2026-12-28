import type { App } from "obsidian";
import { SearchedNotes } from "../src/index/searched";

/** The notes searched in a test's vault: none left out. */
export const notesSearched = (app: unknown): SearchedNotes => new SearchedNotes(app as App, () => []);
