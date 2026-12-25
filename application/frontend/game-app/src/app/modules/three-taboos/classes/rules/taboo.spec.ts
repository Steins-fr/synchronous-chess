import { Act, ActKind, Trunk } from './attack';
import {
    bindsBoth, CardContext, familyOf, firstBreak, isTaboo, Taboo, TabooFamily, TabooKind, TabooParam, TabooRefusal, tabooRefusal, TABOOS, TrunkChoice,
} from './taboo';
import { describe, expect, test } from 'vitest';

const {
    OPEN, TAKE_OVER, TOTAL_OVER, TAKES, SKIP, EMPTY_HANDED, CLOSE, LEAVE_OPEN, FINISH, TIME_OUT, EARLY, WORD, QUESTION, NUMBER,
} = TabooKind;
const { LEFT, RIGHT, ANY } = TrunkChoice;

const taboo = (kind: TabooKind, param: TabooParam = null): Taboo => ({ kind, param });
const open = (trunk: Trunk = Trunk.LEFT): Act => ({ kind: ActKind.OPEN, player: 0, at: 1000, trunk });
const close = (trunk: Trunk = Trunk.LEFT): Act => ({ kind: ActKind.CLOSE, player: 0, at: 2000, trunk });
const take = (amount: number, trunk: Trunk = Trunk.LEFT): Act => ({ kind: ActKind.TAKE, player: 0, at: 3000, trunk, amount });
const say = (text: string, player: number = 1): Act => ({ kind: ActKind.SAY, player, at: 4000, text });
const finish = (at: number = 40_000): Act => ({ kind: ActKind.FINISH, player: 0, at });
const timeUp: Act = { kind: ActKind.TIME_UP, player: 0, at: 120_000 };

describe('firstBreak', () => {
    test.each<[string, Taboo, ReadonlyArray<Act>, number]>([
        ['opening the left trunk', taboo(OPEN, LEFT), [open(Trunk.RIGHT), open()], 1],
        ['opening the right trunk', taboo(OPEN, RIGHT), [open(), open(Trunk.RIGHT)], 1],
        ['opening any trunk', taboo(OPEN, ANY), [say('hello'), open(Trunk.RIGHT)], 1],
        ['taking more at once', taboo(TAKE_OVER, 10), [open(), take(10), take(11)], 2],
        ['taking more in all, from both trunks', taboo(TOTAL_OVER, 20), [open(), take(20), open(Trunk.RIGHT), take(1, Trunk.RIGHT)], 3],
        ['taking once more', taboo(TAKES, 2), [open(), take(1), take(1), take(1)], 3],
        ['finishing without the left trunk', taboo(SKIP, LEFT), [open(Trunk.RIGHT), finish()], 1],
        ['letting the time run out without a trunk', taboo(SKIP, ANY), [say('hello'), timeUp], 1],
        ['finishing with less', taboo(EMPTY_HANDED, 10), [open(), take(9), finish()], 2],
        ['closing a trunk', taboo(CLOSE), [open(), close(), finish()], 1],
        ['letting the time run out with less', taboo(EMPTY_HANDED, 1), [open(), timeUp], 1],
        ['letting the time run out with a trunk open', taboo(LEAVE_OPEN), [open(), timeUp], 1],
        ['finishing with a trunk open', taboo(LEAVE_OPEN), [open(), open(Trunk.RIGHT), close(), finish()], 3],
        ['finishing', taboo(FINISH), [open(), finish()], 1],
        ['letting the time run out', taboo(TIME_OUT), [open(), timeUp], 1],
        ['finishing early', taboo(EARLY, 60), [open(), finish(59_999)], 1],
        ['the attacker writing the word', taboo(WORD, 'argent'), [say('Rends-moi l’ARGENT !', 0)], 0],
        ['the defender writing the word', taboo(WORD, 'argent'), [open(), say('Mon argent')], 1],
        ['a question', taboo(QUESTION), [say('Why'), say('Why?')], 1],
        ['a number', taboo(NUMBER), [say('Take them'), say('Take 20')], 1],
    ])('should tell %s', (_: string, broken: Taboo, acts: ReadonlyArray<Act>, index: number) => {
        // When - Then
        expect(firstBreak(broken, acts)).toEqual(index);
        // The same for an attack stopped there, none before
        expect(firstBreak(broken, acts.slice(0, index + 1))).toEqual(index);
        expect(firstBreak(broken, acts.slice(0, index))).toBeNull();
    });

    test.each<[string, Taboo, ReadonlyArray<Act>]>([
        ['the other trunk opened', taboo(OPEN, LEFT), [open(Trunk.RIGHT), finish()]],
        ['as much at once', taboo(TAKE_OVER, 10), [open(), take(10), take(10), finish()]],
        ['as much in all', taboo(TOTAL_OVER, 20), [open(), take(10), take(10), finish()]],
        ['as many times', taboo(TAKES, 2), [open(), take(50), take(50), finish()]],
        ['the trunk opened, closed since', taboo(SKIP, LEFT), [open(), close(), finish()]],
        ['one trunk opened of either', taboo(SKIP, ANY), [open(Trunk.RIGHT), timeUp]],
        ['enough taken', taboo(EMPTY_HANDED, 10), [open(), take(10), finish()]],
        ['every trunk left open', taboo(CLOSE), [open(), finish()]],
        ['every trunk closed', taboo(LEAVE_OPEN), [open(), close(), finish()]],
        ['the time run out', taboo(FINISH), [open(), timeUp]],
        ['the attack finished', taboo(TIME_OUT), [open(), finish()]],
        ['finishing right at the time', taboo(EARLY, 60), [finish(60_000)]],
        ['the time run out, not finished early', taboo(EARLY, 60), [timeUp]],
        ['another word', taboo(WORD, 'gold'), [say('golden'), open()]],
        ['no question', taboo(QUESTION), [say('Tell me.'), open()]],
        ['a number in letters', taboo(NUMBER), [say('twenty'), take(20)]],
    ])('should not tell %s', (_: string, kept: Taboo, acts: ReadonlyArray<Act>) => {
        expect(firstBreak(kept, acts)).toBeNull();
    });
});

describe('the catalogue', () => {
    test('should hold the taboos of the rules, by family', () => {
        // When
        const catalogue = Object.fromEntries(Object.values(TabooFamily).map((family: TabooFamily) => [family, Object.fromEntries(
            Object.values(TabooKind).filter((kind: TabooKind) => TABOOS[kind].family === family).map((kind: TabooKind) => [kind, TABOOS[kind].params]),
        )]));

        // Then
        expect(catalogue).toEqual({
            [TabooFamily.GUARD]: { [OPEN]: [LEFT, RIGHT, ANY], [TAKE_OVER]: [5, 10, 20, 50], [TOTAL_OVER]: [10, 20, 50], [TAKES]: [1, 2, 3, 5] },
            [TabooFamily.DUTY]: { [SKIP]: [LEFT, RIGHT, ANY], [EMPTY_HANDED]: [1, 10, 30] },
            [TabooFamily.WAY]: { [CLOSE]: [null], [LEAVE_OPEN]: [null] },
            [TabooFamily.END]: { [FINISH]: [null], [TIME_OUT]: [null], [EARLY]: [30, 60, 120] },
            [TabooFamily.TALK]: { [WORD]: null, [QUESTION]: [null], [NUMBER]: [null] },
        });
    });
});

describe('isTaboo', () => {
    test('should take every taboo of the catalogue', () => {
        for (const kind of Object.values(TabooKind)) {
            for (const param of TABOOS[kind].params ?? ['gold']) {
                expect(isTaboo({ kind, param })).toBe(true);
            }
        }
    });

    test.each([
        ['nothing', null], ['a text', 'open'], ['another kind', { kind: 'sing', param: null }], ['a kind of every object', { kind: 'toString', param: null }],
        ['no kind', { param: null }], ['an amount it does not offer', { kind: TAKE_OVER, param: 7 }], ['an amount in text', { kind: TAKE_OVER, param: '10' }],
        ['a parameter it does not need', { kind: FINISH, param: 1 }], ['no parameter', { kind: OPEN }], ['a word too short', { kind: WORD, param: 'a' }],
    ])('should refuse %s', (_: string, value: unknown) => {
        expect(isTaboo(value)).toBe(false);
    });
});

describe('the families', () => {
    test('should bind both players by the words only', () => {
        expect(familyOf(taboo(TAKES, 2))).toEqual(TabooFamily.GUARD);
        expect(Object.values(TabooKind).filter((kind: TabooKind) => bindsBoth(taboo(kind)))).toEqual([WORD, QUESTION, NUMBER]);
    });
});

describe('tabooRefusal', () => {
    const CONTEXT: CardContext = { money: 100, attackTime: 120, reduced: false };

    test.each<[string, Taboo, Taboo, TabooRefusal]>([
        ['the same one', taboo(CLOSE), taboo(CLOSE), TabooRefusal.TWICE],
        ['a lower amount', taboo(TAKE_OVER, 10), taboo(TAKE_OVER, 20), TabooRefusal.TWICE],
        ['a trunk and either of them', taboo(OPEN, LEFT), taboo(OPEN, ANY), TabooRefusal.TWICE],
        ['the same word, its accents apart', taboo(WORD, 'été'), taboo(WORD, 'ETE'), TabooRefusal.TWICE],
        ['finishing, and finishing early', taboo(FINISH), taboo(EARLY, 30), TabooRefusal.TWICE],
        ['both ends', taboo(FINISH), taboo(TIME_OUT), TabooRefusal.BOTH_ENDS],
    ])('should refuse %s together, in either order', (_: string, one: Taboo, other: Taboo, refusal: TabooRefusal) => {
        expect(tabooRefusal(one, [taboo(QUESTION), other], CONTEXT)).toEqual(refusal);
        expect(tabooRefusal(other, [one], CONTEXT)).toEqual(refusal);
    });

    test.each<[string, Taboo, Taboo]>([
        ['the two trunks', taboo(OPEN, LEFT), taboo(OPEN, RIGHT)],
        ['two words', taboo(WORD, 'gold'), taboo(WORD, 'iron')],
        ['a guard and a duty', taboo(OPEN, ANY), taboo(SKIP, ANY)],
        ['an early finish and the time run out', taboo(EARLY, 60), taboo(TIME_OUT)],
    ])('should take %s together', (_: string, one: Taboo, other: Taboo) => {
        expect(tabooRefusal(one, [other], CONTEXT)).toBeNull();
        expect(tabooRefusal(other, [one], CONTEXT)).toBeNull();
    });

    test('should refuse a guard and a duty on a reduced card only', () => {
        // Given
        const reduced: CardContext = { ...CONTEXT, reduced: true };

        // When - Then
        expect(tabooRefusal(taboo(TAKES, 1), [taboo(EMPTY_HANDED, 10)], reduced)).toEqual(TabooRefusal.REDUCED);
        expect(tabooRefusal(taboo(SKIP, LEFT), [taboo(OPEN, RIGHT)], reduced)).toEqual(TabooRefusal.REDUCED);
        expect(tabooRefusal(taboo(SKIP, LEFT), [taboo(CLOSE)], reduced)).toBeNull();
    });

    test.each<[Taboo, number, TabooRefusal | null]>([
        [taboo(TAKE_OVER, 20), 20, TabooRefusal.UNBREAKABLE],
        [taboo(TAKE_OVER, 20), 21, null],
        [taboo(TOTAL_OVER, 50), 50, TabooRefusal.UNBREAKABLE],
        [taboo(TAKES, 3), 3, TabooRefusal.UNBREAKABLE],
        [taboo(TAKES, 3), 4, null],
        [taboo(EMPTY_HANDED, 30), 29, TabooRefusal.UNAVOIDABLE],
        [taboo(EMPTY_HANDED, 30), 30, null],
        [taboo(EMPTY_HANDED, 1), 0, TabooRefusal.UNAVOIDABLE],
        [taboo(OPEN, ANY), 0, null],
    ])('should judge %j by the %i million of the defender', (judged: Taboo, money: number, refusal: TabooRefusal | null) => {
        expect(tabooRefusal(judged, [], { ...CONTEXT, money })).toEqual(refusal);
    });

    test('should refuse an early finish the attack is too short for', () => {
        expect(tabooRefusal(taboo(EARLY, 120), [], CONTEXT)).toEqual(TabooRefusal.UNBREAKABLE);
        expect(tabooRefusal(taboo(EARLY, 60), [], CONTEXT)).toBeNull();
    });
});
