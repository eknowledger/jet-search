/**
 * Spreadsheet number formats (a subset): what a cell shows, so a search finds what the user sees
 * ("$1,234.50", "January 15, 2024", "25.6%"). Shared by the xlsx and xls readers.
 */

const BUILTIN: Record<number, string> = {
	1: "0",
	2: "0.00",
	3: "#,##0",
	4: "#,##0.00",
	9: "0%",
	10: "0.00%",
	14: "m/d/yyyy",
	15: "d-mmm-yy",
	16: "d-mmm",
	17: "mmm-yy",
	18: "h:mm AM/PM",
	19: "h:mm:ss AM/PM",
	20: "h:mm",
	21: "h:mm:ss",
	22: "m/d/yyyy h:mm",
	37: "#,##0 ;(#,##0)",
	38: "#,##0 ;(#,##0)",
	39: "#,##0.00;(#,##0.00)",
	40: "#,##0.00;(#,##0.00)",
	45: "mm:ss",
	46: "h:mm:ss",
	47: "mm:ss.0",
	49: "@",
};
const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const builtinFormat = (id: number): string | undefined => BUILTIN[id];

/** Built-in format ids that are dates or times. */
export const BUILTIN_DATE = new Set([
	14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56,
	57, 58,
]);

/** Excel allows 255 characters in a number format; longer codes are damage and are not interpreted. */
const MAX_CODE = 255;

export const isDateFmt = (code: string): boolean => {
	if (code.length > MAX_CODE) return false;
	const c = code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "");
	return /[ymdhs]/i.test(c) && !/^(general|0|#)/i.test(c.trim());
};

/** A date serial as an ISO date ("2024-01-15") or date and time ("2024-01-15 09:30"); null when out of range. */
export const serialToIso = (v: number, d1904: boolean): string | null => {
	if (!(v >= 0) || v > 2958465) return null;
	const ms = Math.round((v - (d1904 ? 24107 : v >= 61 ? 25569 : 25568)) * 864e5);
	const d = new Date(ms);
	if (Number.isNaN(d.getTime())) return null;
	const iso = d.toISOString();
	return v % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 16).replace("T", " ");
};

const p2 = (n: number): string => (n < 10 ? "0" : "") + String(n);

const sections = (code: string): string[] => {
	const o: string[] = [];
	let cur = "";
	let q = false;
	for (let i = 0; i < code.length; i++) {
		const c = code[i]!;
		if (c === '"') q = !q;
		if (c === ";" && !q) {
			o.push(cur);
			cur = "";
		} else cur += c;
	}
	o.push(cur);
	return o;
};

/** A section reduced to format tokens; literal characters carry a U+E001 prefix (a private-use mark). */
const clean = (sec: string): string => {
	let o = "";
	let i = 0;
	while (i < sec.length) {
		const c = sec[i]!;
		if (c === '"') {
			const e = sec.indexOf('"', i + 1);
			const t = sec.slice(i + 1, e < 0 ? sec.length : e);
			o += [...t].map((x) => "\ue001" + x).join("");
			i = e < 0 ? sec.length : e + 1;
		} else if (c === "\\") {
			o += "\ue001" + (sec[i + 1] ?? "");
			i += 2;
		} else if (c === "_") {
			o += "\ue001 ";
			i += 2;
		} else if (c === "*") {
			i += 2;
		} else if (c === "[") {
			const e = sec.indexOf("]", i);
			const t = sec.slice(i + 1, e < 0 ? sec.length : e);
			i = e < 0 ? sec.length : e + 1;
			if (t[0] === "$") {
				const sym = t.slice(1).split("-")[0]!;
				o += [...sym].map((x) => "\ue001" + x).join("");
			} else if (/^h+$|^m+$|^s+$/i.test(t)) o += t[0] === "h" ? "h" : t[0];
		} else {
			o += c;
			i++;
		}
	}
	return o;
};

const LIT = /\ue001./g;
const isDateSec = (c: string): boolean =>
	/(^|[^\ue001])[ymdhs]/i.test(c.replace(LIT, "")) && !/[#0?]/.test(c.replace(LIT, "").replace(/\.0+/, ""));

const fmtDate = (c: string, serial: number, d1904: boolean): string | null => {
	if (!(serial >= 0) || serial > 2958465) return null;
	const ms = Math.round((serial - (d1904 ? 24107 : serial >= 61 ? 25569 : 25568)) * 864e5);
	const d = new Date(ms);
	if (Number.isNaN(d.getTime())) return null;
	const Y = d.getUTCFullYear();
	const M = d.getUTCMonth();
	const D = d.getUTCDate();
	const W = d.getUTCDay();
	const H = d.getUTCHours();
	const Mi = d.getUTCMinutes();
	const S = d.getUTCSeconds();
	const ampm = /AM\/PM|A\/P/i.test(c);
	const toks = c.match(/\ue001.|yyyy|yy|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|AM\/PM|A\/P|\.0+|./gi) ?? [];
	const month = MONTHS[M]!;
	const day = DAYS[W]!;
	let o = "";
	for (let k = 0; k < toks.length; k++) {
		const t = toks[k]!;
		const l = t.toLowerCase();
		if (t[0] === "\ue001") o += t.slice(1);
		else if (l === "yyyy") o += String(Y);
		else if (l === "yy") o += p2(Y % 100);
		else if (l === "mmmmm") o += month[0];
		else if (l === "mmmm") o += month;
		else if (l === "mmm") o += month.slice(0, 3);
		else if (l === "mm" || l === "m") {
			// minutes when next to hours or seconds, else the month
			let min = false;
			for (let j = k - 1; j >= 0; j--) {
				const tj = toks[j]!;
				if (tj[0] === "\ue001" || /^[:\s]$/.test(tj)) continue;
				min = /^h/i.test(tj);
				break;
			}
			if (!min)
				for (let j = k + 1; j < toks.length; j++) {
					const tj = toks[j]!;
					if (tj[0] === "\ue001" || /^[:\s]$/.test(tj)) continue;
					min = /^s/i.test(tj);
					break;
				}
			o += min ? (l === "mm" ? p2(Mi) : String(Mi)) : l === "mm" ? p2(M + 1) : String(M + 1);
		} else if (l === "dddd") o += day;
		else if (l === "ddd") o += day.slice(0, 3);
		else if (l === "dd") o += p2(D);
		else if (l === "d") o += String(D);
		else if (l === "hh") o += p2(ampm ? H % 12 || 12 : H);
		else if (l === "h") o += String(ampm ? H % 12 || 12 : H);
		else if (l === "ss") o += p2(S);
		else if (l === "s") o += String(S);
		else if (l === "am/pm" || l === "a/p") o += H < 12 ? (l === "a/p" ? "A" : "AM") : l === "a/p" ? "P" : "PM";
		else o += t;
	}
	return o;
};

const PH = /[#0?][#0?,]*(?:\.[#0?]*)?/;

const fmtNumber = (c: string, value: number, negSign: boolean): string | null => {
	if (/E[+-]/i.test(c)) return null;
	let val = value;
	const pct = (c.match(/%/g) ?? []).length;
	if (pct) val *= Math.pow(100, pct);
	const m = PH.exec(c.replace(LIT, "\ue002\ue002"));
	if (!m) return null;
	const ph = m[0];
	const dot = ph.indexOf(".");
	const ip = dot < 0 ? ph : ph.slice(0, dot);
	const fp = dot < 0 ? "" : ph.slice(dot + 1);
	const thousands = ip.indexOf(",") >= 0;
	const minInt = (ip.match(/0/g) ?? []).length;
	const dec = fp.length;
	const minDec = (fp.match(/0/g) ?? []).length;
	const s = Math.abs(val).toFixed(Math.min(dec, 20));
	const dp = s.indexOf(".");
	let i = dp < 0 ? s : s.slice(0, dp);
	let f = dp < 0 ? "" : s.slice(dp + 1);
	while (f.length > minDec && f.endsWith("0")) f = f.slice(0, -1);
	if (i === "0" && minInt === 0 && !f) i = "";
	else while (i.length < minInt) i = "0" + i;
	if (thousands) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	const body = i + (f ? "." + f : "") + (dec > 0 && !f && /^\.$/.test(fp) ? "." : "");
	// splice into the original, literals restored
	const raw = c.replace(/\ue001(.)/g, (_m, x: string) =>
		x === "#" || x === "0" || x === "?" || x === "," || x === "." || x === "%" ? "\ue003" + x : x,
	);
	const m2 = PH.exec(raw);
	if (!m2) return null;
	const out = raw.slice(0, m2.index) + body + raw.slice(m2.index + m2[0].length);
	return (negSign ? "-" : "") + out.replace(/\ue003/g, "");
};

/** The text a cell with this format code shows for `v`; null for General and text formats. */
export const formatCell = (code: string | undefined, v: number, d1904: boolean): string | null => {
	if (!code || code.length > MAX_CODE || /^general$/i.test(code) || !Number.isFinite(v)) return null; // an empty cell has no number to show
	const secs = sections(code);
	let sec = secs[0]!;
	let val = v;
	if (v < 0 && secs.length > 1) {
		sec = secs[1]!;
		val = -v;
	} else if (v === 0 && secs.length > 2) sec = secs[2]!;
	const c = clean(sec);
	if (c.indexOf("@") >= 0 && !/[#0]/.test(c)) return null;
	if (isDateSec(c)) return fmtDate(c, v, d1904);
	return fmtNumber(c, val, v < 0 && secs.length === 1);
};
