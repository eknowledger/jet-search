/**
 * The first lines of each worker: main.js carries the worker's code deflated (a third of its size, so
 * Obsidian reads and scans less at every start), and the worker inflates it here, on its own thread, then runs
 * it. All of it is synchronous, so the worker's own message handler is set before any message comes.
 * The build puts `self.__jetPacked = "<the deflated code, written by pack85>"` in front of this.
 */
import { inflateRaw } from "../readers/common/inflate";
import { unpack85 } from "./pack85";

type Scope = { __jetPacked?: string; importScripts(url: string): void };
const scope = self as unknown as Scope;
const packed = scope.__jetPacked ?? "";
delete scope.__jetPacked;
const source = new TextDecoder().decode(inflateRaw(unpack85(packed)));
const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
try {
	scope.importScripts(url);
} finally {
	URL.revokeObjectURL(url);
}
