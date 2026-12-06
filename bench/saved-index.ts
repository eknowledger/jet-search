import { readFileSync, writeFileSync } from "node:fs";
import type { SegmentBytes } from "../src/files/engine/segment";
import { run } from "../src/files/engine/steps";
import { upgradable, upgradeSteps } from "../src/files/engine/upgrade";

/**
 * A files index saved by the benches (`--save`): its buffer at `path`, its postings at `path.postings`.
 * One saved in an earlier layout (one file, the postings inside) is read as the worker upgrades it.
 */
const own = (b: Buffer): ArrayBuffer => new Uint8Array(b).buffer;

export const loadIndex = (path: string): SegmentBytes => {
	const head = own(readFileSync(path));
	if (upgradable(head)) return run(upgradeSteps(head));
	return { head, postings: new Uint8Array(own(readFileSync(`${path}.postings`))) };
};

export const saveIndex = (path: string, bytes: SegmentBytes): void => {
	writeFileSync(path, new Uint8Array(bytes.head));
	writeFileSync(`${path}.postings`, bytes.postings);
};
