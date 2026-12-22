import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// @ts-expect-error The script is plain JavaScript, run by the build too.
import { whatsNewModuleAt } from "./scripts/whats-new-data.mjs";
import { budget } from "./test/budget.mts";

export default defineConfig({
	// What's new's text, made from CHANGELOG.md as the build makes it (esbuild.config.mjs).
	plugins: [
		{
			name: "whats-new",
			resolveId: (id: string) => (id === "whats-new:data" ? "\0whats-new:data" : null),
			load: (id: string) =>
				id === "\0whats-new:data"
					? (whatsNewModuleAt(fileURLToPath(new URL(".", import.meta.url))) as string)
					: null,
		},
	],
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
