import type { PostingFile } from "../../src/files/engine/source";
import type { FileDir, ReadFile, WriteFile } from "../../src/files/worker/postings-files";

/** A file of postings in memory, read as a synchronous access handle reads one, counting reads and bytes. */
export const countingFile = (bytes: Uint8Array) => {
	const file = {
		reads: 0,
		bytesRead: 0,
		closed: false,
		read(into: Uint8Array, at: number): number {
			if (file.closed) throw new Error("read after close");
			const n = Math.max(0, Math.min(into.length, bytes.length - at));
			into.set(bytes.subarray(at, at + n));
			file.reads++;
			file.bytesRead += n;
			return n;
		},
		close() {
			file.closed = true;
		},
	};
	return file satisfies PostingFile;
};

/**
 * A folder of files in memory that behaves as the origin's private file system does for the index: a
 * file held open cannot be removed nor written, and several may read one file at once. `log` lists
 * what was done, in order; `kill` drops every handle open (their window killed): their writes after it
 * are lost.
 */
export const memoryDir = () => {
	const files = new Map<string, Uint8Array>();
	const open = new Map<string, number>();
	const log: string[] = [];
	/** Bumped by a kill: a handle from before it is dead. */
	let epoch = 0;
	const held = (name: string): boolean => (open.get(name) ?? 0) > 0;
	const hold = (name: string, by: number): void => {
		open.set(name, (open.get(name) ?? 0) + by);
	};
	const dir = {
		files,
		log,
		/** Reads from every file. */
		reads: 0,
		held,
		kill() {
			epoch++;
			open.clear();
		},
		names: () => Promise.resolve([...files.keys()]),
		create(name: string): Promise<WriteFile> {
			if (held(name)) return Promise.reject(new DOMException("held", "NoModificationAllowedError"));
			log.push(`create ${name}`);
			files.set(name, new Uint8Array(0));
			hold(name, 1);
			let closed = false;
			const born = epoch;
			const dead = (): boolean => born !== epoch;
			return Promise.resolve({
				write(bytes: Uint8Array, at: number) {
					if (dead()) return;
					const cur = files.get(name) as Uint8Array;
					const next = new Uint8Array(Math.max(cur.length, at + bytes.length));
					next.set(cur);
					next.set(bytes, at);
					files.set(name, next);
				},
				flush() {
					if (!dead()) log.push(`flush ${name}`);
				},
				close() {
					if (closed) return;
					closed = true;
					if (!dead()) hold(name, -1);
				},
			});
		},
		open(name: string): Promise<ReadFile | null> {
			const bytes = files.get(name);
			if (!bytes) return Promise.resolve(null);
			hold(name, 1);
			let closed = false;
			const born = epoch;
			return Promise.resolve({
				size: bytes.length,
				read(into: Uint8Array, at: number) {
					if (closed) throw new Error("read after close");
					dir.reads++;
					const n = Math.max(0, Math.min(into.length, bytes.length - at));
					into.set(bytes.subarray(at, at + n));
					return n;
				},
				close() {
					if (closed) return;
					closed = true;
					if (born === epoch) hold(name, -1);
				},
			});
		},
		remove(name: string): Promise<boolean> {
			if (held(name)) return Promise.resolve(false);
			if (files.delete(name)) log.push(`remove ${name}`);
			return Promise.resolve(true);
		},
	};
	return dir satisfies FileDir;
};
