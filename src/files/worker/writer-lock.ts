/** What of the Web Locks API the writer's lock uses. */
export type Locks = {
	request(name: string, opts: { ifAvailable?: boolean }, fn: (lock: unknown) => Promise<void> | void): Promise<void>;
};

/** A lock held until the worker ends (the browser lets go of it then). */
const forLife = (): Promise<void> => new Promise<void>(() => {});

/**
 * Whether this worker may write the vault's files index (one window per vault writes it): the worker that
 * gets the lock holds it for its life. One that only reads asks again and waits its turn, so it is not a
 * reader for good when the writer ends (its window closed, a reload, Files turned off and on): `writable`
 * is called once it holds the lock, and the worker then ends so that its window's next worker writes.
 * Without Web Locks, every window writes.
 */
export const writerLock = (locks: Locks | undefined, name: string, writable: () => void): Promise<boolean> => {
	if (!locks) return Promise.resolve(true);
	return new Promise((resolve) => {
		void locks.request(name, { ifAvailable: true }, (lock) => {
			resolve(!!lock);
			if (lock) return forLife();
			void locks.request(name, {}, () => {
				writable();
				return forLife();
			});
			return undefined;
		});
	});
};
