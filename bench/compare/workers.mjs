// The window's workers and the JavaScript heap of each (after a garbage collection in each), for the memory
// figures: which worker holds what. Connects to the page beside the main client (CMP_PORT).
const PORT = Number(process.env.CMP_PORT ?? 9346);

export const workerHeaps = async () => {
	const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
	const page = targets.find((t) => t.type === "page" && t.url.startsWith("app://obsidian.md"));
	const ws = new WebSocket(page.webSocketDebuggerUrl);
	await new Promise((resolve, reject) => {
		ws.onopen = resolve;
		ws.onerror = reject;
	});
	let id = 0;
	const pending = new Map();
	const attached = [];
	ws.onmessage = (event) => {
		const msg = JSON.parse(event.data);
		if (msg.method === "Target.attachedToTarget") attached.push(msg.params);
		const waiter = pending.get(msg.id);
		if (!waiter) return;
		pending.delete(msg.id);
		waiter(msg.result ?? null);
	};
	const send = (method, params = {}, sessionId) =>
		new Promise((resolve) => {
			const mid = ++id;
			pending.set(mid, resolve);
			ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
		});
	await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
	await new Promise((r) => setTimeout(r, 1000));
	const out = [];
	for (const a of attached) {
		if (a.targetInfo.type !== "worker") continue;
		await send("HeapProfiler.collectGarbage", {}, a.sessionId);
		const h = await send("Runtime.getHeapUsage", {}, a.sessionId);
		out.push({
			name: a.targetInfo.title || a.targetInfo.url.slice(0, 40),
			heapMB: h ? h.usedSize / 1048576 : null,
		});
	}
	await send("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true });
	ws.close();
	return out;
};
