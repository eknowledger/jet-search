// Bundles one of the engine benchmarks (bench/run.spec.ts, bench/mem.spec.ts, bench/order.spec.ts, bench/diag.spec.ts, bench/explain.spec.ts, bench/files.spec.ts, bench/files-worker.spec.ts, bench/files-list.spec.ts, bench/reader.spec.ts or bench/choices.spec.ts) and runs it with the arguments that follow.
//   node scripts/bench.mjs run|mem|order|diag|explain|files|files-worker|files-list|reader|choices [arguments]
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [which, ...args] = process.argv.slice(2);
const BENCHES = ["run", "mem", "order", "diag", "explain", "files", "files-worker", "files-list", "reader", "choices"];
if (!BENCHES.includes(which)) {
	console.error(`usage: node scripts/bench.mjs ${BENCHES.join("|")} [arguments]`);
	process.exit(2);
}
const outfile = join(root, "bench/.out", `${which}.mjs`);
mkdirSync(dirname(outfile), { recursive: true });
await build({
	entryPoints: [join(root, "bench", `${which}.spec.ts`)],
	bundle: true,
	platform: "node",
	format: "esm",
	packages: "external",
	outfile,
	logLevel: "warning",
});
process.exit(
	spawnSync(
		process.execPath,
		["--expose-gc", ...(which.startsWith("files") ? ["--max-old-space-size=16000"] : []), outfile, ...args],
		{ stdio: "inherit" },
	).status ?? 1,
);
