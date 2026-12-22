/** A changelog sentence into `el`: text, with `code` between backticks as code. Nothing is read as HTML. */
export const appendInline = (el: HTMLElement, text: string): void => {
	text.split("`").forEach((part, i) => {
		if (!part) return;
		if (i % 2) el.createEl("code", { text: part });
		else el.appendText(part);
	});
};
