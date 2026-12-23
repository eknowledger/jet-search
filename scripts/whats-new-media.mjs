/**
 * What's new's recordings and screenshots: made small for its window from the guide's own files, kept in
 * docs/media/whats-new/, named per change in docs/media/whats-new/whats-new.json, and attached to each
 * version's GitHub release, where the window downloads them from.
 *
 *   node scripts/whats-new-media.mjs make <version>... [--force]
 *                                                            shrink each change's `from` file and fill in file, kind, w, h, bytes
 *                                                            (a file another release already has is reused; --force makes it again)
 *   node scripts/whats-new-media.mjs files <version>         the version's files, one path a line (the release workflow attaches them)
 *   node scripts/whats-new-media.mjs check <version>... | --all
 *                                                            compare a release's attached files with the manifest (gh)
 *   node scripts/whats-new-media.mjs upload <version>... | --all [--apply]
 *                                                            attach what a release lacks; prints the gh commands, runs them with --apply
 *
 * `make` needs ffmpeg and ffprobe (a recording becomes a 560 px H.264 MP4 with every frame, no sound) and
 * libwebp's dwebp and cwebp (a screenshot becomes a 1120 px WebP). The encodes are not the same bytes on
 * every machine, so the files are committed and the manifest records their size; nothing is encoded in CI.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "../..");
export const MEDIA_DIR = "docs/media/whats-new";
const REPO = "eknowledger/jet-search";
export const MANIFEST = `${MEDIA_DIR}/whats-new.json`;
/** The width of a recording, and of a screenshot (twice the window's media width, so its text stays sharp). */
export const RECORDING_WIDTH = 560;
export const SCREENSHOT_WIDTH = 1120;

const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const readManifest = (root = ROOT) => JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
const writeManifest = (m) => writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify(m, null, "\t")}\n`);

/** Every media item the manifest names for a version, in the changelog's order of its changes. */
export function mediaOf(manifest, version) {
	return Object.values(manifest[version] ?? {}).flatMap((x) => x.media ?? []);
}

/** The files a version's release carries for What's new: its media, each once. */
export function filesOf(manifest, version) {
	return [...new Set(mediaOf(manifest, version).map((m) => m.file))];
}

/** A file's name from its source: a recording is an MP4, a screenshot stays a WebP. */
const outName = (from, kind) => `${from.replace(/\.webp$/, "")}.${kind === "rec" ? "mp4" : "webp"}`;

/** Shrink one guide file; what the manifest says of the result. */
function shrink(from) {
	const src = join(ROOT, "docs/media", from);
	const frames = Number(
		run("ffprobe", [
			"-v",
			"error",
			"-count_frames",
			"-show_entries",
			"stream=nb_read_frames",
			"-of",
			"csv=p=0",
			src,
		]).trim(),
	);
	const kind = frames > 1 ? "rec" : "shot";
	const file = outName(from, kind);
	const out = join(ROOT, MEDIA_DIR, file);
	if (kind === "rec") {
		// The last frame holds for its own time (a video otherwise ends as it starts).
		const last = Number(
			run("ffprobe", [
				"-v",
				"error",
				"-show_frames",
				"-show_entries",
				"frame=duration_time",
				"-of",
				"csv=p=0",
				src,
			])
				.trim()
				.split("\n")
				.at(-1),
		);
		run("ffmpeg", [
			"-y",
			"-loglevel",
			"error",
			"-i",
			src,
			"-fps_mode",
			"vfr",
			"-vf",
			`scale=${RECORDING_WIDTH}:-2:flags=lanczos,format=yuv420p,tpad=stop_mode=clone:stop_duration=${last || 0}`,
			"-c:v",
			"libx264",
			"-preset",
			"veryslow",
			"-crf",
			"30",
			"-tune",
			"stillimage",
			"-movflags",
			"+faststart",
			"-map_metadata",
			"-1",
			"-an",
			out,
		]);
	} else {
		const dir = mkdtempSync(join(tmpdir(), "whats-new-"));
		try {
			const png = join(dir, "still.png");
			run("dwebp", ["-quiet", src, "-o", png]);
			run("cwebp", ["-quiet", "-q", "75", "-m", "6", "-resize", String(SCREENSHOT_WIDTH), "0", png, "-o", out]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
	const [w, h] = run("ffprobe", [
		"-v",
		"error",
		"-select_streams",
		"v:0",
		"-show_entries",
		"stream=width,height",
		"-of",
		"csv=p=0",
		out,
	])
		.trim()
		.split(",")
		.map(Number);
	return { from, file, kind, w, h, bytes: statSync(out).size };
}

function make(versions, force) {
	const m = readManifest();
	// A file another release already has is that file: made once, never again (a new encode is other bytes).
	const done = new Map();
	if (!force)
		for (const changes of Object.values(m))
			for (const change of Object.values(changes))
				for (const x of change.media ?? []) if (x.file && x.bytes) done.set(x.from, x);
	for (const v of versions) {
		for (const [key, change] of Object.entries(m[v] ?? {}))
			change.media = (change.media ?? []).map((x) => {
				// A file two releases share is made once.
				const made = done.get(x.from) ?? shrink(x.from);
				done.set(x.from, made);
				console.log(`${v} ${key}: ${made.file} ${made.w}×${made.h} ${made.bytes.toLocaleString()} bytes`);
				return made;
			});
	}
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

/** What a release lacks or holds wrongly, against the manifest. */
export function compare(manifest, version, assets) {
	const want = new Map(mediaOf(manifest, version).map((x) => [x.file, x.bytes]));
	const missing = [...want].filter(([f]) => !assets.has(f)).map(([f]) => f);
	const wrong = [...want].filter(([f, b]) => assets.has(f) && assets.get(f) !== b).map(([f]) => f);
	const plugin = new Set(["main.js", "manifest.json", "styles.css"]);
	const extra = [...assets.keys()].filter((f) => !want.has(f) && !plugin.has(f));
	return { missing, wrong, extra };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [cmd, ...rest] = process.argv.slice(2);
	const m = readManifest();
	const versions = rest.includes("--all") ? Object.keys(m) : rest.filter((a) => !a.startsWith("--"));
	if (cmd === "make") make(versions, rest.includes("--force"));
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
			if (r.wrong.length) {
				console.error(`${v}: attached with another size, not replaced: ${r.wrong.join(", ")}`);
				bad++;
				continue;
			}
			if (!r.missing.length) {
				console.log(`${v}: nothing to attach`);
				continue;
			}
			for (const f of r.missing)
				if (!existsSync(join(ROOT, MEDIA_DIR, f))) throw new Error(`${MEDIA_DIR}/${f} is missing`);
			const args = ["release", "upload", v, "--repo", REPO, ...r.missing.map((f) => `${MEDIA_DIR}/${f}`)];
			console.log(`gh ${args.join(" ")}`);
			if (rest.includes("--apply")) execFileSync("gh", args, { cwd: ROOT, stdio: "inherit" });
		}
		if (bad) process.exit(1);
	} else {
		console.error(
			"Usage: node scripts/whats-new-media.mjs make <version>... | files <version> | check|upload <version>... | --all [--apply]",
		);
		process.exit(2);
	}
}
