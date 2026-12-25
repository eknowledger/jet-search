/**
 * A still's parts you can point at: a numbered dot on each, at the corner of its box. Pointing at a dot, or
 * giving it the keys, dims the rest of the still and says what the part is in a label beside it; a click (a tap)
 * keeps it so until the next click. Any still with parts gets this from its data alone: the dots, the light and
 * the label are placed by the boxes, as fractions of the still, in CSS. Nothing is read from the page and
 * nothing runs before a dot is pointed at.
 */
import { appendInline } from "./format";
import type { Part } from "./notes";

/** With less room than this (a share of the still) on both sides of a box, its label goes inside it, at its top. */
const ROOM = 0.25;

const pct = (x: number): string => `${(x * 100).toFixed(2)}%`;

/** The dots, the light and the label over `frame`, which holds the still at its own ratio. */
export const drawParts = (frame: HTMLElement, parts: readonly Part[]): void => {
	if (!parts.length) return;
	frame.addClass("has-parts");
	const spot = frame.createDiv({ cls: "jet-wn-spot", attr: { "aria-hidden": "true" } });
	const label = frame.createDiv({ cls: "jet-wn-plab", attr: { "aria-hidden": "true" } });
	const dots: HTMLButtonElement[] = [];
	let kept: number | null = null;
	const show = (i: number | null): void => {
		frame.toggleClass("is-spot", i !== null);
		dots.forEach((d, j) => d.toggleClass("is-on", j === i));
		const p = i === null ? undefined : parts[i];
		if (!p) return;
		const [l, t, w, h] = p.box;
		spot.setCssProps({ "--l": pct(l), "--t": pct(t), "--w": pct(w), "--h": pct(h) });
		label.empty();
		label.createEl("b", { cls: "jet-wn-pn", text: p.part });
		appendInline(label.createSpan({ cls: "jet-wn-pw" }), p.what);
		// On the side with more room; inside the box when neither has enough (a box over most of the still).
		const under = 1 - (t + h);
		const inside = Math.max(t, under) < ROOM;
		const above = !inside && t > under;
		label.toggleClass("is-above", above);
		label.setCssProps({ "--x": pct(l), "--y": pct(inside || above ? t : t + h) });
	};
	parts.forEach((p, i) => {
		const [l, t] = p.box;
		const dot = frame.createEl("button", {
			cls: "jet-wn-dot",
			text: String(i + 1),
			attr: { "aria-label": `${i + 1}. ${p.part}: ${p.what.replace(/[`*]/g, "")}`, "data-k": `part${i}` },
		});
		dot.setCssProps({ "--x": pct(l), "--y": pct(t) });
		dot.addEventListener("pointerenter", () => show(i));
		dot.addEventListener("pointerleave", () => show(kept));
		dot.addEventListener("focus", () => show(i));
		dot.addEventListener("blur", () => show(kept));
		dot.addEventListener("click", () => {
			kept = kept === i ? null : i;
			show(kept ?? i);
		});
		dots.push(dot);
	});
	// A click on the still itself lets a kept part go.
	frame.addEventListener("click", (e) => {
		if ((e.target as HTMLElement).closest(".jet-wn-dot")) return;
		kept = null;
		show(null);
	});
};
