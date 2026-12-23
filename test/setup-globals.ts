// Obsidian gives every window the globals `activeDocument` and `activeWindow`; the test document stands in.
Object.defineProperty(globalThis, "activeDocument", { configurable: true, get: () => document });

// A browser queues `selectionchange` as a task; happy-dom sends it at once, inside the call that moved the
// selection. The search box's editor sets the selection while it draws, and must not hear that inside its own
// update, so it comes a task later here, as in a browser. (Tests run in Node have no document.)
if (typeof document !== "undefined") {
	const send = document.dispatchEvent.bind(document);
	// happy-dom's own dispatch calls this again on its way through the document: those pass.
	const later = new WeakSet<Event>();
	document.dispatchEvent = (e: Event): boolean => {
		if (e.type !== "selectionchange" || later.has(e)) return send(e);
		later.add(e);
		setTimeout(() => send(e), 0);
		return true;
	};
}
