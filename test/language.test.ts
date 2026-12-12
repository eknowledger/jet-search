import { describe, expect, it } from "vitest";
import { tokenize } from "../src/engine/analyzer";
import { ALL_LANGUAGES, detectLanguages, languagesOf } from "../src/engine/language";
import { LANGUAGE_PROFILES } from "../src/engine/language-data";
import type { StemLanguage } from "../src/engine/stem";

/** Invented notes, one per language, and a few harder ones. */
const T: Record<string, string> = {
	en: "We moved the weekly planning meeting to Thursday because half of the team was travelling. Hazel will send the notes after the call, and the open questions about the budget are still waiting for an answer from finance.",
	tech: "The `fetchUserProfile` handler calls https://api.example.com/v2/users and caches the result in Redis for ten minutes. If the cache is empty we fall back to the database, which is slower but always has the data.\n```js\nconst profile = await cache.get(key);\nif (!profile) return db.load(id);\n```",
	fr: "Nous avons déplacé la réunion de planification à jeudi parce que la moitié de l'équipe était en voyage. Hazel enverra le compte rendu après l'appel, et les questions sur le budget attendent toujours une réponse.",
	es: "Hemos movido la reunión semanal al jueves porque la mitad del equipo estaba de viaje. Hazel enviará las notas después de la llamada y las preguntas sobre el presupuesto siguen sin respuesta.",
	pt: "Mudamos a reunião semanal para quinta-feira porque metade da equipe estava viajando. A Hazel vai enviar as notas depois da chamada, e as perguntas sobre o orçamento ainda não têm resposta.",
	ca: "Hem mogut la reunió setmanal a dijous perquè la meitat de l'equip estava de viatge. La Hazel enviarà les notes després de la trucada i les preguntes sobre el pressupost encara esperen resposta.",
	de: "Wir haben das wöchentliche Treffen auf Donnerstag verschoben, weil die Hälfte des Teams auf Reisen war. Hazel schickt die Notizen nach dem Anruf, und die Fragen zum Budget sind noch offen.",
	nl: "We hebben de wekelijkse vergadering naar donderdag verplaatst omdat de helft van het team op reis was. Hazel stuurt de notities na het gesprek en de vragen over het budget staan nog open.",
	ru: "Мы перенесли еженедельную встречу на четверг, потому что половина команды была в командировке. Хейзел пришлёт заметки после звонка, а вопросы о бюджете всё ещё ждут ответа.",
	bg: "Преместихме седмичната среща за четвъртък, защото половината от екипа беше в командировка. Хейзъл ще изпрати бележките след разговора, а въпросите за бюджета все още чакат отговор.",
	hi: "हमने साप्ताहिक बैठक को गुरुवार तक टाल दिया क्योंकि आधी टीम यात्रा पर थी। हेज़ल कॉल के बाद नोट्स भेजेगी और बजट के सवालों का जवाब अभी भी बाकी है।",
	mr: "आम्ही साप्ताहिक बैठक गुरुवारी हलवली कारण अर्धी टीम प्रवासात होती. हेझल कॉलनंतर नोंदी पाठवेल आणि बजेटबद्दलच्या प्रश्नांना अजून उत्तर मिळालेले नाही.",
	mixed: "Heard this on the radio while driving home, a line I want to keep for the novel:\n> A casa da minha avó ficava perto do mar. Todos os dias ela abria as janelas e cantava para os vizinhos que passavam na rua.\nCheck that it is not already the epigraph of every other book.",
	short: "Walnut kiosk",
	enar: "The Atlas launch notes are below, with the summary the Cairo team sent. ملخص الاجتماع: ناقشنا خطة الإطلاق والميزانية. We still need the final numbers before Friday, and the slides should be ready by then.",
};

/** A note's languages with word forms, as the index will hold them. */
const langs = (text: string): StemLanguage[] => {
	const counts = new Map<string, number>();
	for (const w of tokenize(text, { parts: true })) counts.set(w, (counts.get(w) ?? 0) + 1);
	return languagesOf(detectLanguages(counts));
};
const LATIN = new Set(["en", "fr", "de", "es", "it", "pt", "nl", "sv", "nb", "da", "tr", "pl", "cs"]);
const latin = (text: string): string[] => langs(text).filter((l) => LATIN.has(l));
/** Languages written in a script of their own: never narrowed. */
const OWN = ["ar", "el", "he"];

describe("language of a note", () => {
	it("tells each Latin-letter language with word forms apart", () => {
		for (const l of ["en", "fr", "es", "pt", "de", "nl"]) expect([l, latin(T[l] as string)]).toEqual([l, [l]]);
	});

	it("is not misled by code names and links in an English note", () => {
		expect(latin(T.tech as string)).toEqual(["en"]);
	});

	it("gives a note in a neighbour language without word forms none of its neighbours' (Catalan, Bulgarian)", () => {
		expect(latin(T.ca as string)).toEqual([]);
		expect(langs(T.bg as string)).not.toContain("ru");
		expect(langs(T.ru as string)).toContain("ru");
	});

	it("tells Hindi from Marathi", () => {
		const hi = langs(T.hi as string);
		const mr = langs(T.mr as string);
		expect([hi.includes("hi"), hi.includes("mr")]).toEqual([true, false]);
		expect([mr.includes("mr"), mr.includes("hi")]).toEqual([true, false]);
	});

	it("keeps a quoted language beside the note's own", () => {
		expect(latin(T.mixed as string)).toEqual(["en", "pt"]);
	});

	it("tells each script on its own: an English note with Arabic keeps both", () => {
		const got = langs(T.enar as string);
		expect(got).toContain("en");
		expect(got).toContain("ar");
		expect(got).not.toContain("fr");
	});

	it("leaves a note of code open, its few common words of no language", () => {
		const code = [
			"```js",
			'const target = view.current().file.day.toFormat("yyyy-MM-dd");',
			'const pages = view.pages(\'"Inbox" or "Projects"\').where(p => p.file.cday && p.file.cday.toFormat("yyyy-MM-dd") === target);',
			"for (const p of pages.sort(p => p.file.mtime, 'desc').limit(3)) view.paragraph(p.file.link);",
			"```",
		].join("\n");
		expect(latin(code)).toHaveLength(LATIN.size);
	});

	it("leaves every language open when a script has too few common words to tell", () => {
		const counts = new Map(tokenize(T.short as string).map((w) => [w, 1] as const));
		expect(detectLanguages(counts)).toBe(ALL_LANGUAGES);
		expect(detectLanguages([])).toBe(ALL_LANGUAGES);
		// Only the other scripts' languages without words stay open, and the scripts of their own always do.
		for (const l of OWN) expect(langs(T.fr as string)).toContain(l);
	});
});

describe("language profiles", () => {
	it("hold 200 letter triples and 100 words for each language", () => {
		for (const p of LANGUAGE_PROFILES) {
			expect([p.id, p.grams.length]).toEqual([p.id, 600]);
			expect([p.id, p.words.split("0").length]).toEqual([p.id, 100]);
		}
	});
});
