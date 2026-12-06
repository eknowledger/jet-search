import type { App } from "obsidian";
import type { FileUnit } from "../readers/types";
import { OCR_KEEP_CONF } from "./cache";
import { OcrClient } from "./client";
import { estimateOcr, type OcrCounts, type OcrEstimate } from "./estimate";
import type { GpuProbe } from "./gpu-probe";
import {
	installedPacks,
	installPacks,
	type InstallProgress,
	obsidianPackHost,
	type PackHost,
	readPack,
	removePacks,
} from "./install";
import { DEFAULT_LANGS, type LangPlan, langPlan } from "./langs";
import { offerSet, packsToOpen } from "./pack-set";
import { PACK_BASE, type PackBytes } from "./packs";
import { PACK_PINS } from "./pins";
import type { OcrOutcome } from "./protocol";
import { type Idle, type OcrItem, type OcrProgress, OcrQueue } from "./queue";

/**
 * OCR for Files, behind one switch ("Search text in scans and images"): what the pool and the window call.
 *
 *   const ocr = new Ocr(app, pluginDir, vaultId);
 *   const e = await ocr.estimate({ pages, images }, langs);   // before anything is downloaded
 *   confirmText(e)                                            // "Found 12 scanned pages and 3 images. Download 37.5 MB?"
 *   await ocr.install(e.packs, onProgress, signal);           // after the user confirms
 *   const q = ocr.queue({ langs, idle, onResult, onProgress }); q.add(items); q.start();
 *   q.pause(); q.resume(); q.progress();                     // the progress line
 *   ocrUnit(item, outcome)                                    // the FileUnit to index, or null
 *
 * A scanned PDF page's item: `{ path, unit: page, label: "page 7", source: "pdf-page", image: async () =>
 * fromScanImage(pageImages(bytes, 7)[0]) }` (JPEG, JPEG 2000 and raw gray; the page is turned upright here).
 *
 * Nothing here runs until called; no worker starts and nothing is fetched before `estimate` or `queue`.
 */

export { ActivityIdle, OcrQueue, PICTURE_TIME_MS } from "./queue";
export type { Idle, OcrItem, OcrProgress, OcrRunner, OcrState } from "./queue";
export { estimateOcr, SPEED } from "./estimate";
export type { OcrCounts, OcrEstimate } from "./estimate";
export { DEFAULT_LANGS, knownLang, langPlan } from "./langs";
export type { LangPlan, RecModel, Script } from "./langs";
export { packsFor, route, routePacks } from "./route";
export type { OcrSource, Route } from "./route";
export { PACK_BASE, PackError, downloadBytes } from "./packs";
export type { InstallProgress, PackHost } from "./install";
export type { OcrCaps, OcrImage, OcrOutcome } from "./protocol";
export { OcrClient } from "./client";
export { fromScanImage } from "./pageimage";
export type { ScanImageLike } from "./pageimage";

const MB = 1e6;

/** The confirm's words, as the approved design has them. */
export const confirmText = (e: OcrEstimate): string => {
	const parts: string[] = [];
	if (e.pages) parts.push(`${e.pages.toLocaleString("en-US")} scanned ${e.pages === 1 ? "page" : "pages"}`);
	if (e.images) parts.push(`${e.images.toLocaleString("en-US")} ${e.images === 1 ? "image" : "images"}`);
	const found = parts.length ? `Found ${parts.join(" and ")}.` : "Found nothing to read.";
	if (!e.downloadBytes) return found;
	return `${found} Download ${(e.downloadBytes / MB).toFixed(1)} MB?`;
};

/** Seconds as words for a range: "about 4 min to 11 min". */
export const rangeText = ([lo, hi]: [number, number]): string => {
	const f = (s: number): string =>
		s < 90
			? `${Math.max(1, Math.round(s))} s`
			: s < 5400
				? `${Math.round(s / 60)} min`
				: `${(s / 3600).toFixed(1)} h`;
	const a = f(lo);
	const b = f(hi);
	return a === b ? `about ${a}` : `about ${a} to ${b}`;
};

/** The unit to index for a picture that was read; null when nothing was found. */
export const ocrUnit = (item: OcrItem, outcome: OcrOutcome): FileUnit | null => {
	if (!outcome.ok || outcome.noText || outcome.conf < OCR_KEEP_CONF) return null;
	const text = outcome.text.trim();
	return text ? { n: item.unit, label: item.label, text } : null;
};

export class Ocr {
	readonly host: PackHost;
	private client: OcrClient | null = null;
	/** The vault's languages, from its queue: the worker opens the packs they need. */
	private langs: readonly string[] = DEFAULT_LANGS;

	constructor(
		app: App,
		pluginDir: string,
		/** The vault's id: the result cache is one IndexedDB database per vault. */
		private readonly vaultId: string,
		private readonly opts: { base?: string; host?: PackHost } = {},
	) {
		this.host = opts.host ?? obsidianPackHost(app, pluginDir);
	}

	/** The models for the vault's languages (the default: English). */
	plan(langs: readonly string[] = DEFAULT_LANGS): LangPlan {
		return langPlan(langs);
	}

	installed(): Promise<Set<string>> {
		return installedPacks(this.host);
	}

	/**
	 * The confirm's numbers: pages and images, the packs to download (of the set offered here) and their
	 * size, and the time as a range. Probes WebGPU in the OCR worker the first time (no packs needed for that).
	 */
	async estimate(counts: OcrCounts, langs: readonly string[] = DEFAULT_LANGS): Promise<OcrEstimate> {
		const installed = await this.installed();
		const gpu = await this.gpu();
		return estimateOcr(counts, this.plan(langs), {
			installed,
			webgpu: gpu?.webgpu ?? null,
			set: offerSet(installed, gpu),
		});
	}

	/** Downloads and keeps the packs (after the user confirmed); the packs installed now. */
	install(
		packs: readonly string[],
		onProgress?: (p: InstallProgress) => void,
		signal?: AbortSignal,
	): Promise<string[]> {
		this.client?.stop();
		return installPacks(this.host, packs, { base: this.opts.base ?? PACK_BASE, onProgress, signal });
	}

	/** Removes every pack and stops the worker. The cache of results stays (it is the index's, not the packs'). */
	async remove(): Promise<void> {
		this.stop();
		await removePacks(this.host);
	}

	/** The queue for a vault: pictures in, units out, in the background while the user is idle. */
	queue(o: {
		langs?: readonly string[];
		idle: Idle;
		onResult: (item: OcrItem, outcome: OcrOutcome) => void;
		onProgress?: (p: OcrProgress) => void;
	}): OcrQueue {
		this.langs = o.langs ?? DEFAULT_LANGS;
		// The worker starts with the first picture (not before: it holds the models once they ran).
		return new OcrQueue({
			runner: this.worker(),
			plan: this.plan(o.langs),
			idle: o.idle,
			onResult: o.onResult,
			onProgress: o.onProgress,
		});
	}

	stop(): void {
		this.client?.stop();
		this.client = null;
	}

	/** What the OCR worker finds of WebGPU (null: the check failed). */
	private gpu(): Promise<GpuProbe | null> {
		return this.worker()
			.probe()
			.catch(() => null);
	}

	private worker(): OcrClient {
		this.client ??= new OcrClient({
			cacheName: `jet-search-ocr-${this.vaultId}`,
			fixedShapes: false,
			// Only the packs this vault's languages read with, of the set this machine reads with.
			load: async () => {
				const open = packsToOpen(await this.installed(), this.plan(this.langs), await this.gpu());
				const packs: Record<string, PackBytes> = {};
				for (const id of open.ids) packs[id] = await readPack(this.host, id);
				return { packs, set: open.set };
			},
			loadFiles: (pack, names) => readPack(this.host, pack, PACK_PINS, names),
		});
		return this.client;
	}
}
