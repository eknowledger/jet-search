/**
 * Greek: a light stemmer (our own code) for the endings of nouns, adjectives and the present of verbs.
 *
 * Words arrive normalized (analyzer.ts): lower case, no tonos or dialytika, final ς as σ. A word loses
 * one ending (the longest that applies) and keeps at least four letters, three before the endings of
 * the -ος nouns (λόγος, λόγου, λόγοι, λόγους, λόγο): a short word with another ending is likelier a word of
 * its own than a form (πόλη is not πόλος, λογή not λόγος), so it stays whole.
 */

import { type Ending, lightStemmer } from "./light";

const ENDINGS: readonly Ending[] = [
	// The -ος nouns and adjectives (masculine and neuter).
	["οσ", 3],
	["ου", 3],
	["οι", 3],
	["ουσ", 3],
	["ο", 3],
	["ε", 4],
	["ων", 4],
	// The -α, -η, -ας, -ης nouns and adjectives, and the -ι and -ιο nouns.
	["α", 4],
	["ασ", 4],
	["εσ", 4],
	["η", 4],
	["ησ", 4],
	["εισ", 4],
	["ι", 4],
	["ια", 4],
	["ιασ", 4],
	["ιεσ", 4],
	["ιο", 4],
	["ιοσ", 4],
	["ιου", 4],
	["ιων", 4],
	// The -μα nouns: πρόγραμμα, προγράμματα, προγράμματος, προγραμμάτων.
	["ατα", 4, "μ"],
	["ατοσ", 4, "μ"],
	["ατων", 4, "μ"],
	// The present of verbs, active and passive.
	["ω", 4],
	["ει", 4],
	["ουμε", 4],
	["ετε", 4],
	["ουν", 4],
	["ουνε", 4],
	["ομαι", 4],
	["εσαι", 4],
	["εται", 4],
	["ομαστε", 4],
	["εστε", 4],
	["ονται", 4],
];

/** Greek light stem of a normalized word. */
export const stemGreek: (word: string) => string = lightStemmer(ENDINGS);
