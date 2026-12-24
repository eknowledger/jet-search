import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { budget } from "./test/budget.mts";

export default defineConfig({
	resolve: {
		alias: [
			{ find: "obsidian", replacement: fileURLToPath(new URL("./test/obsidian-mock.ts", import.meta.url)) },
			{
				find: /^lazy-worker:.*$/,
				replacement: fileURLToPath(new URL("./test/lazy-worker-stub.ts", import.meta.url)),
			},
		],
	},
	test: {
		// Only test/. The benchmark scripts in bench/ are named *.spec.ts so Obsidian's directory scan, which
		// would hold them to the rules for plugin code, leaves them out; they must not be run as tests.
		include: ["test/**/*.test.ts"],
		environment: "happy-dom",
		// The box every window is given is destroyed after each test, as Jet's unload does.
		setupFiles: ["./test/setup-globals.ts", "./test/setup-box.ts"],
		// A CI runner is several times slower: a test gets as much more time there as its budgets do.
		testTimeout: budget(5_000),
	},
});
