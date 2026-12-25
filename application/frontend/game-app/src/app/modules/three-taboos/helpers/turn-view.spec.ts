import { TestBed } from '@angular/core/testing';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { translated } from '@testing/translatable-text.helper';
import { beforeEach, describe, expect, test } from 'vitest';
import { Trunk } from '../classes/rules/attack';
import { Taboo, TabooKind } from '../classes/rules/taboo';
import { SettledTurn, ThreeTaboosEvent, ThreeTaboosEventKind, ThreeTaboosGameState } from '../classes/rules/three-taboos-game-state';
import { THREE_TABOOS_RULES } from '../classes/rules/three-taboos-rules';
import {
    liveTurn, RevealStage, settledTurn, SlipView, TABOO_REVEAL, TabooReveal, TabooState, TabooView, TrunkView, TurnSecrets, TurnView,
} from './turn-view';

const { APPLIED } = Applied;
const { LEFT, RIGHT } = Trunk;
const { SUSPENSE, OPENED, SETTLED } = RevealStage;
const { PUBLIC, BROKEN, TRUE, DUMMY } = TabooState;

const TAKE_OVER: Taboo = { kind: TabooKind.TAKE_OVER, param: 20 };
const CLOSE: Taboo = { kind: TabooKind.CLOSE, param: null };
const WORD: Taboo = { kind: TabooKind.WORD, param: 'gold' };
const CARD: ReadonlyArray<Taboo> = [TAKE_OVER, CLOSE, WORD];
const [GUARDED, CLOSED, WORDED] = [0, 1, 2];
/** The players of the first turn */
const [ATTACKER, DEFENDER] = [0, 1];

/** The offensive words of the local player, masked */
const mask = (text: string): string => text.replace('gold', 'g***');
const statesOf = ({ taboos }: TurnView): ReadonlyArray<TabooState> => taboos.map(({ state }: TabooView) => state);
/** The numbers of the taboos the local player made true */
const mineOf = ({ taboos }: TurnView): ReadonlyArray<number> => taboos.flatMap(({ mine }: TabooView, index: number) => mine ? [index + 1] : []);
/** The slip of the envelope, as the player reads it */
const slipOf = ({ slip }: TurnView): readonly [string, string] | null => slip && [(slip as SlipView).mark, translated((slip as SlipView).text)];
const trunk = (side: Trunk, amount: number | null, open: boolean = false, secret: boolean = false): TrunkView => ({ trunk: side, open, amount, secret, forced: false, bare: false });

describe('the turn on the table', () => {
    let match: ThreeTaboosGameState;
    let now: number;

    const live = (secrets: TurnSecrets | null = null): TurnView => liveTurn(match, secrets, mask);
    /** The last turn over, at a stage of its reveal */
    const told = (stage: RevealStage, me: number | null = null): TurnView => {
        const events: ReadonlyArray<ThreeTaboosEvent> = match.events();
        const last = events.filter(({ kind }: ThreeTaboosEvent) => kind === ThreeTaboosEventKind.SETTLED).at(-1) as SettledTurn;
        return settledTurn(last, events, stage, me, mask);
    };

    /** The defender gives its card, read by the attacker */
    function carded(taboos: ReadonlyArray<Taboo> = CARD): void {
        expect(match.card(match.defender(), taboos, now)).toEqual(APPLIED);
        now += THREE_TABOOS_RULES.readTime * 1000;
    }

    /** The first trunk opened, the split revealed at once */
    function opened(side: Trunk, left: number): void {
        expect(match.openTrunk(match.attacker(), side, now)).toEqual(APPLIED);
        expect(match.split(match.defender(), left, now)).toEqual(APPLIED);
    }

    function taken(side: Trunk, amount: number): void {
        expect(match.takeFrom(match.attacker(), side, amount, now)).toEqual(APPLIED);
    }

    /** The attacker finishes, then the defender reveals its true taboo */
    function finished(truth: number | null): void {
        expect(match.finish(match.attacker(), now)).toEqual(APPLIED);
        expect(match.reveal(match.defender(), truth)).toEqual(APPLIED);
    }

    beforeEach(() => {
        match = new ThreeTaboosGameState(THREE_TABOOS_RULES, { attacks: 3, attackTime: 120 }, ATTACKER);
        now = 0;
    });

    test('should hold for each stage of the reveal the time to read it', () => {
        const { suspense, opened: open, settled }: Readonly<TabooReveal> = TestBed.inject(TABOO_REVEAL);
        expect([suspense, open, settled].every((time: number) => time > 0)).toBe(true);
    });

    describe('in progress', () => {
        test('should show the trunks shut, what they hold unknown, until the card comes', () => {
            expect(live()).toEqual({
                turn: 0, attacker: ATTACKER, defender: DEFENDER, taboos: [], slip: null,
                trunks: [trunk(LEFT, null), trunk(RIGHT, null)], stock: 100, money: [100, 100], outs: [0, 0], gains: null, out: null,
            });
        });

        test('should show the taboos of the card, its word masked, the ones binding both players told', () => {
            // When
            carded();

            // Then
            expect(live().taboos.map(({ text, both, state, mine }: TabooView) => [translated(text), both, state, mine])).toEqual([
                ['Take more than 20 million at once', false, PUBLIC, false],
                ['Close a trunk', false, PUBLIC, false],
                ['Write the word “g***”', true, PUBLIC, false],
            ]);
            expect(live().trunks).toEqual([trunk(LEFT, null), trunk(RIGHT, null)]);
        });

        test('should show its secrets to the defender only: the true taboo, and the split until everyone knows it', () => {
            // Given
            carded();
            const secrets: TurnSecrets = { truth: CLOSED, left: 70 };

            // Then
            expect(mineOf(live(secrets))).toEqual([2]);
            expect(live(secrets).trunks).toEqual([trunk(LEFT, 70, false, true), trunk(RIGHT, 30, false, true)]);
            expect(mineOf(live({ truth: null, left: 0 }))).toEqual([]);
            expect(live({ truth: null, left: 0 }).trunks).toEqual([{ ...trunk(LEFT, 0, false, true), bare: true }, trunk(RIGHT, 100, false, true)]);

            // When a first trunk opens
            expect(match.openTrunk(ATTACKER, RIGHT, now)).toEqual(APPLIED);

            // Then the others wait for the split, its lock forced
            expect(live().trunks).toEqual([trunk(LEFT, null), { ...trunk(RIGHT, null), forced: true }]);
            expect(live(secrets).trunks).toEqual([trunk(LEFT, 70, false, true), { ...trunk(RIGHT, 30, false, true), forced: true }]);

            // When
            expect(match.split(DEFENDER, 70, now)).toEqual(APPLIED);

            // Then
            [null, secrets].forEach((known: TurnSecrets | null) =>
                expect(live(known).trunks).toEqual([trunk(LEFT, 70), trunk(RIGHT, 30, true)]));
        });

        test('should move the money taken at once, and tell the taboos broken', () => {
            // Given
            carded();
            opened(LEFT, 70);

            // When
            taken(LEFT, 20);
            expect(match.openTrunk(ATTACKER, RIGHT, now)).toEqual(APPLIED);
            taken(RIGHT, 30);
            expect(match.closeTrunk(ATTACKER, LEFT, now)).toEqual(APPLIED);

            // Then
            expect(live().trunks).toEqual([trunk(LEFT, 50), trunk(RIGHT, 0, true)]);
            expect([live().stock, live().money, live().gains, live().slip]).toEqual([100, [150, 50], null, null]);
            expect(statesOf(live())).toEqual([BROKEN, BROKEN, PUBLIC]);
        });
    });

    test('should force the lock of a trunk until the split is known, a trunk empty from the start told', () => {
        // Given
        carded();
        expect(match.openTrunk(ATTACKER, LEFT, now)).toEqual(APPLIED);

        // Then it stays shut, its opening asked
        expect(live().trunks).toEqual([{ ...trunk(LEFT, null), forced: true }, trunk(RIGHT, null)]);

        // When
        expect(match.split(DEFENDER, 0, now)).toEqual(APPLIED);

        // Then
        expect(live().trunks).toEqual([{ ...trunk(LEFT, 0, true), bare: true }, trunk(RIGHT, 100)]);

        // When the other one is emptied
        expect(match.openTrunk(ATTACKER, RIGHT, now)).toEqual(APPLIED);
        taken(RIGHT, 100);

        // Then it held some
        expect(live().trunks[1]).toEqual(trunk(RIGHT, 0, true));
    });

    describe('over', () => {
        test('should open the envelope on the true taboo, then settle: what was taken by breaking it, or after, goes back', () => {
            // Given a take too large, then others before the reveal
            carded();
            opened(LEFT, 70);
            taken(LEFT, 10);
            taken(LEFT, 30);
            taken(LEFT, 5);
            expect(match.reveal(DEFENDER, GUARDED)).toEqual(APPLIED);

            // When the envelope is sealed
            const sealed: TurnView = told(SUSPENSE);

            // Then the turn still shows, the next one waiting
            expect([sealed.turn, sealed.attacker, sealed.defender, slipOf(sealed)]).toEqual([0, ATTACKER, DEFENDER, null]);
            expect(statesOf(sealed)).toEqual([BROKEN, PUBLIC, PUBLIC]);
            expect(sealed.taboos.map(({ both }: TabooView) => both)).toEqual([false, false, true]);
            expect(translated(sealed.taboos[WORDED].text)).toEqual('Write the word “g***”');
            expect(sealed.trunks).toEqual([trunk(LEFT, 25, true), trunk(RIGHT, 30)]);
            expect([sealed.money, sealed.outs, sealed.gains]).toEqual([[145, 55], [0, 0], null]);

            // When it opens
            const open: TurnView = told(OPENED);

            // Then
            expect([slipOf(open), statesOf(open)]).toEqual([['1', 'Taboo 1 was true'], [TRUE, DUMMY, DUMMY]]);
            expect(open.trunks).toEqual([trunk(LEFT, 60, true), trunk(RIGHT, 30)]);
            expect([open.money, open.outs, open.gains]).toEqual([[110, 90], [0, 0], null]);

            // When it settles
            const over: TurnView = told(SETTLED);

            // Then the attacker pays its out
            expect([slipOf(over), statesOf(over)]).toEqual([['1', 'Taboo 1 was true'], [TRUE, DUMMY, DUMMY]]);
            expect([over.money, over.outs, over.gains]).toEqual([[10, 190], [1, 0], [-100, 100]]);
            expect([sealed.out, open.out, over.out]).toEqual([null, null, ATTACKER]);
            expect(over.trunks).toEqual([trunk(LEFT, 60, true), trunk(RIGHT, 30)]);
        });

        test('should keep the trunk forced shut, its split never told', () => {
            // Given
            carded();
            expect(match.openTrunk(ATTACKER, LEFT, now)).toEqual(APPLIED);
            expect(match.close()).toEqual(APPLIED);

            // Then its lock is let go once the envelope opens
            expect(told(SUSPENSE).trunks).toEqual([{ ...trunk(LEFT, null), forced: true }, trunk(RIGHT, null)]);
            for (const stage of [OPENED, SETTLED]) {
                expect(told(stage).trunks).toEqual([trunk(LEFT, null), trunk(RIGHT, null)]);
            }
        });

        test('should keep the true taboo told to its defender only, until the envelope opens', () => {
            // Given
            carded();
            finished(CLOSED);

            // Then
            expect([null, ATTACKER, DEFENDER].map((me: number | null) => mineOf(told(SUSPENSE, me)))).toEqual([[], [], [2]]);
            expect(mineOf(told(OPENED, DEFENDER))).toEqual([]);
        });

        test('should tell a bluff, the attacker keeping all it took', () => {
            // Given
            carded();
            opened(RIGHT, 40);
            taken(RIGHT, 50);
            finished(null);

            // Then
            expect([slipOf(told(OPENED)), statesOf(told(OPENED))]).toEqual([['–', 'No taboo was true: a bluff'], [DUMMY, DUMMY, DUMMY]]);
            expect(told(SETTLED)).toMatchObject({ money: [150, 50], outs: [0, 0], gains: null, trunks: [trunk(LEFT, 40), trunk(RIGHT, 10, true)] });
        });

        test('should tell the truth nobody knows when the defender does not reveal it', () => {
            // Given no trunk was opened
            carded();
            expect(match.finish(ATTACKER, now)).toEqual(APPLIED);
            expect(match.close()).toEqual(APPLIED);

            // Then
            const over: TurnView = told(SETTLED);
            expect([slipOf(over), statesOf(over)]).toEqual([['?', 'The true taboo stays unknown'], [PUBLIC, PUBLIC, PUBLIC]]);
            expect([over.trunks, over.money, over.outs, over.gains]).toEqual([[trunk(LEFT, null), trunk(RIGHT, null)], [200, 0], [0, 1], [100, -100]]);
        });

        test('should show no envelope without a card', () => {
            // Given
            expect(match.close()).toEqual(APPLIED);

            // Then
            expect(told(SETTLED)).toEqual({
                turn: 0, attacker: ATTACKER, defender: DEFENDER, taboos: [], slip: null,
                trunks: [trunk(LEFT, null), trunk(RIGHT, null)], stock: 100, money: [200, 0], outs: [0, 1], gains: [100, -100], out: DEFENDER,
            });
        });

        test('should move no money for an out of a player without any', () => {
            // Given all the money of the defender taken, which then writes its word
            carded();
            opened(LEFT, 100);
            taken(LEFT, 100);
            expect(match.say(DEFENDER, 'My gold!', now)).toEqual(APPLIED);
            expect(match.reveal(DEFENDER, WORDED)).toEqual(APPLIED);

            // Then
            expect(told(SETTLED)).toMatchObject({ money: [200, 0], outs: [0, 1], gains: null });
        });

        test('should count the outs up to the turn told, its own once it settles', () => {
            // Given a player out as the attacker, then as the defender, its card missed
            carded();
            opened(LEFT, 70);
            taken(LEFT, 40);
            expect(match.reveal(DEFENDER, GUARDED)).toEqual(APPLIED);
            expect(match.close()).toEqual(APPLIED);

            // Then
            const outs = (stage: RevealStage): ReadonlyArray<number> => told(stage).outs;
            expect([match.outs(), outs(SUSPENSE), outs(OPENED), outs(SETTLED)]).toEqual([[2, 0], [1, 0], [1, 0], [2, 0]]);
        });

        test('should show the split of its own turn', () => {
            // Given
            carded();
            opened(LEFT, 70);
            taken(LEFT, 20);
            finished(null);
            carded();
            opened(RIGHT, 50);
            taken(RIGHT, 15);
            finished(null);

            // Then the players swapped their roles
            const over: TurnView = told(SETTLED);
            expect([over.turn, over.attacker, over.defender, over.money]).toEqual([1, 1, 0, [105, 95]]);
            expect(over.trunks).toEqual([trunk(LEFT, 50), trunk(RIGHT, 55, true)]);
        });
    });
});
