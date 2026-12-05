import type { PackBytes } from "./packs";

/** Opened packs: pack id to file name to bytes. */
export type OpenPacks = Map<string, Map<string, Uint8Array>>;

/** Some of a pack's files read again (by the OCR client, from disk), checked as when the worker started. */
export type Reload = (pack: string, names: readonly string[]) => Promise<Map<string, Uint8Array>>;

/** An ask for some of a pack's files, which the client answers by its number. */
export type Ask = { id: number; pack: string; names: string[] };

/**
 * The worker's asks for pack files: each is posted to the client, and its answer (the stored files, or why
 * there are none) is opened as the worker opened the pack, checks and all, by `open`.
 */
export class PackAsks {
	private readonly waiting = new Map<number, (bytes: PackBytes | null, message?: string) => void>();
	private last = 0;

	constructor(
		private readonly post: (ask: Ask) => void,
		private readonly open: (
			pack: string,
			bytes: PackBytes,
			names: readonly string[],
		) => Promise<Map<string, Uint8Array>>,
	) {}

	readonly reload: Reload = async (pack, names) => {
		const id = ++this.last;
		const bytes = await new Promise<PackBytes>((resolve, reject) => {
			this.waiting.set(id, (b, message) =>
				b ? resolve(b) : reject(new Error(message ?? `the ${pack} pack could not be read again`)),
			);
			this.post({ id, pack, names: [...names] });
		});
		return this.open(pack, bytes, names);
	};

	/** The client's answer to ask `id`. */
	answer(id: number, bytes: PackBytes | null, message?: string): void {
		const settle = this.waiting.get(id);
		this.waiting.delete(id);
		settle?.(bytes, message);
	}
}

/**
 * The opened packs' files in the OCR worker. An engine's code and a model are handed over once (`take`):
 * the runtime and its sessions copy what they need, so the worker does not hold them for its life (62 MB
 * with the photo pack and the checker). Asked again (a model reopened on the CPU after the GPU failed),
 * they are read again with `reload`. Files an engine loads again and again are kept (`keep`): Tesseract's,
 * for each language and after each large page.
 */
export class PackFiles {
	/** The files each pack has, whether its bytes are still here or not. */
	private readonly names: Map<string, Set<string>>;

	constructor(
		private readonly packs: OpenPacks,
		private readonly reload: Reload,
	) {
		this.names = new Map([...packs].map(([id, files]) => [id, new Set(files.keys())]));
	}

	has(pack: string): boolean {
		return this.names.has(pack);
	}

	hasFile(pack: string, name: string): boolean {
		return !!this.names.get(pack)?.has(name);
	}

	/** A file kept for the worker's life. */
	keep(pack: string, name: string): Uint8Array {
		const f = this.packs.get(pack)?.get(name);
		if (!f) throw new Error(`the ${pack} pack is not installed`);
		return f;
	}

	/** Files' bytes, handed over: dropped here; those no longer here are read again, in one go. */
	async take<N extends string[]>(pack: string, ...names: N): Promise<{ [K in keyof N]: Uint8Array }> {
		const known = this.names.get(pack);
		if (!known) throw new Error(`the ${pack} pack is not installed`);
		for (const n of names) if (!known.has(n)) throw new Error(`${n} is not in the ${pack} pack`);
		const files = this.packs.get(pack);
		const out = new Map<string, Uint8Array>();
		for (const n of names) {
			const f = files?.get(n);
			if (!f) continue;
			out.set(n, f);
			files!.delete(n);
		}
		const missing = names.filter((n) => !out.has(n));
		if (missing.length) for (const [n, f] of await this.reload(pack, missing)) out.set(n, f);
		return names.map((n) => {
			const f = out.get(n);
			if (!f) throw new Error(`${n} of the ${pack} pack could not be read again`);
			return f;
		}) as { [K in keyof N]: Uint8Array };
	}
}
