/**
 * Messages that reached the files worker together. A query a newer one replaces is answered as stale,
 * unrun; the newest query goes first, so its answer is not held behind a slice of the catch-up or a
 * change that arrived with it; everything else follows in a later turn, in the order it came.
 */
export const drainOrder = <T extends { req: { op: string } }>(
	batch: readonly T[],
): { stale: T[]; now: T[]; later: T[] } => {
	const queries = batch.filter((x) => x.req.op === "docs:query");
	if (!queries.length) return { stale: [], now: [...batch], later: [] };
	return {
		stale: queries.slice(0, -1),
		now: queries.slice(-1),
		later: batch.filter((x) => x.req.op !== "docs:query"),
	};
};
