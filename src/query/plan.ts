/**
 * The search a reading of the box runs, pure: its words to rank by, its filters (each either-or chip one of them,
 * a scope in a choice a filter of its own kind) and the scopes the whole search is in, or why it does not run (a
 * choice it cannot search, more choices than it holds). A miss does not stop it: the line says it, and its words
 * are searched.
 */
import type { Filter } from "../filters/filter";
import type { Where } from "../scopes/where";
import { eitherOf, hostPlan } from "./host-query";
import type { Read } from "./types";

/**
 * The scopes the whole search is in: a note in any of them, or (`all`) in every one of them (`all` with one id: the
 * others are chips of their own, as a shared name in an and is).
 */
export type PlanWhere = { ids: string[]; all: boolean };

export type Plan =
	| { t: "query"; text: string; filters: Filter[]; where?: PlanWhere }
	| { t: "stop"; says: string; detail?: string };

export const planOf = (r: Read, resolve: (f: Filter) => Filter): Plan => {
	const p = hostPlan(r);
	switch (p.t) {
		case "query": {
			const q = p.query;
			const chips = q.chips.map(eitherOf);
			// Each scope piece in all of them is one scope (hostPlan makes it so); any of them, each piece's scopes.
			const ids = q.scopeAll
				? q.scopes.flatMap((s) => s.slice(0, 1).map((x) => x.id))
				: [...new Set(q.scopes.flatMap((s) => s.map((x) => x.id)))];
			const where = ids.length ? { where: { ids, all: q.scopeAll } } : {};
			return { t: "query", text: q.text, filters: [...q.filters, ...chips].map(resolve), ...where };
		}
		case "too-many":
			return {
				t: "stop",
				says: "Too many choices to search at once",
				detail: "Take a few words or choices out, or join fewer with or",
			};
		case "unsupported":
			return p.why === "left-out word in a choice"
				? {
						t: "stop",
						says: "A left-out word can't be one of the choices",
						detail: "Put it beside the brackets: -draft (invoice or receipt)",
					}
				: {
						t: "stop",
						says: "Title only can't be one of the choices",
						detail: "Put title:only beside the brackets",
					};
	}
};

/** The scopes as the host takes them: one id, several (any of them), or `{ all }`; none: everywhere. */
export const whereOf = (w: PlanWhere | undefined): Where | undefined =>
	!w || !w.ids.length ? undefined : w.ids.length === 1 ? w.ids[0] : w.all ? { all: w.ids } : w.ids;
