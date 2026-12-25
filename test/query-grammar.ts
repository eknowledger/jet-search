/**
 * The reader's grammar as random searches (a fixed seed gives the same ones every run): words, phrases, joiners,
 * brackets, every filter kind, date forms and their misses, scopes, and pieces cut short.
 */
/** mulberry32: a small seeded generator, the same searches on every run. */
export const rng = (seed: number): (() => number) => {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

const WORDS = [
	"kitchen",
	"invoice",
	"tiles",
	"Budget",
	"to",
	"be",
	"not",
	"f(x)",
	"-draft",
	"?",
	"Ünïcode",
	"date",
	"in",
];
const JOINS = ["and", "or", "OR", "And"];
const PHRASES = ['"rock and roll"', '"floor tiles"', '"(not a group)"'];
const FILTERS = [
	"#home",
	"#cobalt",
	"#home,",
	"tag:home",
	"status:draft",
	"Status:Done",
	'status:"in progress"',
	"[status: in progress]",
	"links:[[Hazel notes]]",
	"has:link",
	"title:only",
	"kind:pdf",
	"ext:docx",
	"path:Projects/Walnut",
	"unknown:value",
	"10:30",
];
const DATES = [
	"2026",
	"2026-03",
	"2026-03-14",
	"today",
	"yesterday",
	"this week",
	"last month",
	"5w",
	"5 weeks",
	"a week",
	"past week",
	"past 5 weeks",
	"last 5 weeks",
	"before 2026-03",
	"after last week",
	"over 2025",
	"<2026",
	">2026-01",
	"over 3 months",
	"over 3 months ago",
	"before 3 months",
	"since 2026-01",
	"since 3 weeks",
	"up to 2026-03",
	"up to 3 months ago",
	"2026-01..2026-03",
	"2026-10..",
	"..2026-03",
	"between 2026-01 and 2026-03",
	"between 2026-01, 2026-03",
	// Months by name, as their chips say them, and cut short or with no year.
	"Jan 2026",
	"january 2026",
	"14 Mar 2026",
	"since Jan 2026",
	"up to Mar 2026",
	"Jan – Mar 2026",
	"14 Jan 2025 – 3 Mar 2026",
	"last month – today",
	">Jan 2026",
	"between 14 Jan 2025 and 3 Mar 2026",
	"march",
	"Jan –",
	"März 2026",
	// Near misses, plain misses, and dates cut short.
	"past 2024",
	"from 2024",
	"until 2024",
	"older than 3 months",
	"newer than 3 months",
	"in 2025",
	"lunch",
	"3",
	"before lunch",
	"over 3",
	"betw",
	"up",
	"up to",
	"past",
	"3 weeks ago",
	"from 3 weeks ago",
	"newer than 3 weeks ago",
	"in 2025",
	"",
];
const DATE_FORMS = (d: string, pick: <T>(xs: readonly T[]) => T): string =>
	pick([
		`edited:${d}`,
		`created:${d}`,
		`date ${pick(["after", "before", "over", "since", "past", "from"])} ${d}`,
		`date:${d}`,
		`date:${pick(["after", "before", "past", "up", "up to", "from", "until", "in"])} ${d}`,
		`${pick(["edited", "created", "date", "Date", "status"])}:${pick([" ", "  "])}${d}`,
		`date<${d}`,
		`date>${d}`,
	]);
/** Scopes as typed: `in:` and `@`, names anywhere, names cut short, quoted, beside brackets. */
export const SCOPE_TERMS = [
	"in:atlas",
	"@cob",
	'in:"Amber Studio"',
	"research and development",
	"cobalt",
	"Cobalt",
	"atlas",
	"amber studio",
	"in:zzz",
	"@",
	"in:nebula",
	'"cobalt"',
	"cobalt research",
	"@cobalt res",
	"@cobalt research",
	"photography",
	"in:photography",
	'in:"Photography Area"',
	'in:"Q3 (draft)"',
	"@7",
	"(cobalt",
	"atlas)",
];

/** `scopes`: how often a part is a scope's, besides the grammar's own share (none by default). */
export const search = (next: () => number, scopes = 0): string => {
	const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
	const parts: string[] = [];
	const n = 1 + Math.floor(next() * 9);
	for (let i = 0; i < n; i++) {
		const r = next();
		let p =
			scopes && next() < scopes
				? pick(SCOPE_TERMS)
				: r < 0.25
					? pick(WORDS)
					: r < 0.4
						? pick(JOINS)
						: r < 0.45
							? pick(PHRASES)
							: r < 0.62
								? pick(FILTERS)
								: r < 0.8
									? DATE_FORMS(pick(DATES), pick)
									: r < 0.9
										? pick(SCOPE_TERMS)
										: pick(["(", ")"]);
		// Brackets glued to a word's edge now and then: `(#home`, `cobalt)`.
		if (next() < 0.1) p = `(${p}`;
		if (next() < 0.1) p = `${p})`;
		parts.push(p);
	}
	// A quote left open at the end, now and then, after `in:` too.
	if (next() < 0.05) parts.push(next() < 0.5 ? '"open quote' : 'in:"Cobalt Re');
	return parts.join(" ");
};
