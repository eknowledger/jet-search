// The search box is kept for the session and destroyed when Jet is turned off (`BoxKeeper.destroy`). A test is
// a session that ends without that: each box a test was given is destroyed the same way after it, so no timer
// of its editor (a focus change looks again 10 ms later) runs once the test's page is gone.
import { afterEach } from "vitest";

// A test file run without a page (`@vitest-environment node`) has no box, and the box's chips need a page to load.
if (typeof document !== "undefined") {
	const { BoxKeeper } = await import("../src/modal/search-box");
	const given = new Set<InstanceType<typeof BoxKeeper>>();
	const take = BoxKeeper.prototype.take;
	BoxKeeper.prototype.take = function (this: InstanceType<typeof BoxKeeper>, ...args: Parameters<typeof take>) {
		given.add(this);
		return take.apply(this, args);
	};
	afterEach(() => {
		for (const k of given) k.destroy();
		given.clear();
	});
}
