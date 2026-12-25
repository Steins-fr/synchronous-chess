import { describe, expect, test } from 'vitest';
import { CardContext, familyOf, Taboo, TabooFamily, TabooKind, TabooParam, TabooRefusal, TrunkChoice } from '../classes/rules/taboo';
import { cardSizeOf, isCard, THREE_TABOOS_RULES } from '../classes/rules/three-taboos-rules';
import { choicesOf, completed, draftRefusal, drawDraft, firstChoice, KINDS } from './card-draft';

const CONTEXT: CardContext = { money: 100, attackTime: 120, reduced: false };
const { LEFT, RIGHT, ANY } = TrunkChoice;

const taboo = (kind: TabooKind, param: TabooParam = null): Taboo => ({ kind, param });
const CLOSE: Taboo = taboo(TabooKind.CLOSE);
const FINISH: Taboo = taboo(TabooKind.FINISH);
const TAKE_OVER: Taboo = taboo(TabooKind.TAKE_OVER, 20);
/** A word its player still has to write */
const NO_WORD: Taboo = taboo(TabooKind.WORD, '');

describe('KINDS', () => {
    test('should offer every kind once, under its family', () => {
        expect(Object.fromEntries(KINDS)).toEqual({
            [TabooFamily.GUARD]: [TabooKind.OPEN, TabooKind.TAKE_OVER, TabooKind.TOTAL_OVER, TabooKind.TAKES],
            [TabooFamily.DUTY]: [TabooKind.SKIP, TabooKind.EMPTY_HANDED],
            [TabooFamily.WAY]: [TabooKind.CLOSE, TabooKind.LEAVE_OPEN],
            [TabooFamily.END]: [TabooKind.FINISH, TabooKind.TIME_OUT, TabooKind.EARLY],
            [TabooFamily.TALK]: [TabooKind.WORD, TabooKind.QUESTION, TabooKind.NUMBER],
        });
    });
});

describe('choicesOf', () => {
    test.each<[TabooKind, ReadonlyArray<TabooParam>]>([
        [TabooKind.OPEN, [LEFT, RIGHT, ANY]],
        [TabooKind.EMPTY_HANDED, [1, 10, 30]],
        [TabooKind.CLOSE, [null]],
        [TabooKind.WORD, ['']],
    ])('should give the choices of the kind %s', (kind: TabooKind, params: ReadonlyArray<TabooParam>) => {
        expect(choicesOf(kind)).toEqual(params.map((param: TabooParam) => taboo(kind, param)));
    });
});

describe('draftRefusal', () => {
    test.each<[string, Taboo, number, TabooRefusal | null]>([
        ['replacing the one it overlaps', taboo(TabooKind.TAKE_OVER, 10), 0, null],
        ['joining the one it overlaps', taboo(TabooKind.TAKE_OVER, 10), 1, TabooRefusal.TWICE],
        ['leaving no safe end', taboo(TabooKind.TIME_OUT), 0, TabooRefusal.BOTH_ENDS],
        ['replacing the end it goes against', taboo(TabooKind.TIME_OUT), 2, null],
        ['still missing its word', NO_WORD, 1, null],
    ])('should judge a taboo %s', (_: string, choice: Taboo, index: number, refusal: TabooRefusal | null) => {
        expect(draftRefusal(choice, [TAKE_OVER, CLOSE, FINISH], index, CONTEXT)).toEqual(refusal);
    });
});

describe('firstChoice', () => {
    test.each<[string, TabooKind, ReadonlyArray<Taboo>, Partial<CardContext>, Taboo | TabooRefusal]>([
        ['the first one of the kind', TabooKind.OPEN, [CLOSE, FINISH], {}, taboo(TabooKind.OPEN, LEFT)],
        ['the first one the card does not hold', TabooKind.OPEN, [CLOSE, taboo(TabooKind.OPEN, LEFT)], {}, taboo(TabooKind.OPEN, RIGHT)],
        ['why there is none: the card holds it', TabooKind.OPEN, [CLOSE, taboo(TabooKind.OPEN, ANY)], {}, TabooRefusal.TWICE],
        ['why there is none: an attack finished early is finished', TabooKind.EARLY, [CLOSE, FINISH], {}, TabooRefusal.TWICE],
        ['why there is none: too little money', TabooKind.TOTAL_OVER, [CLOSE, FINISH], { money: 10 }, TabooRefusal.UNBREAKABLE],
        ['why there is none: the card is reduced', TabooKind.SKIP, [CLOSE, TAKE_OVER], { reduced: true }, TabooRefusal.REDUCED],
    ])('should give %s', (_: string, kind: TabooKind, draft: ReadonlyArray<Taboo>, context: Partial<CardContext>, choice: Taboo | TabooRefusal) => {
        expect(firstChoice(kind, draft, 0, { ...CONTEXT, ...context })).toEqual(choice);
    });
});

describe('drawDraft', () => {
    /** Draws always the first choices, the last ones, then in between */
    const DRAWS: ReadonlyArray<(limit: number) => number> = [() => 0, (limit: number) => limit - 1, (limit: number) => Math.floor(limit / 2)];

    test.each<Partial<CardContext>>([
        {}, { money: 0 }, { money: 1 }, { attackTime: 60 }, { reduced: true }, { reduced: true, money: 0 },
    ])('should draw a card the rules accept, of different families, for %o', (change: Partial<CardContext>) => {
        const context: CardContext = { ...CONTEXT, ...change };
        const size: number = cardSizeOf(THREE_TABOOS_RULES, context.reduced);

        DRAWS.forEach((below: (limit: number) => number) => {
            // When
            const draft: ReadonlyArray<Taboo> = drawDraft(size, context, below);

            // Then
            expect(isCard(THREE_TABOOS_RULES, draft, context)).toBe(true);
            expect(new Set(draft.map((drawn: Taboo) => familyOf(drawn))).size).toEqual(size);
        });
    });

    test('should draw a family, then one of its taboos', () => {
        // Given
        const draws: number[] = [2, 1, 3, 0, 0, 1];
        const limits: number[] = [];

        // When
        const draft: ReadonlyArray<Taboo> = drawDraft(3, CONTEXT, (limit: number) => {
            limits.push(limit);
            return draws.shift() as number;
        });

        // Then no word is drawn, which nobody wrote: the family of the words offers the two other kinds
        expect(draft).toEqual([taboo(TabooKind.LEAVE_OPEN), taboo(TabooKind.QUESTION), taboo(TabooKind.OPEN, RIGHT)]);
        expect(limits).toEqual([5, 2, 4, 2, 3, 14]);
    });
});

describe('completed', () => {
    test('should keep a card already whole', () => {
        const draft: ReadonlyArray<Taboo> = [TAKE_OVER, taboo(TabooKind.WORD, 'gold'), FINISH];
        expect(completed(draft, CONTEXT)).toEqual(draft);
    });

    test.each<[ReadonlyArray<Taboo>, Partial<CardContext>, Taboo]>([
        [[CLOSE, NO_WORD, FINISH], {}, taboo(TabooKind.OPEN, LEFT)],
        [[taboo(TabooKind.OPEN, ANY), NO_WORD, FINISH], {}, taboo(TabooKind.TAKE_OVER, 5)],
        [[taboo(TabooKind.OPEN, ANY), NO_WORD, FINISH], { money: 5 }, taboo(TabooKind.TAKES, 1)],
        [[taboo(TabooKind.SKIP, ANY), NO_WORD], { reduced: true }, taboo(TabooKind.EMPTY_HANDED, 1)],
    ])('should replace the word missing from the card %o, for %o', (draft: ReadonlyArray<Taboo>, change: Partial<CardContext>, replacing: Taboo) => {
        // When
        const context: CardContext = { ...CONTEXT, ...change };
        const card: ReadonlyArray<Taboo> = completed(draft, context);

        // Then
        expect(card).toEqual(draft.map((kept: Taboo) => kept === NO_WORD ? replacing : kept));
        expect(isCard(THREE_TABOOS_RULES, card, context)).toBe(true);
    });
});
