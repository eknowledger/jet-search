import { describe, expect, it } from "vitest";
import { hanFolds, normalize, noTypos, runPhrases, tokenize } from "../src/engine/analyzer";

const notes = (s: string): string[] => tokenize(s, { parts: true });

describe("tokenize", () => {
	it("cuts runs of letters and digits and lower-cases them", () => {
		expect(tokenize("garden-plan, v2 Orchid")).toEqual(["garden", "plan", "v2", "orchid"]);
	});

	it("drops one-letter words but keeps digits", () => {
		expect(tokenize("a 7 I x go")).toEqual(["7", "go"]);
	});

	it("removes accents only when needed, so résumé matches resume", () => {
		expect(tokenize("Café résumé ÉLAN")).toEqual(["cafe", "resume", "elan"]);
		expect(tokenize("Größe Straße")).toEqual(["grosse", "strasse"]);
		expect(tokenize("Ελληνικά ΚΑΦΕ")).toEqual(["ελληνικα", "καφε"]);
		expect(normalize("Ñandú")).toBe("nandu");
	});

	it("adds compound parts for notes, not for queries", () => {
		expect(notes("NebulaSDK Atlas2026 camelCase")).toEqual([
			"nebulasdk",
			"nebula",
			"sdk",
			"atlas2026",
			"atlas",
			"2026",
			"camelcase",
			"camel",
			"case",
		]);
		expect(tokenize("NebulaSDK")).toEqual(["nebulasdk"]);
	});

	it("keeps words in any script", () => {
		expect(tokenize("Привет мир")).toEqual(["привет", "мир"]);
		expect(tokenize("Γειά σου")).toEqual(["γεια", "σου"]);
	});

	it("folds Arabic marks and letter variants, and peels the article for notes", () => {
		expect(tokenize("مُحَمَّد")).toEqual(["محمد"]);
		expect(tokenize("أحمد")).toEqual(tokenize("احمد"));
		expect(notes("المشروع")).toEqual(["المشروع", "مشروع"]);
		expect(notes("والكتاب")).toEqual(["والكتاب", "كتاب"]);
	});

	it("cuts Chinese and Japanese into two-character pairs", () => {
		expect(tokenize("语音模型")).toEqual(["语音", "音模", "模型"]);
		// Traditional and Japanese forms fold to simplified ones (東 → 东, 設 → 设).
		expect(tokenize("東京")).toEqual(["东京"]);
		expect(tokenize("会")).toEqual(["会"]);
		expect(tokenize("コンピューター")).toEqual(["こん", "んぴ", "ぴゅ", "ゅー", "ーた"]);
		expect(notes("新しいAPIの設計")).toEqual(["新し", "しい", "api", "の设", "设计"]);
		// A query keeps one kana of an adjective's ending (新しい → 新し, as 新しく).
		expect(tokenize("新しいAPIの設計")).toEqual(["新し", "api", "の设", "设计"]);
	});

	it("segments Thai with the word segmenter", () => {
		const t = tokenize("สวัสดีครับ");
		expect(t.length).toBeGreaterThan(1);
		expect(t.join("")).toBe("สวัสดีครับ");
	});

	it("says which terms take no typos", () => {
		expect(noTypos("语音")).toBe(true);
		expect(noTypos("orchid")).toBe(false);
	});
});

describe("digits", () => {
	it("writes the digits of every script as 0 to 9", () => {
		expect(tokenize("٢٠٢٢ ۱۳۵۶ ١٣۵۶ २०२० ๒๕๖๑ １９９５")).toEqual(["2022", "1356", "1356", "2020", "2561", "1995"]);
		expect(tokenize("۱۸ حمل ۱۴۰۰")).toEqual(["18", "حمل", "1400"]);
		expect(normalize("٣")).toBe("3");
	});
});

describe("Arabic spellings", () => {
	it("takes ال for the article only with a plain alef, never أل, إل or آل", () => {
		expect(notes("ألم")).toEqual(["الم"]);
		expect(notes("آلاف")).toEqual(["الاف"]);
		expect(notes("إلهام")).toEqual(["الهام"]);
		expect(notes("الإلهام")).toEqual(["الالهام", "الهام"]);
		expect(notes("وبالكتاب")).toEqual(["وبالكتاب", "كتاب"]);
		expect(notes("ٱلكتاب")).toEqual(["الكتاب", "كتاب"]);
	});

	it("keeps Allah's name whole: الله is not the article on له", () => {
		// والله (and by God) also stands for the name itself.
		expect(notes("الله والله اللهم")).toEqual(["الله", "والله", "الله", "اللهم"]);
	});

	it("writes a hamza before و on a و seat, so مسئولية and مسؤولية are one word", () => {
		expect(tokenize("مسئولية")).toEqual(tokenize("مسؤولية"));
		expect(tokenize("شئون")).toEqual(tokenize("شؤون"));
		expect(tokenize("مرءوس")).toEqual(tokenize("مرؤوس"));
		// Elsewhere ئ stays a ي seat.
		expect(tokenize("بئر")).toEqual(["بير"]);
	});

	it("says for a query word whether it had the article, and whether it may stand for longer words", () => {
		const form = (w: string) => {
			const forms = new Map();
			const [t] = tokenize(w, { forms });
			return forms.get(t);
		};
		expect(form("الكتاب")).toEqual({ also: "كتاب", prefix: true });
		expect(form("الحب")).toEqual({ also: "حب", prefix: true });
		expect(form("ألم")).toEqual({ also: null, prefix: false, alWord: true });
		expect(form("آلاف")).toEqual({ also: null, prefix: false, alWord: true });
		expect(form("إلهام")).toEqual({ also: null, prefix: true, alWord: true });
		// ال and one letter: too short to stand for longer words.
		expect(form("الم")).toEqual({ also: null, prefix: false, fragment: true });
		expect(form("كتاب")).toEqual({ also: null, prefix: true });
	});
});

describe("ids and checksums", () => {
	it("index a hex id whole, not as pieces of words", () => {
		expect(tokenize("g2pdf_c9ab23adf7", { parts: true })).not.toContain("ab");
		expect(tokenize("c9ab23adf7", { parts: true })).toEqual(["c9ab23adf7"]);
		expect(tokenize("Covid19Report", { parts: true })).toContain("report");
	});
});

describe("Vietnamese tones", () => {
	it("index a toned word folded and as written, and a toned query stands for the word as written", () => {
		// Only a word with a letter of its own to Vietnamese: và (à, as in French) is folded alone.
		expect(notes("mẹ và quỹ")).toEqual(["me", "mẹ", "va", "quy", "quỹ"]);
		const forms = new Map();
		expect(tokenize("mẹ", { forms })).toEqual(["me"]);
		expect(forms.get("me")).toEqual({ also: "mẹ", prefix: true, toned: true });
		// Not French or German accents: those are spellings, not meanings.
		expect(notes("café für")).toEqual(["cafe", "fur", "fuer"]);
	});
});

describe("Arabic names with عبد", () => {
	it("indexes a name written apart also joined, and joined also apart", () => {
		expect(notes("عبد الله")).toEqual(expect.arrayContaining(["عبد", "الله", "عبدالله"]));
		expect(notes("عبدالرحمن")).toEqual(expect.arrayContaining(["عبدالرحمن", "عبد", "الرحمن", "رحمن"]));
		expect(notes("عبد كريم")).toEqual(["عبد", "كريم"]);
	});
});

describe("Hebrew spellings", () => {
	it("drops the quote mark of an abbreviation, ASCII or Hebrew", () => {
		expect(tokenize('דו"ח')).toEqual(["דוח"]);
		expect(tokenize("דו״ח תשפ״א")).toEqual(["דוח", "תשפא"]);
		// Typed with curly quotes (a phone or a word processor).
		expect(tokenize("דו”ח ארה”ב")).toEqual(["דוח", "ארהב"]);
		expect(tokenize("דו''ח ש''ח")).toEqual(["דוח", "שח"]);
		expect(tokenize("ת'א")).toEqual(["תא"]);
		// Quotes around a word stay quotes.
		expect(tokenize('"שלום" עולם')).toEqual(["שלומ", "עולמ"]);
	});

	it("indexes a word without the letters joined before it, when three letters are left", () => {
		expect(notes("המחשב")).toEqual(["המחשב", "מחשב"]);
		expect(notes("והבית")).toEqual(["והבית", "הבית", "בית"]);
		// מ starts too many words of its own; two letters left is too short.
		expect(notes("מחשב")).toEqual(["מחשב"]);
		expect(notes('הדו"ח')).toEqual(["הדוח", "דוח"]);
		expect(notes("לחם")).toEqual(["לחמ"]);
	});

	it("says a query word typed with letters joined before it stands also, a little less, for the word", () => {
		const form = (w: string) => {
			const forms = new Map();
			const [t] = tokenize(w, { forms });
			return forms.get(t);
		};
		expect(form("המחשב")).toEqual({ also: "מחשב", prefix: true, weak: true });
		// And, in, to, as, that, from the: one or several (ומחשב, וכשהמחשב, מהספר).
		expect(form("ומחשב")?.also).toBe("מחשב");
		expect(form("וכשהמחשב")?.also).toBe("מחשב");
		expect(form("מהספר")?.also).toBe("ספר");
		// Three letters stay only after ה: שלום, שמים and שושנה are words of their own.
		expect(form("שלום")).toBeUndefined();
		expect(form("שמים")).toBeUndefined();
		expect(form("ובנק")?.also).toBe("בנק");
		expect(form("לשנה")?.also).toBe("שנה");
		// The prefixes in Hebrew's order only: שלושים is not ש, ל, ו and שים.
		expect(form("שלושים")).toBeUndefined();
		expect(form("וכשהמחשב")?.also).toBe("מחשב");
		expect(notes("כלום")).toEqual(["כלומ"]);
		expect(notes("הבית")).toContain("בית");
		// Not מ alone (מחשב is a word), and three letters stay.
		expect(form("מחשב")).toBeUndefined();
		expect(form("בית")).toBeUndefined();
	});
});

describe("Persian words joined by a zero-width non-joiner", () => {
	it("indexes the word whole and in parts, so it is found typed with a space or without", () => {
		expect(notes("می‌پذیرد")).toEqual(["مي", "پذيرد", "ميپذيرد"]);
		expect(notes("کتاب‌ها")).toEqual(["كتاب", "ها", "كتابها"]);
		// Typed with the joiner: the word whole (written so, or joined); typed with a space: its parts.
		expect(tokenize("می‌پذیرد")).toEqual(["ميپذيرد"]);
		expect(tokenize("مهم‌ترین")).toEqual(["مهمترين"]);
		expect(tokenize("می پذیرد")).toEqual(["مي", "پذيرد"]);
	});

	it("indexes a verb prefix or plural ending written apart also joined, and drops an ezafe from a query", () => {
		expect(notes("من می خوام")).toEqual(expect.arrayContaining(["مي", "خوام", "ميخوام"]));
		expect(notes("صندوق های بزرگ")).toEqual(expect.arrayContaining(["صندوق", "هاي", "صندوقهاي"]));
		expect(notes("کتاب ها")).toEqual(expect.arrayContaining(["كتابها"]));
		expect(tokenize("خانه‌ی")).toEqual(["خانه"]);
	});

	it("drops it elsewhere, as before", () => {
		expect(tokenize("क्‌ष")).toEqual(tokenize("क्ष"));
	});
});

describe("umlauts", () => {
	it("indexes a word with ä, ö, ü also spelled ae, oe, ue", () => {
		expect(notes("Pflegebeiträge Müller")).toEqual(["pflegebeitrage", "pflegebeitraege", "muller", "mueller"]);
		expect(notes("Pflegebeitraege")).toEqual(["pflegebeitraege"]);
		expect(tokenize("Größe")).toEqual(["grosse"]);
	});

	it("says a query word typed with an umlaut stands also for its ae spelling", () => {
		const forms = new Map();
		tokenize("Selbstständige", { forms });
		expect(forms.get("selbststandige")).toEqual({ also: "selbststaendige", prefix: true });
	});
});

describe("Chinese characters", () => {
	it("folds traditional to simplified and Japanese new forms to the same character", () => {
		expect(tokenize("經濟")).toEqual(tokenize("经济"));
		expect(tokenize("経済")).toEqual(tokenize("经济"));
		expect(tokenize("社團 律師 國家")).toEqual(tokenize("社团 律师 国家"));
		expect(normalize("學")).toBe("学");
		// A character that is its own simplified form stays (乾 in 乾坤).
		expect(normalize("乾")).toBe("乾");
	});

	it("folds to the form simplified text is written in, and leaves Chinese words apart", () => {
		// 線 is simplified as 线 (Unihan names the rare 缐), 裡 as 里, Japanese 闘 as 斗.
		expect(normalize("路線")).toBe("路线");
		expect(normalize("那裡")).toBe("那里");
		expect(normalize("戦闘")).toBe("战斗");
		// 欠 (owe) is the Japanese new form of 缺 (lack): two words in Chinese.
		expect(normalize("欠")).not.toBe(normalize("缺"));
	});

	it("unpacks a table of thousands of characters, each folding to a different one", () => {
		const t = hanFolds();
		expect(t.size).toBeGreaterThan(2500);
		for (const [from, to] of t) {
			expect(from).not.toBe(to);
			expect(t.has(to)).toBe(false);
		}
	});
});

describe("letters of their own, and spellings that are the same letter", () => {
	it("keeps Cyrillic й, ў and ї, which are letters, not и, у and і with a mark", () => {
		expect(normalize("война")).not.toBe(normalize("воина"));
		expect(tokenize("Война и мир")).toEqual(["война", "мир"]);
		expect(normalize("ўсё")).toBe("ўсе");
		expect(normalize("їжа")).not.toBe(normalize("іжа"));
		// ё is written е in most Russian text.
		expect(normalize("ёлка")).toBe("елка");
	});

	it("writes the heh forms of Persian and Urdu as ه", () => {
		expect(normalize("سرفھ")).toBe(normalize("سرفه"));
		expect(normalize("نہیں")).toBe(normalize("نهیں"));
		expect(normalize("توسعۀ")).toBe(normalize("توسعه"));
		expect(tokenize("عمدۀ")).toEqual(tokenize("عمده"));
	});

	it("writes Hebrew final letters as the plain ones, and the Yiddish double letters as two", () => {
		expect(normalize("שלום")).toBe(normalize("שלומ"));
		expect(normalize("ערך")).toBe("ערכ");
		expect(tokenize("ץ ף ן")).toEqual([]);
		expect(normalize("הװעדה")).toBe("הוועדה");
		expect(normalize("ײַ")).toBe("יי");
	});

	it("writes a Devanagari nasal one way: candrabindu and a nasal consonant before another as anusvara", () => {
		expect(normalize("केन्द्र")).toBe(normalize("केंद्र"));
		expect(normalize("परम्परा")).toBe(normalize("परंपरा"));
		expect(normalize("हिन्दुत्व")).toBe(normalize("हिंदुत्व"));
		expect(normalize("चाँद")).toBe(normalize("चांद"));
		// ऑ typed as अ and the vowel sign.
		expect(normalize("\u0905\u0949फिस")).toBe(normalize("ऑफिस"));
		expect(normalize("भगवान्")).toBe(normalize("भगवान"));
		// A doubled letter after a virama is a word's own (अध्ययन): left as it is.
		expect(normalize("अध्ययन")).not.toBe(normalize("अध्यन"));
		// Nukta: left out as people type it, but on ड़ and ढ़.
		expect(normalize("फ़ोन")).toBe(normalize("फोन"));
		expect(normalize("ज़िला")).toBe(normalize("जिला"));
		expect(normalize("पढ़")).not.toBe(normalize("पढ"));
		// Malayalam chillu letters in both encodings.
		expect(normalize("അവൻ")).toBe(normalize("അവന്\u200d"));
	});

	it("keeps Thai and Lao sara am (ำ, ຳ) one vowel, so the segmenter reads the word", () => {
		expect(tokenize("ดำเนินการ")).toEqual(["ดำเนิน", "การ"]);
		expect(tokenize("การดำเนินการตามแผนสำคัญมาก", { parts: true })).toContain("สำคัญ");
		expect(normalize("ສຳເລັດ")).toBe("ສຳເລັດ");
	});

	it("writes Lao ຼ (lo below) as ລ", () => {
		expect(normalize("ຫຼວງ")).toBe(normalize("ຫລວງ"));
	});
});

describe("French and Italian elision", () => {
	it("indexes the word after l', d', qu' and the like on its own", () => {
		expect(tokenize("l'eau d'un ami qu'il", { parts: true })).toEqual(
			expect.arrayContaining(["eau", "un", "ami", "il"]),
		);
		// A short word keeps its elision, with the apostrophe (qu'il is not Italian il, n'est not nest).
		expect(tokenize("l'eau")).toEqual(["l'eau"]);
		expect(tokenize("qu’il")).toEqual(["qu'il"]);
		expect(tokenize("n'est")).toEqual(["n'est"]);
		expect(tokenize("l'eau d'un", { parts: true })).toEqual(expect.arrayContaining(["l'eau", "eau", "d'un", "un"]));
		expect(tokenize("l’environnement")).toEqual(["environnement"]);
		expect(tokenize("dell'arte")).toEqual(["arte"]);
		// Other words with an apostrophe, and figures, as written: it's is not its, 1.7 not 17.
		expect(tokenize("O'Brien")).toEqual(["o'brien"]);
		expect(tokenize("it's")).toEqual(["it's"]);
		expect(tokenize("don’t")).toEqual(["don't"]);
		expect(tokenize("it's", { parts: true })).toEqual(expect.arrayContaining(["it", "its", "it's"]));
		expect(tokenize("1.7% and 126,000 at 19:30")).toEqual(["1.7", "and", "126,000", "at", "19:30"]);
		expect(tokenize("126,000", { parts: true })).toEqual(expect.arrayContaining(["126", "000", "126,000"]));
		// In a sentence, each such word as written (the group ends before the next word).
		expect(tokenize("dinner at 19:30 we'll see, ¥126,000 and 1.7%", { parts: true })).toEqual(
			expect.arrayContaining(["19:30", "we'll", "126,000", "1.7"]),
		);
		expect(tokenize("cancel·lació")).toEqual(tokenize("cancellació"));
		expect(tokenize("قراره 43/19")).toEqual(["قراره", "43/19"]);
		expect(tokenize("20–25 min")).toEqual(["20–25", "min"]);
		expect(tokenize("€1,300–1,450", { parts: true })).toEqual(expect.arrayContaining(["1,300", "1,450"]));
		expect(tokenize("½ cup")).toEqual(["1/2", "cup"]);
	});
});

describe("katakana and stretches that stand together", () => {
	it("writes a katakana word without its final long-vowel mark, from four characters", () => {
		expect(tokenize("コンピューター")).toEqual(tokenize("コンピュータ"));
		expect(notes("コンピューター")).toEqual(notes("コンピュータ"));
		expect(tokenize("ﾗｰﾒﾝ")).toEqual(tokenize("ラーメン"));
		expect(tokenize("ビー")).toEqual(["びー"]);
		// Katakana and hiragana spellings are one word (ワカメ, わかめ).
		expect(tokenize("ワカメ")).toEqual(tokenize("わかめ"));
		expect(tokenize("ラーメン")).toEqual(tokenize("らーめん"));
	});

	it("gives the Chinese, Japanese and Thai stretches of a query that must stand together", () => {
		expect(runPhrases("发展中国家 policy")).toEqual(["发展中国家"]);
		expect(runPhrases("中国")).toEqual([]);
		expect(runPhrases("ﾗｰﾒﾝ")).toEqual(["ラーメン"]);
		expect(runPhrases("眺める")).toEqual([]);
		expect(runPhrases("ดำเนินการ")).toEqual(["ดำเนินการ"]);
		expect(runPhrases('"東京都" 京都')).toEqual([]);
		expect(runPhrases("에이즈도 ")).toEqual(["에이즈"]);
		expect(runPhrases("공부하다")).toEqual([]);
		// Figures as written: dates, amounts, codes.
		expect(runPhrases("ryokan 126,000")).toEqual(["126,000"]);
		// Not a minus word: that one must be absent.
		expect(runPhrases("ระบบ -กางเกง")).toEqual(["ระบบ"]);
		expect(runPhrases("律师 -安理会")).toEqual([]);
		expect(runPhrases("6月4日の会議")).toContain("6月4日");
		expect(runPhrases("11月")).toEqual(["11月"]);
		expect(runPhrases("1987년 9월 28일")).toEqual(["1987년 9월 28일"]);
		expect(runPhrases("grand-mère recette")).toEqual(["grand-mère"]);
		expect(runPhrases("item 11")).toEqual([]);
		expect(runPhrases("on 2026-10-05")).toEqual(["2026-10-05"]);
	});
});

describe("Japanese and Korean endings in a query", () => {
	it("drops a Japanese verb ending or particle after kanji or katakana, never in notes", () => {
		expect(tokenize("戻る")).toEqual([normalize("戻")]);
		expect(tokenize("眺める")).toEqual(["眺め"]);
		expect(tokenize("大きい")).toEqual(["大き"]);
		expect(tokenize("生まれる")).toEqual(["生ま"]);
		expect(tokenize("東京の")).toEqual(["东京"]);
		expect(tokenize("コーヒーを")).toEqual(["こー", "ーひ"]);
		// One kana after one kanji: the kanji, for words whose next letter is kana (戻った, 戻り).
		const forms = new Map();
		tokenize("切る", { forms });
		expect(forms.get("切")).toEqual({ also: null, prefix: false, kanaAfter: true });
		expect(tokenize("ありがとう")).toEqual(["あり", "りが", "がと", "とう"]);
		expect(notes("戻る")).toEqual([`${normalize("戻")}る`]);
	});

	it("drops a Korean particle after a word of two syllables or more", () => {
		expect(tokenize("에이즈도")).toEqual(["에이", "이즈"]);
		expect(tokenize("검색을")).toEqual(["검색"]);
		expect(tokenize("고양이")).toEqual(["고양", "양이"]);
		expect(tokenize("영화는")).toEqual(["영화"]);
		// A verb typed in its dictionary form: by its noun or its stem.
		expect(tokenize("허용하다")).toEqual(["허용"]);
		expect(tokenize("공부했다")).toEqual(["공부"]);
		expect(tokenize("예방하면")).toEqual(["예방"]);
		expect(tokenize("공부하기")).toEqual(["공부"]);
		// A verb before 다 loses its last syllable, which conjugation changes (돌아갑니다).
		expect(tokenize("돌아가다")).toEqual(["돌아"]);
		expect(tokenize("도")).toEqual(["도"]);
		expect(notes("에이즈도")).toEqual(["에이", "이즈", "즈도"]);
	});
});
