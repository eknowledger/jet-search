import { describe, expect, it } from "vitest";
// The DOM helpers Obsidian adds (appendText, createEl).
import "obsidian";
import { appendInline, appendRich } from "../src/whats-new/format";

const html = (text: string): string => {
	const el = document.createElement("p");
	appendInline(el, text);
	return el.innerHTML;
};

describe("What's new: a changelog sentence", () => {
	it("writes what is between backticks as code, and the rest as text", () => {
		expect(html("Type `garden plan` or `#home`.")).toBe("Type <code>garden plan</code> or <code>#home</code>.");
	});

	it("keeps a backtick with no partner as text", () => {
		expect(html("A lone ` stays")).toBe("A lone ` stays");
		expect(html("`a` then ` alone")).toBe("<code>a</code> then ` alone");
	});

	it("reads nothing as HTML", () => {
		expect(html("<b>not bold</b> and `<i>`")).toBe("&lt;b&gt;not bold&lt;/b&gt; and <code>&lt;i&gt;</code>");
	});
});

describe("What's new: a page's written text", () => {
	const rich = (text: string): string => {
		const el = document.createElement("li");
		appendRich(el, text);
		return el.innerHTML;
	};

	it("writes what is between double stars as bold, and what is between backticks as code", () => {
		expect(rich("**Tags:** `#garden` keeps notes with that tag.")).toBe(
			'<strong class="jet-wn-b">Tags:</strong> <code>#garden</code> keeps notes with that tag.',
		);
	});

	it("keeps stars inside code as they are, and stars with no partner as text", () => {
		expect(rich("**Bold** then `a**b` and a lone ** here")).toBe(
			'<strong class="jet-wn-b">Bold</strong> then <code>a**b</code> and a lone ** here',
		);
	});

	it("reads nothing as HTML", () => {
		expect(rich("**<i>x</i>** `<b>`")).toBe(
			'<strong class="jet-wn-b">&lt;i&gt;x&lt;/i&gt;</strong> <code>&lt;b&gt;</code>',
		);
	});
});
