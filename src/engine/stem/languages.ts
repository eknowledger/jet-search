/** The languages with word forms, apart from their stemmers (the main thread needs the list only). */

/** Languages with a stemmer (ISO 639-1 codes). */
export type StemLanguage =
	| "en"
	| "fr"
	| "de"
	| "es"
	| "it"
	| "pt"
	| "nl"
	| "sv"
	| "ar"
	| "ru"
	| "nb"
	| "da"
	| "el"
	| "tr"
	| "pl"
	| "cs"
	| "he"
	| "hi"
	| "mr";

/** Every language with a stemmer, English first (the default). */
export const STEM_LANGUAGES: readonly StemLanguage[] = [
	"en",
	"fr",
	"de",
	"es",
	"it",
	"pt",
	"nl",
	"sv",
	"ar",
	"ru",
	"nb",
	"da",
	"el",
	"tr",
	"pl",
	"cs",
	"he",
	"hi",
	"mr",
];
