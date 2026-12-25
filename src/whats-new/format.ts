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

/**
 * A page's written text into `el` (its lead and its points): `code` between backticks as code, and **bold**
 * between double stars as bold, outside code. A mark with no partner is text. Nothing is read as HTML.
 */
export const appendRich = (el: HTMLElement, text: string): void => {
	const parts = text.split("`");
	const open = parts.length % 2 === 0 ? parts.splice(-2, 2).join("`") : "";
	const words = (s: string): void => {
		const bits = s.split("**");
		const loose = bits.length % 2 === 0 ? bits.splice(-2, 2).join("**") : "";
		bits.forEach((b, i) => {
			if (!b) return;
			if (i % 2) el.createEl("strong", { cls: "jet-wn-b", text: b });
			else el.appendText(b);
		});
		if (loose) el.appendText(loose);
	};
	parts.forEach((part, i) => {
		if (!part) return;
		if (i % 2) el.createEl("code", { text: part });
		else words(part);
	});
	if (open) words(open);
};
