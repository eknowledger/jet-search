/** A file's size and the blocks it takes on disk, as the file system gives them. */
export type BlockStat = (fullPath: string) => Promise<{ size: number; blocks?: number }>;

/**
 * A file stored online only: iCloud Drive's "dataless" file on macOS has its size but no blocks on disk,
 * and any read of it, even of a few bytes, downloads all of it. Jet never reads one; it waits for sync.
 * No block count, or a stat that fails: taken as a file on this machine.
 */
export const onlineOnly = async (stat: BlockStat, fullPath: string): Promise<boolean> => {
	try {
		const s = await stat(fullPath);
		return s.size > 0 && s.blocks === 0;
	} catch {
		return false;
	}
};
