import { vi } from "vitest";

/**
 * Tasks posted through a `MessageChannel`, run only when a test says so: `run()` delivers the messages posted
 * before it (those posted while they run wait for the next `run()`). A message sent to a closed port is
 * dropped. `restore()` gives the page its own `MessageChannel` back.
 */
export const fakeTasks = () => {
	const queue: (() => void)[] = [];
	let posted = 0;
	let channels = 0;
	class Port {
		onmessage: ((e: MessageEvent) => void) | null = null;
		other: Port | null = null;
		closed = false;
		postMessage(data: unknown): void {
			posted++;
			const to = this.other;
			queue.push(() => {
				if (to && !to.closed) to.onmessage?.(new MessageEvent("message", { data }));
			});
		}
		close(): void {
			this.closed = true;
		}
	}
	class FakeChannel {
		readonly port1 = new Port();
		readonly port2 = new Port();
		constructor() {
			channels++;
			this.port1.other = this.port2;
			this.port2.other = this.port1;
		}
	}
	vi.stubGlobal("MessageChannel", FakeChannel);
	return {
		/** Messages posted and not yet delivered (a cancelled one still counts until it is delivered). */
		pending: (): number => queue.length,
		/** Messages posted so far, delivered or not. */
		posted: (): number => posted,
		/** Channels made so far. */
		channels: (): number => channels,
		run(): void {
			for (const f of queue.splice(0)) f();
		},
		restore(): void {
			vi.unstubAllGlobals();
		},
	};
};
