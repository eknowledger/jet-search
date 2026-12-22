/**
 * A changelog sentence into `el`: text, with `code` between backticks as code. A backtick with no partner
 * is text. Nothing is read as HTML.
 */
export const appendInline = (el: HTMLElement, text: string): void => {
	const parts = text.split("`");
	// An even count of parts means one backtick has no partner: the last code part is text, with its backtick.
	const open = parts.length % 2 === 0 ? parts.splice(-2, 2).join("`") : "";
	parts.forEach((part, i) => {
		if (!part) return;
		if (i % 2) el.createEl("code", { text: part });
		else el.appendText(part);
	});
	if (open) el.appendText(open);
};
