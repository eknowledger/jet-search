import { DictWriter } from "../../src/files/engine/dict";
import { run, type UnitKeys, unitKeySteps } from "../../src/files/engine/steps";

/** Strings as `UnitKeys`, at once. */
export const unitKeys = (strings: readonly string[]): UnitKeys => run(unitKeySteps(strings, Number.MAX_SAFE_INTEGER));

/** A writer's next term given as a string. */
export const addTerm = (w: DictWriter, term: string, df: number, postingBytes: number): void => {
	const { units } = unitKeys([term]);
	w.addUnits(units, 0, term.length, df, postingBytes);
};
