import type { GpuProbe } from "./gpu-probe";
import type { LangPlan } from "./langs";
import { inSet, type PackSet } from "./packs";
import { packsFor, route, routePacks } from "./route";

/**
 * Which set of PP-OCR packs a machine reads with, and which it is offered (packs.ts says what the sets are).
 * Half precision runs on WebGPU only where the GPU has `shader-f16`: elsewhere its sessions open, but every
 * shader is invalid and runs read no text, without an error. On the CPU it reads as it should, only slower.
 */

/** Whether WebGPU runs the half-precision models here (null: the check did not answer). */
const runsF16 = (gpu: GpuProbe | null): boolean => !!gpu?.webgpu && gpu.f16;

/** The packs the vault's pages and pictures are read with, in a set. */
export const setPacks = (plan: LangPlan, set: PackSet): string[] => [
	...new Set([...routePacks(route("pdf-page", plan), set), ...routePacks(route("image", plan), set)]),
];

const installedWhole = (installed: ReadonlySet<string>, plan: LangPlan, set: PackSet): boolean =>
	setPacks(plan, set).every((p) => installed.has(p));

/**
 * The set the OCR worker reads with: half precision where WebGPU runs it, else full precision, else half
 * precision on the CPU, of the sets installed whole for the plan; null when neither is. Packs installed stay
 * in use: none is downloaded for a set the machine would rather have.
 */
export const runSet = (installed: ReadonlySet<string>, plan: LangPlan, gpu: GpuProbe | null): PackSet | null => {
	const f16 = installedWhole(installed, plan, "f16");
	if (f16 && runsF16(gpu)) return "f16";
	if (installedWhole(installed, plan, "f32")) return "f32";
	return f16 ? "f16" : null;
};

/**
 * The installed packs the OCR worker opens for the plan, and the set of their PP-OCR packs: those of the set it
 * reads with (with neither set whole, the full-precision packs there are). Others installed stay on disk.
 */
export const packsToOpen = (
	installed: ReadonlySet<string>,
	plan: LangPlan,
	gpu: GpuProbe | null,
): { set: PackSet; ids: string[] } => {
	const set = runSet(installed, plan, gpu) ?? "f32";
	return { set, ids: packsFor(plan, set).filter((id) => installed.has(id)) };
};

/**
 * The set to download packs of. Where WebGPU runs half precision: half precision, unless only full precision
 * is installed (its runtime pack), which a new language then adds to. Where it does not: full precision, also
 * when half precision is installed (a vault synced from another machine), which is read on the CPU meanwhile.
 * With no answer from the check, nothing is known of the GPU: the set of the runtime installed, half precision
 * only when it alone is, so no other set is downloaded on a guess.
 */
export const offerSet = (installed: ReadonlySet<string>, gpu: GpuProbe | null): PackSet => {
	const f32Only = installed.has("photo") && !installed.has(inSet("photo", "f16"));
	const f16Only = installed.has(inSet("photo", "f16")) && !installed.has("photo");
	if (gpu === null) return f16Only ? "f16" : "f32";
	if (runsF16(gpu)) return f32Only ? "f32" : "f16";
	return "f32";
};
