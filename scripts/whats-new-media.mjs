/**
 * What's new's recordings, their posters and its stills: recorded per change in the demo vault at 1280 × 800
 * (a recording a 6-9 s H.264 MP4 cut from frames at twice the pixels, its poster a WebP of its key moment;
 * a still one of the reference's annotated images, shrunk to 1120 px wide, with `ref` naming that image),
 * kept in docs/media/whats-new/ and named per change in docs/media/whats-new/whats-new.json. The window
 * downloads them from the repository at the installed version's tag; the releases carry only the plugin.
 *
 *   node scripts/whats-new-media.mjs measure <version>...    fill in each named file's kind, w, h, bytes and SHA-256,
 *                                                            and its poster's bytes and SHA-256, from the files
 *                                                            themselves; a still's `n`, the length of its numbered
 *                                                            list in docs/reference.md
 *
 * `measure` needs ffprobe. The encodes are not the same bytes on every machine, so the files are committed and the
 * manifest records their size and SHA-256 (a test checks each file against them, and the window each download);
 * nothing is encoded in CI.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { legendOf } from "./whats-new-data.mjs";

const ROOT = join(fileURLToPath(import.meta.url), "../..");
export const MEDIA_DIR = "docs/media/whats-new";
export const MANIFEST = `${MEDIA_DIR}/whats-new.json`;
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const readManifest = () => JSON.parse(readFileSync(join(ROOT, MANIFEST), "utf8"));
const writeManifest = (m) => writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify(m, null, "\t")}\n`);

/** A file's kind (an MP4 is a recording), its size in pixels and in bytes, and its SHA-256. `probe`, `bytesOf` and `hashOf` read it. */
export function sizeOf(file, probe, bytesOf, hashOf) {
	const [w, h] = probe(file).trim().split(",").map(Number);
	return { kind: file.endsWith(".mp4") ? "rec" : "shot", w, h, bytes: bytesOf(file), sha256: hashOf(file) };
}

const probe = (file) =>
	run("ffprobe", [
		"-v",
		"error",
		"-select_streams",
		"v:0",
		"-show_entries",
		"stream=width,height",
		"-of",
		"csv=p=0",
		join(ROOT, MEDIA_DIR, file),
	]);
const bytesOf = (file) => statSync(join(ROOT, MEDIA_DIR, file)).size;
const hashOf = (file) => createHash("sha256").update(readFileSync(join(ROOT, MEDIA_DIR, file))).digest("hex");

function measure(versions) {
	const m = readManifest();
	const reference = readFileSync(join(ROOT, "docs/reference.md"), "utf8");
	for (const v of versions)
		for (const [key, change] of Object.entries(m[v] ?? {}))
			change.media = (change.media ?? []).map((x) => {
				if (!x.file || !existsSync(join(ROOT, MEDIA_DIR, x.file)))
					throw new Error(`${v} ${key}: ${MEDIA_DIR}/${x.file} is missing`);
				const made = { ...x, ...sizeOf(x.file, probe, bytesOf, hashOf) };
				if (x.poster) {
					made.posterBytes = bytesOf(x.poster);
					made.posterSha256 = hashOf(x.poster);
				}
				if (x.ref) {
					const legend = legendOf(reference, x.ref);
					if (!legend) throw new Error(`${v} ${key}: docs/reference.md has no numbered table under ${x.ref}`);
					made.n = legend.length;
				}
				console.log(
					`${v} ${key}: ${made.file} ${made.w}×${made.h} ${made.bytes.toLocaleString()} bytes${x.poster ? `, poster ${made.posterBytes.toLocaleString()}` : ""}`,
				);
				return made;
			});
	writeManifest(m);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [cmd, ...versions] = process.argv.slice(2);
	if (cmd === "measure" && versions.length) measure(versions);
	else {
		console.error("Usage: node scripts/whats-new-media.mjs measure <version>...");
		process.exit(2);
	}
}
