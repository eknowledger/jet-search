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
const TRIES = 5;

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

/** Asks for each file at `tag`, a few at a time, each up to `TRIES` times; the names of those that never came right. */
export async function warm(tag, files, get, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
	const failed = [];
	const queue = [...files];
	const one = async (f) => {
		const url = `${MIRROR}@${tag}/docs/media/whats-new/${f.file}`;
		for (let tries = 1; tries <= TRIES; tries++) {
			try {
				const body = await get(url);
				const digest = createHash("sha256").update(body).digest("hex");
				if (body.byteLength === f.bytes && digest === f.sha256) return;
			} catch {
				// No answer, or another status: asked again below.
			}
			if (tries < TRIES) await wait(1000 * 2 ** (tries - 1));
		}
		failed.push(f.file);
	};
	await Promise.all(
		Array.from({ length: AT_ONCE }, async () => {
			for (let f = queue.shift(); f; f = queue.shift()) await one(f);
		}),
	);
	return failed;
}

const get = async (url) => {
	const r = await fetch(url);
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
