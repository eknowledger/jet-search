/**
 * Open a web page in the browser. A link that is clicked is the one way every platform opens (and
 * Obsidian hands to the browser itself); window.open does nothing on desktop Obsidian.
 */
export const openLink = (url: string): void => {
	const a = activeDocument.body.createEl("a", { attr: { href: url, target: "_blank", rel: "noopener" } });
	a.click();
	a.remove();
};
