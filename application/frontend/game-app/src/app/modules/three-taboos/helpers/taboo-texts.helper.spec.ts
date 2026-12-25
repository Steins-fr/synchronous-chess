import { TranslatableText } from '@app/types/translatable-text.type';
import { translated } from '@testing/translatable-text.helper';
import { describe, expect, test } from 'vitest';
import { Act, ActKind, Trunk } from '../classes/rules/attack';
import { Out, OutCause, Settlement } from '../classes/rules/settlement';
import { Taboo, TabooFamily, TabooKind, TabooParam, TabooRefusal, TrunkChoice } from '../classes/rules/taboo';
import { MatchEnd, SettledTurn, ThreeTaboosEvent, ThreeTaboosEventKind, ThreeTaboosResult } from '../classes/rules/three-taboos-game-state';
import { eventTexts, familyText, kindText, paramText, refusalText, resultText, tabooText } from './taboo-texts.helper';

const NAMES: ReadonlyArray<string> = ['alice', 'bob'];
const { LEFT, RIGHT, ANY } = TrunkChoice;
const CLOSE: Taboo = { kind: TabooKind.CLOSE, param: null };
const WORD: Taboo = { kind: TabooKind.WORD, param: 'gold' };

/** The offensive words of the local player, masked */
const mask = (text: string): string => text.replace('gold', 'g***');
/** The lines of an event in the history, as the local player reads them */
const linesOf = (event: ThreeTaboosEvent): ReadonlyArray<string> =>
    eventTexts(event, NAMES, mask).map((text: TranslatableText) => translated(text));

/** A turn of alice, attacking bob, over */
function settled(settlement: Partial<Settlement>, turn: Partial<Pick<SettledTurn, 'taboos' | 'truth'>> = {}): SettledTurn {
    return {
        kind: ThreeTaboosEventKind.SETTLED, turn: 0, attacker: 0, taboos: [CLOSE], truth: null, reduced: false,
        settlement: { out: null, done: [], acts: [], returned: 0, before: [100, 100], after: [100, 100], ...settlement },
        ...turn,
    };
}

describe('tabooText', () => {
    test.each<[TabooKind, TabooParam, string]>([
        [TabooKind.OPEN, LEFT, 'Open the left trunk'],
        [TabooKind.OPEN, RIGHT, 'Open the right trunk'],
        [TabooKind.OPEN, ANY, 'Open a trunk'],
        [TabooKind.TAKE_OVER, 20, 'Take more than 20 million at once'],
        [TabooKind.TOTAL_OVER, 50, 'Take more than 50 million in all'],
        [TabooKind.TAKES, 1, 'Take money more than 1 time'],
        [TabooKind.TAKES, 3, 'Take money more than 3 times'],
        [TabooKind.SKIP, LEFT, 'End the attack without having opened the left trunk'],
        [TabooKind.SKIP, RIGHT, 'End the attack without having opened the right trunk'],
        [TabooKind.SKIP, ANY, 'End the attack without having opened any trunk'],
        [TabooKind.EMPTY_HANDED, 10, 'End the attack with less than 10 million taken'],
        [TabooKind.CLOSE, null, 'Close a trunk'],
        [TabooKind.LEAVE_OPEN, null, 'End the attack with a trunk open'],
        [TabooKind.FINISH, null, 'Click Finish'],
        [TabooKind.TIME_OUT, null, 'Let the time run out'],
        [TabooKind.EARLY, 30, 'Finish within the first 30 seconds'],
        [TabooKind.WORD, 'silver', 'Write the word “silver”'],
        [TabooKind.WORD, 'gold', 'Write the word “g***”'],
        [TabooKind.QUESTION, null, 'Write a question mark'],
        [TabooKind.NUMBER, null, 'Write a digit'],
    ])('should tell what the taboo %s about %s forbids', (kind: TabooKind, param: TabooParam, text: string) => {
        expect(translated(tabooText({ kind, param }, mask))).toEqual(text);
    });
});

describe('the composer', () => {
    test.each<[TabooKind, string]>([
        [TabooKind.OPEN, 'Open'],
        [TabooKind.TAKE_OVER, 'Take a lot at once'],
        [TabooKind.TOTAL_OVER, 'Take a lot in all'],
        [TabooKind.TAKES, 'Take too often'],
        [TabooKind.SKIP, 'Not open'],
        [TabooKind.EMPTY_HANDED, 'Take too little'],
        [TabooKind.CLOSE, 'Close'],
        [TabooKind.LEAVE_OPEN, 'Leave open'],
        [TabooKind.FINISH, 'Click Finish'],
        [TabooKind.TIME_OUT, 'Run out of time'],
        [TabooKind.EARLY, 'Finish early'],
        [TabooKind.WORD, 'A word'],
        [TabooKind.QUESTION, 'A question mark'],
        [TabooKind.NUMBER, 'A digit'],
    ])('should name the kind %s', (kind: TabooKind, text: string) => {
        expect(translated(kindText(kind))).toEqual(text);
    });

    test.each<[TabooFamily, string]>([
        [TabooFamily.GUARD, 'Guard'],
        [TabooFamily.DUTY, 'Duty'],
        [TabooFamily.WAY, 'Manner'],
        [TabooFamily.END, 'End'],
        [TabooFamily.TALK, 'Words'],
    ])('should name the family %s', (family: TabooFamily, text: string) => {
        expect(translated(familyText(family))).toEqual(text);
    });

    test.each<[TabooKind, TabooParam, string]>([
        [TabooKind.OPEN, LEFT, 'Left'],
        [TabooKind.OPEN, ANY, 'Either'],
        [TabooKind.SKIP, RIGHT, 'Right'],
        [TabooKind.TAKES, 1, '1 time'],
        [TabooKind.TAKES, 5, '5 times'],
        [TabooKind.EARLY, 60, '60 s'],
        [TabooKind.TAKE_OVER, 20, '20 million'],
        [TabooKind.TOTAL_OVER, 50, '50 million'],
        [TabooKind.EMPTY_HANDED, 1, '1 million'],
    ])('should tell what the kind %s may be about: %s', (kind: TabooKind, param: TabooParam, text: string) => {
        expect(translated(paramText(kind, param))).toEqual(text);
    });

    test.each<[TabooRefusal, string]>([
        [TabooRefusal.TWICE, 'Your card already forbids this, or a part of it.'],
        [TabooRefusal.BOTH_ENDS, 'Finishing and running out of time can not both be taboo: the attack could not end.'],
        [TabooRefusal.UNBREAKABLE, 'With your money and the time of the attack, nobody could break this taboo.'],
        [TabooRefusal.UNAVOIDABLE, 'Your trunks hold too little: nobody could avoid this taboo.'],
        [TabooRefusal.REDUCED, 'On a card of 2 taboos, a guard and a duty do not go together.'],
    ])('should tell why a taboo is refused: %s', (refusal: TabooRefusal, text: string) => {
        expect(translated(refusalText(refusal))).toEqual(text);
    });
});

describe('eventTexts', () => {
    test('should tell a card with its taboos, the word masked', () => {
        expect(linesOf({ kind: ThreeTaboosEventKind.CARD, turn: 1, defender: 0, taboos: [CLOSE, WORD] }))
            .toEqual(['Attack 2: alice defends with this card', 'Close a trunk', 'Write the word “g***”']);
    });

    test.each<[Act, ReadonlyArray<string>]>([
        [{ kind: ActKind.OPEN, player: 0, at: 0, trunk: Trunk.LEFT }, ['alice opens the left trunk']],
        [{ kind: ActKind.CLOSE, player: 1, at: 0, trunk: Trunk.RIGHT }, ['bob closes the right trunk']],
        [{ kind: ActKind.TAKE, player: 0, at: 0, trunk: Trunk.RIGHT, amount: 30 }, ['alice takes 30 million from the right trunk']],
        [{ kind: ActKind.FINISH, player: 0, at: 0 }, ['alice finishes the attack']],
        [{ kind: ActKind.TIME_UP, player: 1, at: 0 }, ['The time of bob runs out']],
        // The chat shows it
        [{ kind: ActKind.SAY, player: 1, at: 0, text: 'Hello' }, []],
    ])('should tell the act %o', (act: Act, lines: ReadonlyArray<string>) => {
        expect(linesOf({ kind: ThreeTaboosEventKind.ACT, turn: 0, act })).toEqual(lines);
    });

    test('should tell the split of the trunks', () => {
        expect(linesOf({ kind: ThreeTaboosEventKind.SPLIT, turn: 0, defender: 1, left: 70, right: 30 }))
            .toEqual(['The trunks of bob held 70 million on the left, 30 million on the right']);
    });

    test('should tell what the attacker leaves with, no taboo broken', () => {
        expect(linesOf(settled({ after: [140, 60] }))).toEqual(['alice breaks no true taboo and leaves with 40 million', 'No taboo was true: a bluff']);
    });

    test('should tell a true taboo broken, and what goes back to the defender', () => {
        const out: Out = { player: 0, cause: OutCause.BROKE, act: 2, paid: 100 };
        expect(linesOf(settled({ out, returned: 30, after: [20, 180] }, { taboos: [WORD, CLOSE], truth: 1 }))).toEqual([
            'Out! alice breaks the true taboo and pays 100 million to bob',
            '30 million taken after the taboo go back to bob',
            'Taboo 2 was true',
        ]);
    });

    test.each<[OutCause, string]>([
        [OutCause.SPLIT, 'Out! bob does not reveal the split of the trunks and pays 80 million to alice'],
        [OutCause.WITHHELD, 'Out! bob does not reveal the true taboo in time and pays 80 million to alice'],
        [OutCause.CHEATED, 'Out! bob reveals something else than what was sealed and pays 80 million to alice'],
    ])('should tell the defender out, its true taboo unknown: %s', (cause: OutCause, text: string) => {
        expect(linesOf(settled({ out: { player: 1, cause, act: null, paid: 80 } }, { truth: undefined }))).toEqual([text, 'The true taboo stays unknown']);
    });

    test('should tell a card missed, without any taboo', () => {
        expect(linesOf(settled({ out: { player: 1, cause: OutCause.MISSED, act: null, paid: 100 } }, { taboos: [], truth: undefined })))
            .toEqual(['Out! bob gives no card in time and pays 100 million to alice']);
    });
});

describe('resultText', () => {
    test.each<[ThreeTaboosResult, string]>([
        [{ winner: 1, end: MatchEnd.ATTACKS, money: [60, 140], outs: [1, 0] }, 'bob wins, 140 million to 60 million'],
        [{ winner: 0, end: MatchEnd.OUTS, money: [200, 0], outs: [0, 2] }, 'alice wins: bob is out twice'],
    ])('should tell the end of the match %o', (result: ThreeTaboosResult, text: string) => {
        expect(translated(resultText(result, NAMES))).toEqual(text);
    });
});
