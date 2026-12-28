/**
 * Right after a release is published, asks jsDelivr once for every What's new file at the new tag and checks each
 * against its SHA-256 in docs/media/whats-new/whats-new.json. jsDelivr then keeps each file for good, so when
 * GitHub is too busy to send one, the copy Jet falls back to is already there and does not depend on GitHub.
 *
 *   node scripts/whats-new-mirror.mjs <tag>
 *
 * The release workflow runs it after publishing; it fails when a file still does not come or is not the one named.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "../..");
const MIRROR = "https://cdn.jsdelivr.net/gh/eknowledger/jet-search";
const AT_ONCE = 4;
/**
 * The waits between rounds. jsDelivr sometimes answers 403 for a while ("Package size exceeded the configured limit
 * of 50 MB") and keeps that answer for a minute: the first wait is short, for answers that never came, and the others
 * outlast that minute. One wait per round, whatever the number of files, so files refused are given up on in under
 * four minutes.
 */
export const WAITS_MS = [5_000, 65_000, 65_000, 65_000];
/** A request with no answer by then counts as no answer, so a stalled one does not hold the run. */
export const ANSWER_MS = 30_000;

/** Every file the manifest names, posters with their recordings: `{ file, bytes, sha256 }`. */
export function filesOf(manifest) {
	return Object.values(manifest).flatMap((changes) =>
		Object.values(changes).flatMap((c) =>
			(c.media ?? []).flatMap((m) => [
				{ file: m.file, bytes: m.bytes, sha256: m.sha256 },
				...(m.poster ? [{ file: m.poster, bytes: m.posterBytes, sha256: m.posterSha256 }] : []),
			]),
		),
	);
}

/**
 * Asks for each file at `tag`, a few at a time, then, after each of `WAITS_MS`, again for those that did not come
 * right; the names of those that never did.
 */
export async function warm(tag, files, get, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
	let left = files;
	for (const pause of [0, ...WAITS_MS]) {
		if (!left.length) break;
		if (pause) await wait(pause);
		const queue = [...left];
		const failed = new Set();
		await Promise.all(
			Array.from({ length: AT_ONCE }, async () => {
				for (let f = queue.shift(); f; f = queue.shift()) if (!(await came(tag, f, get))) failed.add(f);
			}),
		);
		// In the manifest's order, not the order they failed in, so a run's list reads the same each time.
		left = left.filter((f) => failed.has(f));
	}
	return left.map((f) => f.file);
}

/** Whether the file came, at its size and SHA-256; no answer or another status counts as not. */
async function came(tag, f, get) {
	try {
		const body = await get(`${MIRROR}@${tag}/docs/media/whats-new/${f.file}`);
		return body.byteLength === f.bytes && createHash("sha256").update(body).digest("hex") === f.sha256;
	} catch {
		return false;
	}
}

export const get = async (url) => {
	const r = await fetch(url, { signal: AbortSignal.timeout(ANSWER_MS) });
	if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
	return new Uint8Array(await r.arrayBuffer());
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const tag = process.argv[2];
	if (!tag) {
		console.error("Usage: node scripts/whats-new-mirror.mjs <tag>");
		process.exit(2);
	}
	const files = filesOf(JSON.parse(readFileSync(join(ROOT, "docs/media/whats-new/whats-new.json"), "utf8")));
	const failed = await warm(tag, files, get);
	console.log(`${files.length - failed.length} of ${files.length} What's new files on jsDelivr at ${tag}`);
	if (failed.length) {
		console.error(`Not there, or not the file named: ${failed.join(", ")}`);
		process.exit(1);
	}
}
