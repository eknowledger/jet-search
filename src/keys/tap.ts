/** The modifiers a tap can be of (`KeyboardEvent.key`). */
const MODIFIERS: ReadonlySet<string> = new Set(["Control", "Alt", "Shift", "Meta"]);

/**
 * One clean tap of a modifier: the key down then up on its own, quicker than `hold`, with no other key, no
 * other modifier and no click in between, and no key repeat. ⌃1 and ⌃-click are no tap. Pure: the plugin's
 * key watch feeds it the events it already reads for the double tap, and asks nothing else.
 */
export class OneTap {
	private down: string | null = null;
	private downAt = 0;
	private dirty = false;

	constructor(private readonly hold: () => number) {}

	keydown(key: string, repeat: boolean, now: number): void {
		if (!MODIFIERS.has(key)) {
			this.dirty = true;
			return;
		}
		if (repeat || (this.down !== null && this.down !== key)) {
			this.dirty = true;
			return;
		}
		if (this.down === null) {
			this.down = key;
			this.downAt = now;
			this.dirty = false;
		}
	}

	/** A key went up at `now`: the modifier it taps, or null when this is no tap. */
	keyup(key: string, now: number): string | null {
		if (key !== this.down) {
			if (MODIFIERS.has(key)) this.dirty = true;
			return null;
		}
		const clean = !this.dirty && now - this.downAt < this.hold();
		this.down = null;
		this.dirty = false;
		return clean ? key : null;
	}

	/** A mouse press while the key is down (⌃-click): no tap. */
	cancel(): void {
		this.dirty = true;
	}

	/** Forget any half tap (the window lost focus). */
	reset(): void {
		this.down = null;
		this.dirty = false;
	}
}
