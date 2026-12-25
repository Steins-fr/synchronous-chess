import { holdsDigit, holdsQuestionMark, isSameWord, isTabooWord, placeOfWord, WordPlace } from './words';
import { describe, expect, test } from 'vitest';

describe('placeOfWord', () => {
    test.each([
        ['The trunk is empty', 'trunk', 'trunk'],
        ['TRUNK!', 'trunk', 'TRUNK'],
        ['trunk2 or _trunk_', 'trunk', 'trunk'],
        // Its accents, its ligatures, its full width letters
        ['Ça va être sûr', 'sur', 'sûr'],
        ['Ein Koffer aus der STRAẞE', 'straße', 'STRAẞE'],
        ['Ein Koffer aus der Strasse', 'straße', 'Strasse'],
        ['Mon cœur', 'coeur', 'cœur'],
        ['the ｔｒｕｎｋ', 'trunk', 'ｔｒｕｎｋ'],
        ['İSTANBUL', 'istanbul', 'İSTANBUL'],
        ['ISI', 'ısı', 'ISI'],
        ['Mam złoto', 'zloto', 'złoto'],
        ['Læder, øl og đakovo', 'laeder', 'Læder'],
        ['Læder, øl og đakovo', 'dakovo', 'đakovo'],
        ['Smørrebrød', 'smorrebrod', 'Smørrebrød'],
        ['Ёлка', 'елка', 'Ёлка'],
        ['Мой чемодан', 'мои', 'Мой'],
        ['Открой ЧЕМОДАН', 'чемодан', 'ЧЕМОДАН'],
        // The words around an apostrophe or a hyphen
        ['Rends l’argent', 'argent', 'argent'],
        ['Mon sac-à-dos', 'dos', 'dos'],
        // An invisible character within the word
        ...['\u00AD', '\u200B', '\u200D', '\u200E', '\u2060', '\uFE0F', '\uFEFF'].map((hidden: string): [string, string, string] =>
            [`the tru${ hidden }nk`, 'trunk', `tru${ hidden }nk`]),
    ])('should find in "%s" the word "%s"', (text: string, word: string, written: string) => {
        // When
        const place: WordPlace | null = placeOfWord(text, word);

        // Then
        expect(text.slice(place?.start, place?.end)).toEqual(written);
        expect(place).not.toBeNull();
    });

    test.each([
        ['The trunks are empty', 'trunk'],
        ['t.r.u.n.k', 'trunk'],
        ['A gold bar', 'trunk'],
        ['42 !', 'trunk'],
        ['', 'trunk'],
        // Another letter is another word, never the one without it
        ['The þand', 'and'],
    ])('should not find in "%s" the word "%s"', (text: string, word: string) => {
        expect(placeOfWord(text, word)).toBeNull();
    });
});

describe('holdsQuestionMark', () => {
    test.each(['Really?', '¿Qué', 'what？', 'So⁇', 'So‽', '❓', '؟', '⸮', '﹖'])('should find the one of "%s"', (text: string) => {
        expect(holdsQuestionMark(text)).toBe(true);
    });

    test('should find none in a message without any', () => {
        expect(holdsQuestionMark('Tell me!')).toBe(false);
    });
});

describe('holdsDigit', () => {
    test.each(['I take 20', '２０', 'x²', '½', 'x⁴', 'H₂O', '⅓', '①'])('should find the one of "%s"', (text: string) => {
        expect(holdsDigit(text)).toBe(true);
    });

    test('should find none in a number written in letters', () => {
        expect(holdsDigit('I take twenty')).toBe(false);
    });
});

describe('isTabooWord', () => {
    test.each(['gold', 'été', 'cœur', 'Straße', 'чемодан', 'e\u0301te\u0301', 'żółć', 'ışık', 'abcdefghijklmnopqrst'])('should take the word "%s"', (word: string) => {
        expect(isTabooWord(word)).toBe(true);
    });

    test.each([
        ['too short', 'go'], ['too long', 'abcdefghijklmnopqrstu'], ['too long once its ligatures are apart', 'ﬁﬁﬁﬁﬁﬁﬁﬁﬁﬁﬁ'], ['two words', 'gold bar'],
        ['with a digit', 'gold2'], ['after a space', ' gold'], ['with a dot', 'gold.com'], ['with an apostrophe', 'l\'or noir'], ['of another script', '金金金金'],
        ['showing another letter than it holds', 'ӏand'], ['with a click for a letter', 'ǀand'], ['with a letter no language of the app writes', 'þand'],
        ['with an invisible character', 'gol\u200Bd'], ['with a mark out of its letters', 'gol\u0336d'],
        ['empty', ''], ['a number', 42], ['nothing', null],
    ])('should refuse one %s', (_: string, word: unknown) => {
        expect(isTabooWord(word)).toBe(false);
    });
});

describe('isSameWord', () => {
    test('should compare the words without their case nor their accents', () => {
        expect(isSameWord('Été', 'ete')).toBe(true);
        expect(isSameWord('gold', 'golds')).toBe(false);
    });
});
