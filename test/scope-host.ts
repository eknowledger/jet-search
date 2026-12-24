/**
 * A window host with scopes in the box's text, for the window's tests: invented scopes read by the box's own reader,
 * a list that says where it ran, and what the window told the host (its footer hints, the closed search). Each
 * test can give its own scopes, modes and settings.
 */
import { App, type Scope } from "obsidian";
import type { Entry, HintState, ModalHost, ScopeView } from "../src/modal/jet-modal";
import { JetModal } from "../src/modal/jet-modal";
import { readerContext } from "../src/query/read";
import type { ScopeName } from "../src/query/scopes";
import { whereIds, type Where } from "../src/scopes/where";
import type { Filter } from "../src/filters/filter";

export const scope = (name: string, mode: ScopeName["mode"], extra: Partial<ScopeName> = {}): ScopeName => ({
	id: name.toLowerCase().replace(/ /g, "-"),
	name,
	aliases: [],
	kind: "",
	mode,
	...extra,
});

/** Cobalt on Auto, Atlas and Amber Studio offered, two scopes named Photography, Nebula after `in:` only. */
export const SCOPES: ScopeName[] = [
	scope("Cobalt", "auto", { kind: "Projects" }),
	scope("Atlas", "suggest", { kind: "Areas" }),
	scope("Amber Studio", "suggest"),
	scope("Health", "suggest"),
	scope("Photography", "suggest", { id: "photo-area", kind: "Area" }),
	scope("Photography", "suggest", { id: "photo-res", kind: "Resource" }),
	scope("Nebula", "in-only"),
];

const KEYS = new Set(["status", "type"]);

export const item = (path: string): Entry => ({
	type: "item",
	path,
	title: path,
	titleRanges: [],
	crumb: "",
	meta: "1h",
	icon: "file-text",
});

/** Where a list ran, short: `atlas`, `atlas|cobalt`, `all:atlas|cobalt`, or `everywhere`. */
export const whereText = (w: Where | undefined): string =>
	w === undefined ? "everywhere" : `${typeof w !== "string" && "all" in w ? "all:" : ""}${whereIds(w).join("|")}`;

export type ScopeHostOptions = {
	scopes?: ScopeName[];
	join?: "any" | "all";
	another?: "add" | "switch";
	/** What the list paints for each search (by default a header and one row). */
	paint?: (text: string, scope: Where | undefined, filters: readonly Filter[]) => Entry[];
	restore?: ModalHost["restore"];
	/** The line under the box: icons (the default), words, or none. */
	readout?: "icons" | "text" | "none";
};

export const scopeHost = (o: ScopeHostOptions = {}) => {
	const scopes = o.scopes ?? SCOPES;
	const ctx = readerContext({ known: (k) => KEYS.has(k.toLowerCase()), scopes, scopeJoin: o.join ?? "any" });
	const lists: Array<{ text: string; where: string; filters: readonly Filter[] }> = [];
	const hints: HintState[] = [];
	const closed: Array<{ text: string; opened: boolean; filters: string | undefined; scopes?: readonly string[] }> =
		[];
	const created: Array<[string, string | undefined]> = [];
	const edited: string[] = [];
	const settings: { another: "add" | "switch"; readout: "icons" | "text" | "none" } = {
		another: o.another ?? "add",
		readout: o.readout ?? "icons",
	};
	const views = (): ScopeView[] =>
		scopes.map((s) => ({ id: s.id, name: s.name, kind: s.kind, members: 10 + s.name.length }));
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (text, paint, where, filters = []) => {
			lists.push({ text, where: whereText(where), filters });
			paint(
				o.paint?.(text, where, filters) ?? [
					{ type: "header", label: "Results", count: 1 },
					item(`${whereText(where)}/${text.trim() || "recent"}.md`),
				],
			);
		},
		open: () => {},
		hints: (_t, state) => {
			hints.push(state ?? {});
			return [["↵", "Open"]];
		},
		closed: (text, opened, filters, ids) =>
			closed.push({ text, opened, filters, ...(ids?.length ? { scopes: ids } : {}) }),
		previewOn: () => false,
		setPreviewOn: () => {},
		create: (text, id) => created.push([text, id]),
		...(o.restore ? { restore: o.restore } : {}),
		scopes: {
			card: (id) => {
				const s = scopes.find((x) => x.id === id);
				return {
					name: s?.name ?? "",
					kind: s?.kind ?? "",
					mode: "Suggest",
					rules: [{ icon: "folder", text: `${s?.name ?? ""}/ and below`, count: 12 }],
					total: 12,
					aliases: [],
				};
			},
			edit: (id) => edited.push(id),
			another: () => settings.another,
		},
		filters: {
			find: () => [],
			values: () => [],
			tags: () => [],
			keys: () => [...KEYS].map((k) => [k, 3]),
			scopes: views,
			complete: () => null,
			fix: () => null,
			preview: () => [],
			known: (k) => KEYS.has(k.toLowerCase()),
			reader: () => ctx,
			readout: () => settings.readout,
		},
	};
	return { host, ctx, lists, hints, closed, created, edited, settings, views };
};

export const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []): boolean =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);

/** The window, open, with this host. */
export const opened = (host: ModalHost, initial = ""): JetModal => {
	const m = new JetModal(new App() as never, host, initial);
	m.open();
	return m;
};

/** The last list the window asked for. */
export const lastList = (lists: ReturnType<typeof scopeHost>["lists"]) => lists.at(-1);
