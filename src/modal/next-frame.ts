/** What a frame needs of a window (the one the element is in: it may be a popout). */
export type FrameWindow = Pick<Window, "requestAnimationFrame" | "cancelAnimationFrame">;

/**
 * One callback in a window's next animation frame, however often it is asked for before then: at most one
 * frame waits. Asked for while it runs, it runs again in the frame after.
 */
export class NextFrame {
	private id: number | null = null;

	constructor(
		private readonly win: FrameWindow,
		private readonly run: () => void,
	) {}

	get pending(): boolean {
		return this.id !== null;
	}

	request(): void {
		if (this.id !== null) return;
		this.id = this.win.requestAnimationFrame(() => {
			this.id = null;
			this.run();
		});
	}

	cancel(): void {
		if (this.id === null) return;
		this.win.cancelAnimationFrame(this.id);
		this.id = null;
	}
}
