/**
 * A scope as Jet writes it in the search's text, pure: `in:` and its own name, in quotes when the name holds a
 * space, a quote, a bracket or a colon (a quote in a name is dropped), or when `closed` says the words after it must
 * not be read as part of it. `shared`: another scope has its name, so it is written `"Name Kind"`, which names this
 * one alone. The box reads it back as that scope.
 */
export const scopeText = (s: { name: string; kind: string }, shared = false, closed = false): string => {
	const name = (shared && s.kind ? `${s.name} ${s.kind}` : s.name).replace(/"/gu, "").trim();
	return closed || /[\s():]/u.test(name) ? `in:"${name}"` : `in:${name}`;
};
