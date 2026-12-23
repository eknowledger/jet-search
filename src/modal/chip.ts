import { choiceLabel, type Filter, filterLabel } from "../filters/filter";

/**
 * A filter chip's words, as the box draws them: what it keeps (a muted head, the value in the accent), and
 * for an either-or chip each choice so, with a muted "or" between them. The chip's own frame and its × are
 * the caller's.
 */
export const fillChip = (c: HTMLElement, f: Filter): void => {
	if (f.kind === "either")
		f.choices.forEach((x, k) => {
			if (k) c.createSpan({ cls: "jet-for", text: "or" });
			const [h, v] = "filter" in x ? filterLabel(x.filter) : ["", "text" in x ? x.text : choiceLabel(x)];
			if (h) c.createSpan({ cls: "jet-fh", text: h });
			c.createSpan({ cls: "jet-fv", text: v });
		});
	else {
		const [head, value] = filterLabel(f);
		if (head) c.createSpan({ cls: "jet-fh", text: head });
		c.createSpan({ cls: "jet-fv", text: value });
	}
};

/** A chip's words in one line, as a screen reader hears it. */
export const chipText = (f: Filter): string =>
	f.kind === "either" ? f.choices.map(choiceLabel).join(" or ") : filterLabel(f).join(" ").trim();
