/** The doc worker's timers: on `self` (a worker has no window), their handles of no type in particular. */
export type Timers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };

/** The worker's timers, looked up at each use (a test's stand-in timers are then the ones used). */
export const timers = (): Timers => self;

/** Resolves after about `ms` (0: a macrotask, so messages waiting in the worker are handled first). */
export const wait = (ms: number): Promise<void> => new Promise((resolve) => timers().setTimeout(resolve, ms));
