import { describe, expect, it } from "vitest";
import { normalize } from "../src/engine/analyzer";
import { STEM_LANGUAGES, STEMMERS, stemmable, type StemLanguage } from "../src/engine/stem";
import { stemArabic } from "../src/engine/stem/arabic";
import * as englishSpellings from "../src/engine/stem/english";
import { englishForm } from "../src/engine/stem/english";
import { budget } from "./budget";

/** A seeded random generator (mulberry32), so failures repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** The stem of a word as it reaches the stemmer: normalized by the analyzer first (accents removed). */
const stem = (lang: StemLanguage, word: string): string => STEMMERS[lang](normalize(word));
const stems = (lang: StemLanguage, words: readonly string[]): string[] => words.map((w) => stem(lang, w));

/** Asserts that all `words` share one stem in `lang`. */
const sameStem = (lang: StemLanguage, words: readonly string[]): void => {
	const got = stems(lang, words);
	expect(new Set(got).size, `${words.join(", ")} → ${got.join(", ")}`).toBe(1);
};

/** Asserts that `a` and `b` get different stems in `lang`. */
const differentStems = (lang: StemLanguage, a: string, b: string): void => {
	expect(stem(lang, a), `${a} vs ${b}`).not.toBe(stem(lang, b));
};

/**
 * Input → stem pairs from the published Snowball sample vocabularies and descriptions, written as
 * the words reach the stemmer (unaccented); each matches Snowball's own output for the word with its
 * accents, accents removed.
 */
const SNOWBALL: Partial<Record<StemLanguage, readonly (readonly [string, string])[]>> = {
	en: [
		["consign", "consign"],
		["consigned", "consign"],
		["consigning", "consign"],
		["consignment", "consign"],
		["consistency", "consist"],
		["consistently", "consist"],
		["consolation", "consol"],
		["consolatory", "consolatori"],
		["knackeries", "knackeri"],
		["knavery", "knaveri"],
		["kneeling", "kneel"],
		["generate", "generat"],
		["generously", "generous"],
		["communication", "communic"],
		["university", "universiti"],
		["pasted", "paste"],
		["skis", "ski"],
		["skies", "sky"],
		["news", "news"],
		["atlas", "atlas"],
		["dying", "die"],
		["herring", "herring"],
		["evening", "evening"],
		["proceed", "proceed"],
		["early", "earli"],
		["hopping", "hop"],
		["cries", "cri"],
		["ties", "tie"],
		["gas", "gas"],
		["gaps", "gap"],
	],
	fr: [
		["continuellement", "continuel"],
		["continuelle", "continuel"],
		["chevaux", "cheval"],
		["activite", "activ"],
		["nationalite", "national"],
		["importance", "import"],
		["parlaient", "parl"],
		["finissons", "fin"],
		["heureusement", "heureux"],
		["rapidement", "rapid"],
		["journaux", "journal"],
		["mangeaient", "mang"],
		["premiere", "premi"],
		["societe", "societ"],
		["jouer", "jou"],
		["croyiez", "croi"],
		["abondamment", "abond"],
		["evidemment", "evident"],
		["profondement", "profond"],
		["qualites", "qualit"],
		["logique", "logiqu"],
		["employe", "emploi"],
		["tapis", "tapis"],
		["gratuitement", "gratuit"],
	],
	de: [
		["aufeinanderfolgende", "aufeinanderfolg"],
		["aufeinanderfolgenden", "aufeinanderfolg"],
		["kategorien", "kategori"],
		["hauser", "haus"],
		["bedurfnissen", "bedurfnis"],
		["ackern", "ack"],
		["ackers", "ack"],
		["armes", "arm"],
		["derbsten", "derb"],
		["kindern", "kind"],
		["moglichkeiten", "moglich"],
		["freundlichkeit", "freundlich"],
		["lehrerin", "lehr"],
		["zeitungen", "zeitung"],
		["planeten", "planet"],
		["internet", "internet"],
		["systemen", "system"],
		["ergebnisse", "ergebnis"],
		["quelle", "quell"],
		["strasse", "strass"],
		["vertreter", "vertret"],
		["vertretung", "vertret"],
	],
	es: [
		["canciones", "cancion"],
		["naciones", "nacion"],
		["chicos", "chic"],
		["casas", "cas"],
		["hablando", "habl"],
		["hablaba", "habl"],
		["hablamos", "habl"],
		["hablo", "habl"],
		["comemos", "com"],
		["comida", "com"],
		["rapidamente", "rapid"],
		["necesarios", "necesari"],
		["propia", "propi"],
		["servicios", "servici"],
		["haciendola", "hac"],
		["informaciones", "inform"],
		["posibilidades", "posibil"],
		["organizacion", "organiz"],
		["turistas", "turist"],
		["felicidad", "felic"],
	],
	it: [
		["abbandonata", "abbandon"],
		["abbandonate", "abbandon"],
		["abbandonati", "abbandon"],
		["abbandonare", "abbandon"],
		["abbandono", "abband"],
		["citta", "citt"],
		["universita", "univers"],
		["attivita", "attiv"],
		["possibilita", "possibil"],
		["parlavano", "parl"],
		["crocchi", "crocc"],
		["crocchio", "crocc"],
		["guardandogli", "guard"],
		["divano", "divan"],
		["diva", "div"],
		["amiche", "amic"],
		["nazioni", "nazion"],
		["felicemente", "felic"],
	],
	pt: [
		["informacao", "inform"],
		["informacoes", "inform"],
		["livros", "livr"],
		["falando", "fal"],
		["falava", "fal"],
		["falou", "fal"],
		["brasileira", "brasileir"],
		["brasileiros", "brasileir"],
		["responsavel", "respons"],
		["responsaveis", "respons"],
		["cidades", "cidad"],
		["felicidade", "felic"],
		["rapidamente", "rapid"],
		["gatos", "gat"],
		["organizacao", "organiz"],
		["problemas", "problem"],
	],
	nl: [
		["lichamelijk", "licham"],
		["lichamelijke", "licham"],
		["lichamelijkheden", "licham"],
		["lichamen", "licham"],
		["lichtjes", "lichtjes"],
		["opglanzing", "opglanz"],
		["opglanzingen", "opglanz"],
		["opgroeiplaats", "opgroeiplat"],
		["ophaal", "ophal"],
		["ophalers", "ophaler"],
		["brood", "brod"],
		["huizen", "huiz"],
		["gelukkige", "gelukk"],
		["mogelijkheden", "mogelijk"],
		["kinderen", "kinder"],
		["vergaderingen", "vergader"],
	],
	sv: [
		["jakten", "jakt"],
		["jaktkarlar", "jaktkarl"],
		["jaktkarlarne", "jaktkarl"],
		["jaktkarlens", "jaktkarl"],
		["jalusierna", "jalusi"],
		["japanska", "japansk"],
		["jasminer", "jasmin"],
		["jemforelser", "jemfor"],
		["klockornas", "klock"],
		["klockarens", "klock"],
		["husen", "hus"],
		["valet", "val"],
		["flickan", "flickan"],
		["friskt", "frisk"],
		["universitetet", "universitet"],
	],
	ru: [
		["книга", "книг"],
		["книги", "книг"],
		["книгами", "книг"],
		["вагоне", "вагон"],
		["красивый", "красив"],
		["красивая", "красив"],
		["красивыми", "красив"],
		["важнейшими", "важн"],
		["важности", "важност"],
		["длинный", "длин"],
		["читать", "чита"],
		["читает", "чита"],
		["читали", "чита"],
		["прочитав", "прочита"],
		["делавшая", "дела"],
		["любить", "люб"],
		["стола", "стол"],
		["столица", "столиц"],
	],
	nb: [
		["huset", "hus"],
		["husene", "hus"],
		["bilen", "bil"],
		["bilene", "bil"],
		["bils", "bil"],
		["gutten", "gutt"],
		["jentene", "jent"],
		["hardt", "hard"],
		["vennlige", "venn"],
		["kjorte", "kjort"],
	],
	da: [
		["huse", "hus"],
		["husene", "hus"],
		["bilerne", "bil"],
		["pigerne", "pig"],
		["katten", "kat"],
		["friheden", "frihed"],
		["billed", "billed"],
		["hardt", "hard"],
	],
};

describe("Snowball sample vocabularies, unaccented", () => {
	for (const [lang, pairs] of Object.entries(SNOWBALL) as [StemLanguage, readonly (readonly [string, string])[]][])
		it(`${lang}: ${pairs.length} known stems`, () => {
			expect(pairs.map(([w]) => [w, STEMMERS[lang](w)])).toEqual(pairs.map(([w, s]) => [w, s]));
		});
});

describe("English (Porter2)", () => {
	it("joins plurals and verb forms", () => {
		sameStem("en", ["running", "runs", "run"]);
		sameStem("en", ["meetings", "meeting", "meet"]);
		sameStem("en", ["batteries", "battery"]);
		sameStem("en", ["connect", "connected", "connecting", "connection", "connections"]);
		sameStem("en", ["generate", "generates", "generated", "generating"]);
		sameStem("en", ["hopeful", "hopefulness", "hope"]);
	});

	it("keeps what Porter2 keeps apart", () => {
		// Porter2 does not join these (analyses → analys, analysis → analysi; runner keeps -er).
		expect(stems("en", ["analyses", "analysis", "analysed"])).toEqual(["analys", "analysi", "analys"]);
		expect(stems("en", ["runner", "run"])).toEqual(["runner", "run"]);
		// The R1 prefixes and exceptions: gener-, univers-, past, news, -ing words.
		expect(stems("en", ["general", "generic", "generous"])).toEqual(["general", "generic", "generous"]);
		expect(stems("en", ["universe", "universal", "university"])).toEqual(["univers", "universal", "universiti"]);
		differentStems("en", "past", "paste");
		differentStems("en", "news", "new");
		differentStems("en", "herring", "her");
	});
});

describe("English word forms in a search", () => {
	it("are the word's inflections, not other words sharing a Porter2 stem", () => {
		for (const [a, b] of [
			["meeting", "meetings"],
			["run", "running"],
			["battery", "batteries"],
			["generate", "generating"],
			["hope", "hopeful"],
			["study", "studying"],
			["stop", "stopped"],
		])
			expect(englishForm(a, b), `${a} ${b}`).toBe(true);
		for (const [a, b] of [
			["experience", "experiment"],
			["author", "authority"],
			["importance", "import"],
			["nations", "nationalism"],
			["petites", "petition"],
		])
			expect(englishForm(a, b), `${a} ${b}`).toBe(false);
	});
});

describe("British and American spellings", () => {
	it("give the other spelling of a word", () => {
		const { otherSpellings } = englishSpellings;
		expect(otherSpellings("colour")).toContain("color");
		expect(otherSpellings("color")).toContain("colour");
		expect(otherSpellings("favourite")).toContain("favorite");
		expect(otherSpellings("neighbourhood")).toContain("neighborhood");
		expect(otherSpellings("centre")).toContain("center");
		expect(otherSpellings("center")).toContain("centre");
		expect(otherSpellings("organise")).toContain("organize");
		expect(otherSpellings("organized")).toContain("organised");
		expect(otherSpellings("analyse")).toContain("analyze");
		expect(otherSpellings("travelled")).toContain("traveled");
		expect(otherSpellings("grey")).toContain("gray");
		expect(otherSpellings("chili")).toContain("chilli");
		expect(otherSpellings("four")).toEqual([]);
		expect(otherSpellings("your")).toEqual([]);
		expect(otherSpellings("flour")).toEqual([]);
		expect(otherSpellings("letter")).toEqual([]);
		expect(otherSpellings("metre")).toContain("meter");
	});
});

describe("French", () => {
	it("joins plural and feminine forms, -aux and adverbs", () => {
		sameStem("fr", ["bocaux", "bocal"]);
		sameStem("fr", ["chevaux", "cheval"]);
		sameStem("fr", ["continuellement", "continuel", "continuelle", "continuels"]);
		sameStem("fr", ["important", "importante", "importants", "importance"]);
		sameStem("fr", ["heureux", "heureuse", "heureuses", "heureusement"]);
	});

	it("matches accented suffixes without their accents", () => {
		sameStem("fr", ["activité", "activités", "active", "actives"]);
		sameStem("fr", ["parler", "parlé", "parlée", "parlées", "parlés", "parlait"]);
		sameStem("fr", ["première", "premières", "premier", "premiers"]);
		sameStem("fr", ["lumière", "lumières"]);
		sameStem("fr", ["idée", "idées"]);
		sameStem("fr", ["employé", "employés", "employer"]);
	});

	it("does not cut endings that only look like accented suffixes", () => {
		sameStem("fr", ["différent", "différente", "différents", "différence"]);
		expect(stem("fr", "différent")).toBe("different");
		sameStem("fr", ["résultat", "résultats"]);
		sameStem("fr", ["régime", "régimes"]);
		sameStem("fr", ["limite", "limites"]);
	});
});

describe("German", () => {
	it("joins plural and case forms", () => {
		sameStem("de", ["Häuser", "Häusern", "Haus", "Hause"]);
		sameStem("de", ["Kinder", "Kindern", "Kind"]);
		sameStem("de", ["Datenbank", "Datenbanken"]);
		sameStem("de", ["Lehrer", "Lehrerin", "Lehrerinnen"]);
		sameStem("de", ["Möglichkeit", "Möglichkeiten", "möglich"]);
	});

	it("reads ae, oe, ue as umlauts, but keeps a final ä + e ending", () => {
		sameStem("de", ["Haeuser", "Häuser", "Haus"]);
		sameStem("de", ["fuer", "für"]);
		sameStem("de", ["schoen", "schön"]);
		sameStem("de", ["Muenchen", "München"]);
		sameStem("de", ["Europäer", "Europäern", "Europaeer"]);
		expect(stem("de", "Quelle")).toBe("quell");
	});

	it("keeps the -et exceptions apart", () => {
		differentStems("de", "Internet", "interne");
		differentStems("de", "Planet", "Plan");
	});
});

describe("Spanish", () => {
	it("joins plural, gender and -ción forms", () => {
		sameStem("es", ["limones", "limón"]);
		sameStem("es", ["canciones", "canción"]);
		sameStem("es", ["chica", "chicas", "chico", "chicos"]);
		sameStem("es", ["necesaria", "necesarias", "necesario", "necesarios"]);
		sameStem("es", ["propia", "propio"]);
		sameStem("es", ["servicio", "servicios"]);
		sameStem("es", ["hablar", "hablando", "hablaba", "hablamos", "habló"]);
	});

	it("gives an unaccented imperfect one stem across persons", () => {
		sameStem("es", ["tenía", "tenías", "tenían", "teníamos"]);
		differentStems("es", "dosis", "dos");
	});
});

describe("Italian", () => {
	it("joins gender, number and verb forms", () => {
		sameStem("it", ["amico", "amici", "amica", "amiche"]);
		sameStem("it", ["gatto", "gatti", "gatta"]);
		sameStem("it", ["abbandonata", "abbandonate", "abbandonati", "abbandonato", "abbandonare"]);
		sameStem("it", ["attività", "attivo", "attiva"]);
	});

	it("does not read -ero, -era as accented futures", () => {
		sameStem("it", ["numero", "numeri"]);
		sameStem("it", ["sincera", "sincero", "sinceri"]);
		differentStems("it", "divano", "diva");
	});
});

describe("Portuguese", () => {
	it("joins plural, gender and -ção forms", () => {
		sameStem("pt", ["informação", "informações"]);
		sameStem("pt", ["brasileira", "brasileiro", "brasileiros"]);
		sameStem("pt", ["gato", "gatos", "gata", "gatas"]);
		sameStem("pt", ["responsável", "responsáveis"]);
		sameStem("pt", ["falar", "falando", "falava", "falou", "falamos"]);
	});

	it("does not read the present tense as an accented past", () => {
		sameStem("pt", ["preparamos", "preparar"]);
		sameStem("pt", ["consideramos", "considerar"]);
		differentStems("pt", "dezesseis", "dez");
	});
});

describe("Dutch", () => {
	it("joins plural and derived forms", () => {
		sameStem("nl", ["vergadering", "vergaderingen"]);
		sameStem("nl", ["boek", "boeken"]);
		sameStem("nl", ["maan", "manen"]);
		sameStem("nl", ["mogelijkheid", "mogelijkheden"]);
		sameStem("nl", ["lichamelijk", "lichamelijke", "lichamen"]);
	});
});

describe("Swedish", () => {
	it("joins plural and definite forms", () => {
		sameStem("sv", ["bil", "bilar", "bilen", "bilarna"]);
		sameStem("sv", ["dag", "dagar", "dagen", "dagarna"]);
		sameStem("sv", ["flickor", "flickorna"]);
	});

	it("reads -os and -ost after an öst-ending letter as -ös and -öst", () => {
		sameStem("sv", ["hopplös", "hopplöst", "hopplösa"]);
		sameStem("sv", ["nervös", "nervöst", "nervösa"]);
	});
});

describe("Arabic (light stemmer)", () => {
	it("joins a word with its article, conjunction and suffix forms", () => {
		sameStem("ar", ["مكتبة", "مكتب", "مكتبات", "المكتبة"]);
		sameStem("ar", ["كتاب", "والكتاب", "بالكتاب", "كالكتاب", "فالكتاب", "للكتاب", "كتابها"]);
		sameStem("ar", ["معلم", "معلمون", "معلمين", "معلمان", "معلمات"]);
		sameStem("ar", ["سيارة", "سيارات", "السيارات"]);
	});

	it("keeps at least two letters, three after wa-", () => {
		expect(stem("ar", "مكتبة")).toBe("مكتب");
		expect(stem("ar", "وكتب")).toBe("كتب");
		expect(stem("ar", "ولد")).toBe("ولد");
		expect(stem("ar", "هو")).toBe("هو");
	});

	it("leaves an ending that would leave three letters: it is likelier the word's own", () => {
		// لبنان is not لبن (milk) and a dual, عشرين (20) not عشر (10), ليمون not ليم, سمين not سم.
		for (const w of ["لبنان", "عشرين", "ليمون", "قانون", "ياسين", "سمين"]) expect(stem("ar", w)).toBe(normalize(w));
		// Persian words in Arabic letters: هفته (week) is not هفت (seven), خانه not خان, مهمان not مهم.
		for (const w of ["هفته", "خانه", "مهمان", "جوان", "بازی"]) expect(stem("ar", w)).toBe(normalize(w));
		// The plural markers ات and ها still go with three letters left.
		expect(stem("ar", "كتبها")).toBe("كتب");
	});

	it("takes the pronoun off a word (حقوقهم, بلادنا, كتابكم), and leaves a word of its own (درهم, فهم)", () => {
		sameStem("ar", ["حقوق", "حقوقهم", "حقوقنا", "حقوقكم"]);
		sameStem("ar", ["بلاد", "بلادهم"]);
		differentStems("ar", "درهم", "در");
		expect(stem("ar", "فهم")).toBe("فهم");
		expect(stem("ar", "كرونا")).toBe("كرونا");
		// A ة before a pronoun is written ت, and a plural in ات is the singular's ة.
		sameStem("ar", ["حياة", "حياتي", "حياتنا"]);
		sameStem("ar", ["مدينة", "مدينتنا", "مدينتهم"]);
		sameStem("ar", ["الحرية", "الحريات", "حريتها"]);
		sameStem("ar", ["كلمة", "كلمات"]);
		sameStem("ar", ["سيارة", "سيارات", "سياراتهم"]);
		expect(stem("ar", "بيتي")).toBe("بيتي");
	});

	it("keeps the tens apart from the units, and joins their two cases", () => {
		sameStem("ar", ["الأربعين", "أربعون", "أربعين"]);
		differentStems("ar", "الأربعين", "أربعة");
		differentStems("ar", "عشرون", "عشرة");
		sameStem("ar", ["ثمانون", "ثمانين"]);
	});

	it("joins Urdu singular, plural and oblique forms", () => {
		sameStem("ar", ["مراسلہ", "مراسلے", "مراسلوں"]);
		sameStem("ar", ["کتاب", "کتابیں"]);
	});

	it("keeps a leading و of a word known as typed", () => {
		expect(stemArabic(normalize("وزير"), true)).toBe(normalize("وزير"));
		expect(stem("ar", "وقال")).toBe("قال");
	});
});

describe("Russian", () => {
	it("joins case, number and gender forms", () => {
		sameStem("ru", ["книга", "книги", "книгу", "книгой", "книге", "книгами", "книгах"]);
		sameStem("ru", ["стол", "стола", "столу", "столом", "столе", "столы", "столов"]);
		sameStem("ru", ["красивый", "красивая", "красивое", "красивые", "красивого", "красивыми"]);
		sameStem("ru", ["читать", "читаю", "читает", "читали", "читала"]);
		sameStem("ru", ["Ёлка", "елка", "ёлки"]);
	});

	it("keeps й, and words that only look like forms of each other apart", () => {
		differentStems("ru", "война", "воина");
		differentStems("ru", "стол", "столица");
		differentStems("ru", "кот", "котёл");
		differentStems("ru", "мама", "мамонт");
	});
});

describe("Norwegian (Bokmål) and Danish", () => {
	it("join definite and plural forms", () => {
		sameStem("nb", ["bil", "bilen", "biler", "bilene"]);
		sameStem("nb", ["jente", "jenta", "jenter", "jentene"]);
		sameStem("nb", ["bok", "bøker", "bøkene"]);
		sameStem("da", ["hus", "huset", "huse", "husene"]);
		sameStem("da", ["pige", "pigen", "piger", "pigerne"]);
		sameStem("da", ["kat", "katten", "katte", "kattene"]);
	});

	it("keep words that only look like forms of each other apart", () => {
		differentStems("nb", "bil", "bilde");
		differentStems("nb", "hus", "huske");
		differentStems("da", "hus", "huske");
		differentStems("da", "bil", "billede");
	});
});

describe("Greek (light stemmer)", () => {
	it("joins case and number forms", () => {
		sameStem("el", ["Αθήνα", "Αθήνας"]);
		sameStem("el", ["χρήση", "χρήσης", "χρήσεις"]);
		sameStem("el", ["λόγος", "λόγου", "λόγο", "λόγοι", "λόγους"]);
		sameStem("el", ["δρόμος", "δρόμου", "δρόμοι", "δρόμων"]);
		sameStem("el", ["παιδί", "παιδιού", "παιδιά", "παιδιών"]);
		sameStem("el", ["βιβλίο", "βιβλίου", "βιβλία", "βιβλίων"]);
		sameStem("el", ["πρόγραμμα", "προγράμματα", "προγράμματος", "προγραμμάτων"]);
		sameStem("el", ["άντρας", "άντρα", "άντρες"]);
		sameStem("el", ["ήλιος", "ήλιου"]);
	});

	it("joins the persons of a verb", () => {
		sameStem("el", ["γράφω", "γράφεις", "γράφει", "γράφουμε", "γράφετε", "γράφουν"]);
	});

	it("keeps at least three letters, four outside the -ος nouns, so short words stay apart", () => {
		differentStems("el", "πόλη", "πόλος");
		differentStems("el", "λόγος", "λογή");
		differentStems("el", "γάμος", "γάμα");
		differentStems("el", "κράτος", "κρέας");
		expect(stem("el", "πόλη")).toBe("πολη");
		expect(stem("el", "και")).toBe("και");
	});
});

describe("Turkish (light stemmer)", () => {
	it("joins case, plural and possessive forms, with p, t, k softened before a vowel", () => {
		sameStem("tr", ["kitap", "kitaplar", "kitabı", "kitapta", "kitaptan", "kitabın", "kitaba", "kitapları"]);
		sameStem("tr", ["kitaplarından", "kitabında", "kitaplara"]);
		sameStem("tr", ["taşımacılık", "taşımacılığı", "taşımacılığın", "taşımacılıkta"]);
		sameStem("tr", ["araba", "arabalar", "arabayı", "arabada", "arabanın", "arabası"]);
		sameStem("tr", ["okul", "okullar", "okulda", "okuldan", "okulun"]);
		sameStem("tr", ["çocuk", "çocuğu", "çocuklar", "çocukta"]);
		sameStem("tr", ["ev", "ev"]);
	});

	it("keeps a word whose end only looks like an ending", () => {
		differentStems("tr", "kapı", "kap");
		differentStems("tr", "araba", "Arap");
		differentStems("tr", "çanta", "can");
		differentStems("tr", "fayda", "fay");
		differentStems("tr", "kalem", "kale");
		differentStems("tr", "dünya", "dün");
		differentStems("tr", "sevgi", "sevk");
		differentStems("tr", "kazanım", "kazan");
		differentStems("tr", "kitabe", "kitap");
		expect(stem("tr", "kapı")).toBe("kapi");
	});
});

describe("Polish and Czech (light stemmers)", () => {
	it("join case and number forms", () => {
		sameStem("pl", ["kolor", "kolory", "koloru", "kolorem", "kolorów", "kolorami", "kolorach", "kolorom"]);
		sameStem("pl", ["kobieta", "kobiety", "kobietę", "kobietą", "kobietami", "kobietach"]);
		sameStem("pl", ["system", "systemy", "systemu", "systemem", "systemów"]);
		sameStem("pl", ["problem", "problemy", "problemu", "problemem"]);
		sameStem("pl", ["zapach", "zapachy", "zapachu"]);
		sameStem("pl", ["dobry", "dobrego", "dobrym", "dobrych", "dobrymi"]);
		sameStem("cs", ["hrad", "hradu", "hrady", "hradech", "hradům"]);
		sameStem("cs", ["student", "studenta", "studentovi", "studentem", "studenti", "studentů"]);
		sameStem("cs", ["knihy", "knihu", "knihou", "knihami", "knihách"]);
		sameStem("cs", ["nového", "nových", "novými"]);
		sameStem("cs", ["systém", "systému", "systémy", "systémem"]);
		sameStem("cs", ["problém", "problému", "problémy"]);
	});

	it("keep short words and look-alikes apart", () => {
		differentStems("pl", "list", "lista");
		differentStems("pl", "kolor", "kolorowy");
		differentStems("pl", "kot", "kota");
		differentStems("pl", "kos", "kosa");
		differentStems("cs", "list", "lišta");
		differentStems("cs", "most", "mostek");
		differentStems("cs", "Praha", "práh");
		expect(stem("pl", "dom")).toBe("dom");
		expect(stem("cs", "žena")).toBe("zena");
	});
});

describe("Hebrew (light stemmer)", () => {
	it("joins a noun with its plural", () => {
		sameStem("he", ["ספר", "ספרים"]);
		sameStem("he", ["מחשב", "מחשבים"]);
		sameStem("he", ["ילד", "ילדים"]);
		sameStem("he", ["תלמיד", "תלמידים"]);
		sameStem("he", ["עבודה", "עבודות"]);
		sameStem("he", ["תמונה", "תמונות"]);
	});

	it("never cuts a word of three letters, and keeps look-alikes apart", () => {
		expect(stem("he", "מים")).toBe(normalize("מים"));
		expect(stem("he", "חיים")).toBe(normalize("חיים"));
		differentStems("he", "עשרים", "עשר");
		differentStems("he", "שישים", "שיש");
		differentStems("he", "מספריים", "מספר");
		differentStems("he", "כמות", "כמה");
		differentStems("he", "אחריות", "אחריה");
		differentStems("he", "התנהגות", "התנהגה");
	});
});

describe("stemmable", () => {
	it("applies Latin-script stemmers to Latin words and the Arabic one to Arabic words", () => {
		expect(stemmable("en", "running")).toBe(true);
		expect(stemmable("de", "strasse")).toBe(true);
		expect(stemmable("sv", "søren")).toBe(true);
		expect(stemmable("ar", "مكتبه")).toBe(true);
		expect(stemmable("en", "مكتبه")).toBe(false);
		expect(stemmable("ar", "running")).toBe(false);
		expect(stemmable("fr", "привет")).toBe(false);
		expect(stemmable("ru", "привет")).toBe(true);
		expect(stemmable("ru", "running")).toBe(false);
		expect(stemmable("el", "αθηνα")).toBe(true);
		expect(stemmable("el", "привет")).toBe(false);
		expect(stemmable("he", normalize("ספרים"))).toBe(true);
		expect(stemmable("he", "привет")).toBe(false);
		expect(stemmable("hi", normalize("किताबें"))).toBe(true);
		expect(stemmable("mr", normalize("शाळेत"))).toBe(true);
		expect(stemmable("hi", "привет")).toBe(false);
	});

	it("never applies to words with digits, CJK pairs or words under 3 characters", () => {
		expect(stemmable("en", "v2")).toBe(false);
		expect(stemmable("en", "release2026")).toBe(false);
		expect(stemmable("ar", "مكتب٣")).toBe(false);
		expect(stemmable("en", "语音")).toBe(false);
		expect(stemmable("en", "语音模")).toBe(false);
		expect(stemmable("en", "an")).toBe(false);
		expect(stemmable("ar", "هو")).toBe(false);
		expect(stemmable("en", "run")).toBe(true);
	});
});

/** Generated words: random letters plus one of each language's common endings. */
const ENDINGS: Record<StemLanguage, readonly string[]> = {
	en: ["", "s", "es", "ed", "ing", "ingly", "ly", "ness", "ational", "ement", "ies", "izer", "fulness", "ive"],
	fr: ["", "s", "es", "e", "ement", "ation", "ites", "euse", "aux", "issant", "erions", "aient", "ier"],
	de: ["", "e", "en", "ern", "es", "s", "est", "et", "ung", "heit", "lichkeit", "isch", "erinnen", "ln"],
	es: ["", "s", "os", "as", "es", "aciones", "amente", "idades", "ando", "ieron", "abais", "selos", "iendo"],
	it: ["", "i", "e", "o", "a", "azione", "amente", "ita", "ando", "erebbero", "iamo", "gliela", "ichi"],
	pt: ["", "s", "os", "as", "acao", "acoes", "amente", "idades", "ando", "ariamos", "issem", "eira", "ci"],
	nl: ["", "en", "e", "s", "heden", "heid", "ing", "ingen", "lijk", "baar", "ig", "tje", "se"],
	sv: ["", "a", "ar", "arna", "en", "et", "ets", "heterna", "lig", "els", "ost", "fullt", "ande"],
	ar: ["", "ها", "ان", "ات", "ون", "ين", "يه", "ه", "ي"],
	nb: ["", "a", "e", "en", "ene", "er", "et", "hetene", "s", "ert", "dt", "lig", "elov", "het"],
	da: ["", "e", "en", "ene", "er", "erne", "et", "hed", "hedens", "s", "gd", "lig", "elig", "lost"],
	el: ["", "οσ", "ου", "οι", "ων", "ουσ", "α", "ασ", "εσ", "ησ", "ιου", "ματα", "ουμε", "ονται"],
	tr: ["", "lar", "ler", "i", "in", "nin", "da", "ten", "ya", "imiz", "si", "lari", "ligi", "abi"],
	pl: ["", "a", "y", "u", "em", "ow", "ami", "ach", "om", "ego", "ych", "ymi", "owie", "iemu"],
	cs: ["", "a", "y", "u", "em", "ovi", "ami", "ech", "um", "eho", "ych", "ymi", "ou", "imu"],
	he: ["", "\u05d9\u05de", "ות", "ה", "\u05d9\u05d9\u05de", "י"],
	hi: ["", "ा", "े", "ों", "ें", "ियां", "ियों", "ाएं", "ाओं", "ुएं", "ी", "ि"],
	mr: ["", "ाचा", "ेत", "ेचा", "ांमध्ये", "ाला", "ावर", "ासाठी", "ाने", "ांना", "ेच्या", "ा"],
	ru: ["", "а", "ами", "ов", "ому", "ыми", "ейшими", "ость", "ившись", "ался", "ющий", "ает", "ить", "ии"],
};
const LATIN_LETTERS = "aeiouybcdfghjklmnprstvwxz";
/** The letters of the generated words of a language not written in Latin letters. */
const LETTERS: Partial<Record<StemLanguage, string>> = {
	ar: "ابتثجحخدذرزسشصضطظعغفقكلمنهوي",
	ru: "абвгдежзийклмнопрстуфхцчшщъыьэюя",
	el: "αβγδεζηθικλμνξοπρστυφχψω",
	he: "אבגדהוזחטיכלמנסעפצקרשת",
	hi: "कखगघचछजझटठडढणतथदधनपफबभमयरलवशसह",
	mr: "कखगघचछजझटठडढणतथदधनपफबभमयरलवशसहळ",
};
const ARABIC_PREFIXES = ["", "", "ال", "وال", "بال", "و", "لل"];

const generate = (lang: StemLanguage, count: number): string[] => {
	const r = rng(lang.charCodeAt(0) * 31 + lang.charCodeAt(1));
	const letters = LETTERS[lang] ?? LATIN_LETTERS;
	const endings = ENDINGS[lang];
	const out: string[] = [];
	for (let i = 0; i < count; i++) {
		let w = lang === "ar" ? (ARABIC_PREFIXES[Math.floor(r() * ARABIC_PREFIXES.length)] ?? "") : "";
		const n = 2 + Math.floor(r() * 8);
		for (let j = 0; j < n; j++) w += letters[Math.floor(r() * letters.length)] ?? "";
		out.push(w + (endings[Math.floor(r() * endings.length)] ?? ""));
	}
	return out;
};

describe("Hindi and Marathi (light stemmers)", () => {
	it("Hindi: joins plural and oblique forms", () => {
		sameStem("hi", ["लड़का", "लड़के", "लड़कों"]);
		sameStem("hi", ["लड़की", "लड़कियां", "लड़कियाँ", "लड़कियों"]);
		sameStem("hi", ["घर", "घरों"]);
		sameStem("hi", ["बात", "बातें", "बातों"]);
		sameStem("hi", ["किताब", "किताबें", "किताबों"]);
		sameStem("hi", ["भाषा", "भाषाएं", "भाषाओं"]);
		sameStem("hi", ["वस्तु", "वस्तुएं", "वस्तुओं"]);
		sameStem("hi", ["नदी", "नदियां", "नदियों"]);
	});

	it("Hindi: keeps the genders and look-alikes apart", () => {
		differentStems("hi", "लड़का", "लड़की");
		differentStems("hi", "काला", "काल");
		differentStems("hi", "पहला", "पहल");
		differentStems("hi", "कमरा", "कमर");
		differentStems("hi", "सितारा", "सितार");
		differentStems("hi", "कहानी", "कहा");
		differentStems("hi", "कविता", "कवि");
	});

	it("Marathi: joins a noun's forms before a postposition", () => {
		sameStem("mr", ["शाळा", "शाळेत", "शाळेचा", "शाळेला", "शाळांमध्ये", "शाळेसाठी"]);
		sameStem("mr", ["घराचा", "घराला", "घरावर", "घरासाठी", "घराची"]);
		sameStem("mr", ["रामाचा", "रामाला", "रामाने"]);
		sameStem("mr", ["भारताचा", "भारतात", "भारताला"]);
	});

	it("Marathi: keeps short words and look-alikes whole", () => {
		for (const w of ["साचा", "केला", "मला", "बंगला", "हात", "आयात", "चर्चा", "मसाला", "जनावर"])
			expect(stem("mr", w)).toBe(normalize(w));
	});
});

describe("languages", () => {
	it("offers every language with a stemmer", () => {
		expect([...STEM_LANGUAGES].sort()).toEqual(Object.keys(STEMMERS).sort());
	});
});

describe("performance and totality", () => {
	for (const lang of STEM_LANGUAGES)
		it(`${lang}: stems 50,000 generated words in under 0.5 s, each to a non-empty stem`, () => {
			const words = generate(lang, 50_000);
			const stemmer = STEMMERS[lang];
			const out: string[] = Array.from({ length: words.length });
			const start = performance.now();
			for (let i = 0; i < words.length; i++) out[i] = stemmer(words[i] as string);
			const ms = performance.now() - start;
			expect(ms).toBeLessThan(budget(500));
			expect(out.every((s) => s.length > 0)).toBe(true);
		});
});
