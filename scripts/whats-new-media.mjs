/**
 * What's new's recordings, their posters and its stills: recorded per change in the demo vault at 1280 × 800
 * (a recording a 6-9 s H.264 MP4 cut from frames at twice the pixels, its poster a WebP of its key moment),
 * kept in docs/media/whats-new/, named per change in docs/media/whats-new/whats-new.json, and attached to each
 * version's GitHub release, where the window downloads them from.
 *
 *   node scripts/whats-new-media.mjs measure <version>...    fill in each named file's kind, w, h and bytes, and its
 *                                                            poster's bytes, from the files themselves
 *   node scripts/whats-new-media.mjs files <version>         the version's files, one path a line (the release workflow attaches them)
 *   node scripts/whats-new-media.mjs check <version>... | --all
 *                                                            compare a release's attached files with the manifest (gh)
 *   node scripts/whats-new-media.mjs upload <version>... | --all [--apply]
 *                                                            attach what a release lacks, replace what it holds at another
 *                                                            size, remove what it no longer names; prints the gh commands,
 *                                                            runs them with --apply
 *
 * `measure` needs ffprobe. The encodes are not the same bytes on every machine, so the files are committed and the
 * manifest records their size; nothing is encoded in CI.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "../..");
export const MEDIA_DIR = "docs/media/whats-new";
const REPO = "eknowledger/jet-search";
export const MANIFEST = `${MEDIA_DIR}/whats-new.json`;
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const readManifest = (root = ROOT) => JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
const writeManifest = (m) => writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify(m, null, "\t")}\n`);

/** Every media item the manifest names for a version, in the changelog's order of its changes. */
export function mediaOf(manifest, version) {
	return Object.values(manifest[version] ?? {}).flatMap((x) => x.media ?? []);
}

/** The files a version's release carries for What's new, each once: a recording's poster before it. */
export function filesOf(manifest, version) {
	return [...new Set(mediaOf(manifest, version).flatMap((x) => (x.poster ? [x.poster, x.file] : [x.file])))];
}

/** Each file's size, by name: the manifest's. */
const sizesOf = (manifest, version) =>
	new Map(
		mediaOf(manifest, version).flatMap((x) => [
			[x.file, x.bytes],
			...(x.poster ? [[x.poster, x.posterBytes]] : []),
		]),
	);

/** A file's kind (an MP4 is a recording), its size in pixels and in bytes. `probe` and `bytesOf` read it. */
export function sizeOf(file, probe, bytesOf) {
	const [w, h] = probe(file).trim().split(",").map(Number);
	return { kind: file.endsWith(".mp4") ? "rec" : "shot", w, h, bytes: bytesOf(file) };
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

function measure(versions) {
	const m = readManifest();
	for (const v of versions)
		for (const [key, change] of Object.entries(m[v] ?? {}))
			change.media = (change.media ?? []).map((x) => {
				if (!x.file || !existsSync(join(ROOT, MEDIA_DIR, x.file)))
					throw new Error(`${v} ${key}: ${MEDIA_DIR}/${x.file} is missing`);
				const made = { ...x, ...sizeOf(x.file, probe, bytesOf) };
				if (x.poster) made.posterBytes = bytesOf(x.poster);
				console.log(
					`${v} ${key}: ${made.file} ${made.w}×${made.h} ${made.bytes.toLocaleString()} bytes${x.poster ? `, poster ${made.posterBytes.toLocaleString()}` : ""}`,
				);
				return made;
			});
	writeManifest(m);
}

/** A release's attached files, by name, with their sizes (gh). */
const assetsOf = (version) =>
	new Map(
		JSON.parse(
			execFileSync("gh", ["release", "view", version, "--repo", REPO, "--json", "assets"], {
				cwd: ROOT,
				encoding: "utf8",
			}),
		).assets.map((a) => [a.name, a.size]),
	);

/**
 * What a release lacks or holds wrongly, against the manifest. Only What's new's own kinds of file (MP4, WebP)
 * count as extra, and a release the manifest does not name is left as it is.
 */
export function compare(manifest, version, assets) {
	if (!manifest[version]) return { missing: [], wrong: [], extra: [] };
	const want = sizesOf(manifest, version);
	const missing = [...want].filter(([f]) => !assets.has(f)).map(([f]) => f);
	const wrong = [...want].filter(([f, b]) => assets.has(f) && assets.get(f) !== b).map(([f]) => f);
	const extra = [...assets.keys()].filter((f) => !want.has(f) && /\.(mp4|webp)$/.test(f));
	return { missing, wrong, extra };
}

/** The gh commands that make a release hold what the manifest says. */
export function commands(version, { missing, wrong, extra }) {
	const repo = ["--repo", REPO];
	return [
		...(missing.length
			? [["release", "upload", version, ...repo, ...missing.map((f) => `${MEDIA_DIR}/${f}`)]]
			: []),
		...(wrong.length
			? [["release", "upload", version, ...repo, "--clobber", ...wrong.map((f) => `${MEDIA_DIR}/${f}`)]]
			: []),
		...extra.map((f) => ["release", "delete-asset", version, f, ...repo, "--yes"]),
	];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [cmd, ...rest] = process.argv.slice(2);
	const m = readManifest();
	const versions = rest.includes("--all") ? Object.keys(m) : rest.filter((a) => !a.startsWith("--"));
	if (cmd === "measure") measure(versions);
	else if (cmd === "files" && versions.length === 1)
		for (const f of filesOf(m, versions[0])) console.log(`${MEDIA_DIR}/${f}`);
	else if (cmd === "check" || cmd === "upload") {
		let bad = 0;
		for (const v of versions) {
			const r = compare(m, v, assetsOf(v));
			if (cmd === "check") {
				const ok = !r.missing.length && !r.wrong.length && !r.extra.length;
				if (!ok) bad++;
				console.log(`${v}: ${ok ? "as the manifest says" : JSON.stringify(r)}`);
				continue;
			}
			const todo = commands(v, r);
			if (!todo.length) {
				console.log(`${v}: as the manifest says`);
				continue;
			}
			for (const f of [...r.missing, ...r.wrong])
				if (!existsSync(join(ROOT, MEDIA_DIR, f))) throw new Error(`${MEDIA_DIR}/${f} is missing`);
			for (const args of todo) {
				console.log(`gh ${args.join(" ")}`);
				if (rest.includes("--apply")) execFileSync("gh", args, { cwd: ROOT, stdio: "inherit" });
			}
		}
		if (bad) process.exit(1);
	} else {
		console.error(
			"Usage: node scripts/whats-new-media.mjs measure <version>... | files <version> | check|upload <version>... | --all [--apply]",
		);
		process.exit(2);
	}
}
