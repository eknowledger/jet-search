import { type App, normalizePath, requestUrl } from "obsidian";
import { PACK_BASE, type PackBytes, PackError, type Pins, checkFile, checkManifest, withRequires } from "./packs";
import { PACK_PINS } from "./pins";

/**
 * Getting and keeping the OCR packs, the way the meaning model is kept: after the user confirms, each
 * pack's manifest is downloaded and checked against the pin in Jet's code, then each file is downloaded
 * and checked against the manifest, and only then written to Jet's own folder (beside the meaning model,
 * never in the notes). The manifest is written last: a pack whose manifest is on disk is complete.
 */

/** What installing needs from the app: the network (GET only) and Jet's folder. Tests pass their own. */
export type PackHost = {
	/** The body of a GET; throws on any status but 200. */
	get(url: string): Promise<ArrayBuffer>;
	/** A file in the packs folder (path relative to it), or null when it is not there. */
	read(path: string): Promise<ArrayBuffer | null>;
	write(path: string, data: ArrayBuffer): Promise<void>;
	/** Removes a pack's folder and all in it; nothing when it is not there. */
	removeDir(path: string): Promise<void>;
	mkdir(path: string): Promise<void>;
};

/** The packs folder inside Jet's folder. */
export const PACKS_DIR = "ocr-packs";

/** The host for the plugin: Obsidian's requestUrl and the vault adapter, under `<plugin dir>/ocr-packs`. */
export const obsidianPackHost = (app: App, pluginDir: string): PackHost => {
	const fs = app.vault.adapter;
	const full = (p: string): string => normalizePath(`${pluginDir}/${PACKS_DIR}/${p}`);
	return {
		get: async (url) => {
			const r = await requestUrl({ url, method: "GET", throw: false });
			if (r.status !== 200) throw new PackError("download", `downloading ${url} failed (HTTP ${r.status})`);
			return r.arrayBuffer;
		},
		read: async (p) => ((await fs.exists(full(p))) ? fs.readBinary(full(p)) : null),
		write: (p, data) => fs.writeBinary(full(p), data),
		removeDir: async (p) => {
			if (await fs.exists(full(p))) await fs.rmdir(full(p), true);
		},
		mkdir: async (p) => {
			if (!(await fs.exists(full(p)))) await fs.mkdir(full(p));
		},
	};
};

export type InstallProgress = {
	pack: string;
	/** Bytes downloaded so far, of all the packs being installed. */
	done: number;
	total: number;
};

const url = (base: string, id: string, path: string): string => `${base.replace(/\/?$/, "/")}${id}/${path}`;

/** Whether a pack is installed: its manifest is on disk and is the pinned one. */
export const isInstalled = async (host: PackHost, id: string, pins: Pins = PACK_PINS): Promise<boolean> => {
	const m = await host.read(`${id}/manifest.json`);
	if (!m) return false;
	try {
		await checkManifest(id, m, pins);
		return true;
	} catch {
		return false;
	}
};

/** The installed packs (manifests checked; files are checked when the worker opens them). */
export const installedPacks = async (host: PackHost, pins: Pins = PACK_PINS): Promise<Set<string>> => {
	const out = new Set<string>();
	for (const id of Object.keys(pins)) if (await isInstalled(host, id, pins)) out.add(id);
	return out;
};

/**
 * Downloads, checks and keeps the packs (and the packs they need) that are not installed yet. A file
 * that fails its check stops the install of its pack: nothing of that pack stays on disk.
 */
export const installPacks = async (
	host: PackHost,
	ids: Iterable<string>,
	opts: { base?: string; onProgress?: (p: InstallProgress) => void; signal?: AbortSignal; pins?: Pins } = {},
): Promise<string[]> => {
	const base = opts.base ?? PACK_BASE;
	const pins = opts.pins ?? PACK_PINS;
	const todo: string[] = [];
	for (const id of withRequires(ids, pins)) if (!(await isInstalled(host, id, pins))) todo.push(id);
	const total = todo.reduce((s, id) => s + pins[id]!.bytes, 0);
	let done = 0;
	const stop = (): void => {
		if (opts.signal?.aborted) throw new PackError("cancelled", "the download was cancelled");
	};
	for (const id of todo) {
		stop();
		opts.onProgress?.({ pack: id, done, total });
		const mbytes = await host.get(url(base, id, "manifest.json"));
		const m = await checkManifest(id, mbytes, pins);
		done += mbytes.byteLength;
		const files: Array<[string, ArrayBuffer]> = [];
		for (const f of m.files) {
			stop();
			const bytes = await host.get(url(base, id, f.path));
			if (!(await checkFile(f, bytes)))
				throw new PackError(
					"bad-file",
					`${id}/${f.path} is not the expected file (its checksum differs); nothing was installed`,
				);
			files.push([f.path, bytes]);
			done += bytes.byteLength;
			opts.onProgress?.({ pack: id, done, total });
		}
		stop();
		await host.removeDir(id);
		await host.mkdir(id);
		try {
			for (const [p, bytes] of files) await host.write(`${id}/${p}`, bytes);
			await host.write(`${id}/manifest.json`, mbytes);
		} catch (e) {
			await host.removeDir(id).catch(() => undefined);
			throw e;
		}
	}
	return todo;
};

/**
 * A stored pack's bytes, unchecked (the OCR worker checks them before it runs anything): its manifest and
 * every file, or only the files `names` (a model the worker reads again).
 */
export const readPack = async (
	host: PackHost,
	id: string,
	pins: Pins = PACK_PINS,
	names?: readonly string[],
): Promise<PackBytes> => {
	const manifest = await host.read(`${id}/manifest.json`);
	if (!manifest) throw new PackError("missing", `the ${id} pack is not installed`);
	const m = await checkManifest(id, manifest, pins);
	const files: Record<string, ArrayBuffer> = {};
	for (const f of m.files) {
		if (names && !names.includes(f.name)) continue;
		const b = await host.read(`${id}/${f.path}`);
		if (!b) throw new PackError("missing", `${id}/${f.path} is missing`);
		files[f.path] = b;
	}
	return { manifest, files };
};

/** Removes packs (all of them when no list is given). */
export const removePacks = async (host: PackHost, ids: Iterable<string> = Object.keys(PACK_PINS)): Promise<void> => {
	for (const id of ids) await host.removeDir(id);
};
