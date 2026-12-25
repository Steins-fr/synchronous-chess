/**
 * The characters of a word, in the scripts of the languages of the app: the Latin and Cyrillic letters, their marks and
 * their compatibility forms, the invisible characters within a word. Written as ranges, not as the classes of Unicode: two
 * browsers of different versions of it would judge a message each in its own way, and their pages would part
 */
const LETTERS: string = String.raw`A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u0400-\u04FF\u1E00-\u1EFF\uFB00-\uFB06\uFF21-\uFF3A\uFF41-\uFF5A`;
const ATTACHED: string = String.raw`\uFE00-\uFE0F\u0300-\u036F\u00AD\u200B-\u200F\u2060\uFEFF`;
const WORD = new RegExp(`[${ ATTACHED }${ LETTERS }]+`, 'gu');
/** What the fold removes. A letter it does not know stays: removed, a word would equal another one, shorter */
const MARKS = new RegExp(`[${ ATTACHED }]`, 'gu');
/** The letters their decomposition does not fold */
const SPECIAL_LETTERS: Readonly<Record<string, string>> = { ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd' };
const SPECIAL_LETTER = /[ıßæœøłđ]/gu;

/** The question marks of a message: plain, reversed, small, full width, doubled, drawn */
const QUESTION_MARK = /[?¿؟⸮﹖？‽⁇⁈⁉❓❔]/u;
/** The digits of a message: plain, full width, in superscript, in subscript, in a fraction, circled */
const DIGIT = /[0-9０-９²³¹⁰⁴-⁹₀-₉¼-¾⅐-⅞①-⒛]/u;

/** The letters of the word of a taboo */
export const TABOO_WORD_MIN: number = 3;
export const TABOO_WORD_MAX: number = 20;
/**
 * The word of a taboo: letters without anything attached, invisible to the attacker, then the ones every language of the
 * app writes, once folded. Another one may look like them: "ӏand", its first letter a Cyrillic one, reads as "land"
 */
const WHOLE_WORD = new RegExp(`^[${ LETTERS }]+$`, 'u');
const FOLDED_WORD = new RegExp(String.raw`^[a-z\u0430-\u045F]{${ TABOO_WORD_MIN },${ TABOO_WORD_MAX }}$`, 'u');

/** Where a word lies in a text */
export interface WordPlace {
    readonly start: number;
    readonly end: number;
}

/** A word as compared: lowercase, without its marks, the letters of a ligature apart */
function fold(word: string): string {
    return word.normalize('NFKD').toLowerCase().normalize('NFKD').replaceAll(MARKS, '')
        .replaceAll(SPECIAL_LETTER, (letter: string) => SPECIAL_LETTERS[letter]);
}

/** Where a text holds a word first, whole, whatever its case and its accents: null when it does not */
export function placeOfWord(text: string, word: string): WordPlace | null {
    const sought: string = fold(word);
    for (const { 0: written, index } of text.matchAll(WORD)) {
        if (fold(written) === sought) {
            return { start: index, end: index + written.length };
        }
    }
    return null;
}

export function holdsQuestionMark(text: string): boolean {
    return QUESTION_MARK.test(text);
}

export function holdsDigit(text: string): boolean {
    return DIGIT.test(text);
}

/** Whether a value received from the network may be the word of a taboo: a single word, letters only, neither short nor long */
export function isTabooWord(value: unknown): value is string {
    return typeof value === 'string' && value.length <= TABOO_WORD_MAX && WHOLE_WORD.test(value.normalize('NFC')) && FOLDED_WORD.test(fold(value));
}

/** Whether two words are one for a taboo */
export function isSameWord(word: string, other: string): boolean {
    return fold(word) === fold(other);
}
