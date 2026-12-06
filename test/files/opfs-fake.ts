import { vi } from "vitest";

/**
 * The origin's private file system as a worker sees it, in memory: folders of files read and written
 * through synchronous access handles. A read-write handle holds its file alone; read-only handles share
 * it with each other, as Chromium's do, unless `shared` is false (a browser that ignores `mode`, or gives
 * a file one handle at a time), when any handle holds its file alone. A file held open cannot be removed.
 * `fail` makes every call of a handle's method of that name throw; `beforeHandle`, when set, is waited for
 * as a handle is asked for, before the file is looked at (another window's work in between).
 */
export const fakeOpfs = ({ shared = true }: { shared?: boolean } = {}) => {
	type Dir = { kind: "dir"; entries: Map<string, Dir | File> };
	type File = { kind: "file"; bytes: Uint8Array; readers: number; writer: boolean };
	const root: Dir = { kind: "dir", entries: new Map() };
	const fail = new Set<"truncate" | "getSize" | "read">();
	const counts = { opened: 0, closed: 0 };
	const hooks: { beforeHandle: ((name: string) => Promise<void>) | null } = { beforeHandle: null };
	const err = (name: string, why: string): DOMException => new DOMException(why, name);
	const held = (f: File): boolean => f.writer || f.readers > 0;

	const handleOf = (f: File, readOnly: boolean) => {
		let closed = false;
		const check = (op: "truncate" | "getSize" | "read"): void => {
			if (closed) throw err("InvalidStateError", "closed");
			if (fail.has(op)) throw err("InvalidStateError", `${op} failed`);
		};
		return {
			read(into: Uint8Array, { at }: { at: number }): number {
				check("read");
				const n = Math.max(0, Math.min(into.length, f.bytes.length - at));
				into.set(f.bytes.subarray(at, at + n));
				return n;
			},
			write(bytes: Uint8Array, { at }: { at: number }): number {
				if (readOnly) throw err("NoModificationAllowedError", "read-only");
				const next = new Uint8Array(Math.max(f.bytes.length, at + bytes.length));
				next.set(f.bytes);
				next.set(bytes, at);
				f.bytes = next;
				return bytes.length;
			},
			truncate(size: number): void {
				check("truncate");
				f.bytes = f.bytes.slice(0, size);
			},
			getSize(): number {
				check("getSize");
				return f.bytes.length;
			},
			flush(): void {},
			close(): void {
				if (closed) return;
				closed = true;
				counts.closed++;
				if (readOnly) f.readers--;
				else f.writer = false;
			},
		};
	};

	const dirHandle = (d: Dir) => ({
		async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
			let e = d.entries.get(name);
			if (!e && opts?.create) d.entries.set(name, (e = { kind: "dir", entries: new Map() }));
			if (!e) throw err("NotFoundError", name);
			if (e.kind !== "dir") throw err("TypeMismatchError", name);
			return dirHandle(e);
		},
		async getFileHandle(name: string, opts?: { create?: boolean }) {
			let e = d.entries.get(name);
			if (!e && opts?.create)
				d.entries.set(name, (e = { kind: "file", bytes: new Uint8Array(0), readers: 0, writer: false }));
			if (!e) throw err("NotFoundError", name);
			if (e.kind !== "file") throw err("TypeMismatchError", name);
			const f = e;
			return {
				async createSyncAccessHandle(o?: { mode?: "readwrite" | "read-only" }) {
					await hooks.beforeHandle?.(name);
					const readOnly = shared && o?.mode === "read-only";
					if (f.writer || (!readOnly && held(f))) throw err("NoModificationAllowedError", `${name} is held`);
					if (!d.entries.has(name)) throw err("NotFoundError", name);
					if (readOnly) f.readers++;
					else f.writer = true;
					counts.opened++;
					return handleOf(f, readOnly);
				},
			};
		},
		async removeEntry(name: string) {
			const e = d.entries.get(name);
			if (!e) throw err("NotFoundError", name);
			if (e.kind === "file" && held(e)) throw err("NoModificationAllowedError", `${name} is held`);
			d.entries.delete(name);
		},
		async *keys() {
			yield* d.entries.keys();
		},
	});

	/** The folder at `path` (names joined by "/"), null when there is none. */
	const folder = (path: string): Dir | null => {
		let d: Dir = root;
		for (const name of path.split("/")) {
			const e = d.entries.get(name);
			if (!e || e.kind !== "dir") return null;
			d = e;
		}
		return d;
	};

	return {
		fail,
		counts,
		hooks,
		/** The names of the files in the folder at `path`. */
		names: (path: string): string[] => [...(folder(path)?.entries.keys() ?? [])],
		/** The file `name` in the folder at `path`, as the handles see it. */
		file: (path: string, name: string): File | undefined => {
			const e = folder(path)?.entries.get(name);
			return e?.kind === "file" ? e : undefined;
		},
		/** Make it the worker's file system: `navigator.storage` and synchronous access handles. */
		install(): void {
			vi.stubGlobal(
				"navigator",
				Object.assign(Object.create(navigator) as object, {
					storage: { getDirectory: async () => dirHandle(root) },
				}),
			);
			vi.stubGlobal("FileSystemSyncAccessHandle", class {});
		},
	};
};
