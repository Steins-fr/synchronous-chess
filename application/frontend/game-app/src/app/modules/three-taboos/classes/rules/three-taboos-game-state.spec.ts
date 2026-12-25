import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { Act, ActKind, Trunk } from './attack';
import { OutCause } from './settlement';
import { Taboo, TabooFamily, TabooKind, TrunkChoice } from './taboo';
import { MatchEnd, SettledTurn, ThreeTaboosEvent, ThreeTaboosEventKind, ThreeTaboosGameState, ThreeTaboosPhase } from './three-taboos-game-state';
import { THREE_TABOOS_RULES } from './three-taboos-rules';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const { APPLIED, ILLEGAL, IGNORED } = Applied;
const { COMPOSING, ATTACK, SPLITTING, REVEALING, OVER } = ThreeTaboosPhase;
const { LEFT, RIGHT } = Trunk;

const OPEN_LEFT: Taboo = { kind: TabooKind.OPEN, param: TrunkChoice.LEFT };
const TAKE_OVER: Taboo = { kind: TabooKind.TAKE_OVER, param: 20 };
const CLOSE: Taboo = { kind: TabooKind.CLOSE, param: null };
const FINISH: Taboo = { kind: TabooKind.FINISH, param: null };
const TIME_OUT: Taboo = { kind: TabooKind.TIME_OUT, param: null };
const WORD: Taboo = { kind: TabooKind.WORD, param: 'gold' };
const QUESTION: Taboo = { kind: TabooKind.QUESTION, param: null };
/** A guard, a way and a word: the indexes of the true taboo of most turns */
const CARD: ReadonlyArray<Taboo> = [TAKE_OVER, CLOSE, WORD];
const [GUARDED, , WORDED] = [0, 1, 2];

/** The reading of the card, then the attack and its grace */
const READ: number = 5000;
const END: number = READ + 122_000;

describe('ThreeTaboosGameState', () => {
    let match: ThreeTaboosGameState;
    /** When the turn began, on the chain */
    let start: number;

    /** The attacker is the player 0 in the first turn, then the players by turns */
    function game(attacks: number = 3, first: number = 0, attackTime: number = 120): ThreeTaboosGameState {
        return new ThreeTaboosGameState(THREE_TABOOS_RULES, { attacks, attackTime }, first);
    }

    /** The defender gives its card, read by the attacker: the attack is on */
    function carded(taboos: ReadonlyArray<Taboo> = CARD): void {
        start += 200_000;
        expect(match.card(match.defender(), taboos, start)).toEqual(APPLIED);
    }

    /** The first trunk opened, the split revealed at once */
    function opened(trunk: Trunk = LEFT, left: number = Math.floor(match.money()[match.defender()] / 2)): void {
        expect(match.openTrunk(match.attacker(), trunk, start + READ)).toEqual(APPLIED);
        expect(match.split(match.defender(), left, start + READ)).toEqual(APPLIED);
    }

    /** A turn of the match: the attacker takes an amount of the left trunk, holding everything, then finishes */
    function turn(amount: number, truth: number | null = null, taboos: ReadonlyArray<Taboo> = CARD): void {
        carded(taboos);
        opened(LEFT, match.money()[match.defender()]);
        for (let taken: number = 0; taken < amount; taken += 20) {
            match.takeFrom(match.attacker(), LEFT, Math.min(20, amount - taken), start + READ + 1000);
        }
        match.finish(match.attacker(), start + READ + 60_000);
        expect(match.reveal(match.defender(), truth)).toEqual(APPLIED);
    }

    const settledTurn = (): SettledTurn =>
        match.events().filter((event: Readonly<ThreeTaboosEvent>) => event.kind === ThreeTaboosEventKind.SETTLED).at(-1) as SettledTurn;
    const kindsOf = (acts: ReadonlyArray<Act>): ReadonlyArray<ActKind> => acts.map(({ kind }: Act) => kind);

    beforeEach(() => {
        match = game();
        start = 0;
    });

    // The money only changes hands, whatever the turn told
    afterEach(() => {
        expect(match.money()[0] + match.money()[1]).toEqual(200);
        expect(Math.min(...match.money())).toBeGreaterThanOrEqual(0);
    });

    describe('a turn', () => {
        test.each([0, 1])('should wait for the card of the defender, player %i attacking first', (first: number) => {
            // When
            match = game(3, first);

            // Then
            expect([match.phase(), match.turn(), match.step(), match.phaseTime()]).toEqual([COMPOSING, 0, 0, 120]);
            expect([match.attacker(), match.defender(), match.awaited()]).toEqual([first, 1 - first, [1 - first]]);
            expect([match.money(), match.outs(), match.spent()]).toEqual([[100, 100], [0, 0], [[], []]]);
            expect(match.cardContext()).toEqual({ money: 100, attackTime: 120, reduced: false });
            expect([match.attack(), match.trunks(), match.breaks(), match.events(), match.result(), match.suddenDeath()]).toEqual([null, null, [], [], null, false]);
        });

        test('should go from the card to the attack, the split, the end, the true taboo, then swap the roles', () => {
            // When the defender gives its card
            carded();

            // Then no player is awaited: the clock of the attack ends it
            expect([match.phase(), match.step(), match.awaited(), match.phaseTime()]).toEqual([ATTACK, 1, [], 120]);
            expect(match.attack()).toEqual({ taboos: CARD, startedAt: start + READ, pausedAt: null, left: null, acts: [] });

            // When the attacker opens a first trunk, 10 seconds after the start
            expect(match.openTrunk(0, RIGHT, start + READ + 10_000)).toEqual(APPLIED);

            // Then the split is awaited
            expect([match.phase(), match.step(), match.awaited(), match.phaseTime(), match.trunks()]).toEqual([SPLITTING, 2, [1], 15, null]);

            // When it comes 4 seconds later
            expect(match.split(1, 70, start + READ + 14_000)).toEqual(APPLIED);

            // Then these seconds are given back to the attacker
            expect([match.phase(), match.step(), match.trunks()]).toEqual([ATTACK, 3, { left: 70, right: 30 }]);
            expect(match.attack()).toMatchObject({ startedAt: start + READ + 4000, pausedAt: null, left: 70 });

            // When it takes some money, opens the other trunk, and finishes
            expect(match.takeFrom(0, RIGHT, 20, start + READ + 15_000)).toEqual(APPLIED);
            expect(match.openTrunk(0, LEFT, start + READ + 16_000)).toEqual(APPLIED);
            expect([match.phase(), match.money(), match.trunks()]).toEqual([ATTACK, [120, 80], { left: 70, right: 10 }]);
            expect(match.finish(0, start + READ + 20_000)).toEqual(APPLIED);

            // Then the true taboo is awaited
            expect([match.phase(), match.step(), match.awaited(), match.phaseTime()]).toEqual([REVEALING, 4, [1], 15]);
            expect(match.breaks()).toEqual([null, null, null]);

            // When it is revealed, unbroken
            expect(match.reveal(1, GUARDED)).toEqual(APPLIED);

            // Then the other player attacks
            expect([match.phase(), match.step(), match.turn(), match.attacker(), match.awaited()]).toEqual([COMPOSING, 5, 1, 1, [0]]);
            expect([match.money(), match.outs(), match.attack(), match.cardContext().money]).toEqual([[120, 80], [0, 0], null, 120]);
            const acts: ReadonlyArray<Act> = [
                { kind: ActKind.OPEN, player: 0, at: 10_000, trunk: RIGHT },
                { kind: ActKind.TAKE, player: 0, at: 11_000, trunk: RIGHT, amount: 20 },
                { kind: ActKind.OPEN, player: 0, at: 12_000, trunk: LEFT },
                { kind: ActKind.FINISH, player: 0, at: 16_000 },
            ];
            const { CARD: card, ACT: act, SPLIT: split, SETTLED: settled } = ThreeTaboosEventKind;
            expect(match.events()).toEqual([
                { kind: card, turn: 0, defender: 1, taboos: CARD },
                { kind: act, turn: 0, act: acts[0] },
                { kind: split, turn: 0, defender: 1, left: 70, right: 30 },
                ...acts.slice(1).map((done: Act) => ({ kind: act, turn: 0, act: done })),
                { kind: settled, turn: 0, attacker: 0, taboos: CARD, truth: GUARDED, reduced: false,
                    settlement: { out: null, acts, done: acts, returned: 0, before: [100, 100], after: [120, 80] } },
            ]);
        });

        test('should refuse a card against the rules, and the one of the attacker', () => {
            // When - Then
            expect(match.card(0, CARD, 1000)).toEqual(ILLEGAL);
            expect(match.card(1, [CLOSE, CLOSE, WORD], 1000)).toEqual(ILLEGAL);
            expect([match.phase(), match.step()]).toEqual([COMPOSING, 0]);

            // When a second one comes
            carded();
            expect(match.card(1, CARD, start)).toEqual(IGNORED);
        });

        test('should count nothing before the card is read', () => {
            // Given
            carded();

            // When - Then
            const early: number = start + READ - 1;
            expect([match.openTrunk(0, LEFT, early), match.finish(0, early), match.say(0, 'gold', early)]).toEqual([IGNORED, IGNORED, IGNORED]);
            expect(match.attack()?.acts).toEqual([]);
        });

        test('should ignore an act changing nothing, and refuse the ones of the defender', () => {
            // Given
            carded();
            const now: number = start + READ;

            // When - Then
            expect([match.closeTrunk(0, LEFT, now), match.takeFrom(0, LEFT, 1, now)]).toEqual([IGNORED, IGNORED]);
            expect([match.openTrunk(1, LEFT, now), match.closeTrunk(1, LEFT, now), match.takeFrom(1, LEFT, 1, now), match.finish(1, now)])
                .toEqual([ILLEGAL, ILLEGAL, ILLEGAL, ILLEGAL]);

            // Given a trunk open, the split awaited
            match.openTrunk(0, LEFT, now);
            expect([match.takeFrom(0, LEFT, 1, now), match.finish(0, now), match.split(0, 50, now)]).toEqual([IGNORED, IGNORED, IGNORED]);
            match.split(1, 50, now);

            // Then what it holds is the most to take
            expect([match.openTrunk(0, LEFT, now), match.takeFrom(0, LEFT, 51, now), match.takeFrom(0, LEFT, 0, now), match.takeFrom(0, RIGHT, 1, now)])
                .toEqual([IGNORED, IGNORED, IGNORED, IGNORED]);
            expect(match.takeFrom(0, LEFT, 50, now)).toEqual(APPLIED);
            expect(match.takeFrom(0, LEFT, 1, now)).toEqual(IGNORED);
            expect(match.closeTrunk(0, LEFT, now)).toEqual(APPLIED);
            expect(match.split(1, 50, now)).toEqual(IGNORED);
        });

        test('should ignore everything out of an attack', () => {
            expect([match.openTrunk(0, LEFT, 0), match.say(0, 'gold', 0), match.split(1, 50, 0), match.reveal(1, null), match.refuse(1)])
                .toEqual([IGNORED, IGNORED, IGNORED, IGNORED, IGNORED]);
        });
    });

    describe('the time', () => {
        test('should end the attack once its time and its grace are over, the next card of the attacker reduced', () => {
            // Given
            carded();
            opened();

            // When
            match.elapse(start + END - 1);
            expect(match.phase()).toEqual(ATTACK);
            match.elapse(start + END);

            // Then
            expect(match.phase()).toEqual(REVEALING);
            expect(match.finish(0, start + END)).toEqual(IGNORED);
            expect(match.attack()?.acts.at(-1)).toEqual({ kind: ActKind.TIME_UP, player: 0, at: 120_000 });

            // When
            match.reveal(1, null);

            // Then its card holds 2 taboos, for this turn only
            expect([match.reduced(), match.defender(), match.cardContext().reduced, settledTurn().reduced]).toEqual([true, 0, true, true]);
            expect(match.card(0, CARD, start)).toEqual(ILLEGAL);
            turn(0, null, [CLOSE, WORD]);
            expect(match.reduced()).toBe(false);
        });

        test('should last the time of the settings', () => {
            // Given
            match = game(3, 0, 60);
            expect(match.cardContext().attackTime).toEqual(60);
            carded();
            expect(match.phaseTime()).toEqual(60);

            // When
            match.elapse(start + READ + 61_999);
            expect(match.phase()).toEqual(ATTACK);
            match.elapse(start + READ + 62_000);

            // Then
            expect(match.attack()?.acts).toEqual([{ kind: ActKind.TIME_UP, player: 0, at: 60_000 }]);
        });

        test('should count the messages until the time every page shows over, none in its grace nor once the attack is over', () => {
            // Given
            carded();

            // When - Then
            expect(match.say(0, 'Hello', start + READ + 119_999)).toEqual(APPLIED);
            expect(match.say(1, 'gold', start + READ + 120_000)).toEqual(IGNORED);
            match.finish(0, start + READ + 121_000);
            expect(match.say(1, 'gold', start + READ + 121_000)).toEqual(IGNORED);
            expect(match.breaks()).toEqual([null, null, null]);
        });

        test('should date a finish within the grace at the end', () => {
            // Given
            carded();

            // When
            match.finish(0, start + END - 1);

            // Then
            expect(match.attack()?.acts).toEqual([{ kind: ActKind.FINISH, player: 0, at: 120_000 }]);
        });

        test('should hold the clock while the split is awaited, the messages counting', () => {
            // Given
            carded();
            match.openTrunk(0, LEFT, start + READ + 1000);

            // When
            match.elapse(start + END + 10_000);
            expect(match.say(1, 'My gold', start + READ + 9000)).toEqual(APPLIED);

            // Then
            expect(match.phase()).toEqual(SPLITTING);
            expect(match.attack()?.acts.at(-1)).toEqual({ kind: ActKind.SAY, player: 1, at: 1000, text: 'My gold' });
            expect(match.breaks()).toEqual([null, null, 1]);
        });
    });

    describe('an out', () => {
        test('should void the act breaking the true taboo and the ones after it, the loot before it kept', () => {
            // Given a rich attacker
            turn(60);
            turn(0);
            expect(match.money()).toEqual([160, 40]);
            carded([{ kind: TabooKind.TAKE_OVER, param: 5 }, CLOSE, WORD]);
            opened(LEFT, 40);
            const now: number = start + READ + 1000;

            // When it takes 5, breaks the taboo with 10, then takes 20 more before the reveal comes
            [5, 10, 20].forEach((amount: number) => match.takeFrom(0, LEFT, amount, now));
            expect([match.money(), match.breaks()]).toEqual([[195, 5], [2, null, null]]);
            expect(match.reveal(1, GUARDED)).toEqual(APPLIED);

            // Then it keeps 5 and pays 100
            const { settlement, truth } = settledTurn();
            expect(match.money()).toEqual([65, 135]);
            expect(settlement).toMatchObject({ out: { player: 0, cause: OutCause.BROKE, act: 2, paid: 100 }, returned: 30, before: [160, 40], after: [65, 135] });
            expect([kindsOf(settlement.acts), truth]).toEqual([[ActKind.OPEN, ActKind.TAKE, ActKind.TAKE], GUARDED]);
            expect([match.outs(), match.phase(), match.turn()]).toEqual([[1, 0], COMPOSING, 3]);
        });

        test('should take the first player breaking a word, the defender included', () => {
            // Given
            carded();

            // When both write it
            match.say(1, 'Leave my gold', start + READ);
            match.say(0, 'Gold!', start + READ + 1);
            match.reveal(1, WORDED);

            // Then the defender pays all it has, less than the fine
            expect(settledTurn().settlement.out).toEqual({ player: 1, cause: OutCause.BROKE, act: 0, paid: 100 });
            expect([match.money(), match.outs()]).toEqual([[200, 0], [0, 1]]);
        });

        test('should judge alike a true taboo revealed at once, or once the attack is over', () => {
            // Given the same acts, the trunk closed first
            const verdicts: unknown[] = [true, false].map((atOnce: boolean) => {
                match = game();
                start = 0;
                carded();
                opened();
                match.closeTrunk(0, LEFT, start + READ + 1);
                if (!atOnce) {
                    match.openTrunk(0, LEFT, start + READ + 2);
                    match.takeFrom(0, LEFT, 50, start + READ + 3);
                    match.elapse(start + END);
                }
                // When
                match.reveal(1, 1);
                return [match.money(), match.outs(), match.reduced(), settledTurn().settlement.out, kindsOf(settledTurn().settlement.acts)];
            });

            // Then
            expect(verdicts[0]).toEqual(verdicts[1]);
            expect(verdicts[0]).toEqual([[0, 200], [1, 0], false, { player: 0, cause: OutCause.BROKE, act: 1, paid: 100 }, [ActKind.OPEN, ActKind.CLOSE]]);
        });

        test('should not reduce the card of an attacker out for letting the time run out', () => {
            // Given
            carded([OPEN_LEFT, CLOSE, TIME_OUT]);

            // When
            match.elapse(start + END);
            match.reveal(1, 2);

            // Then
            expect([match.outs(), match.reduced()]).toEqual([[1, 0], false]);
        });

        test('should not reduce the card of an attacker whose time ran out after an out of the defender', () => {
            // Given
            carded();

            // When
            match.say(1, 'gold', start + READ);
            match.elapse(start + END);
            match.reveal(1, WORDED);

            // Then
            expect([match.outs(), match.reduced()]).toEqual([[0, 1], false]);
        });

        test('should take no more than the money left once the loot changed hands', () => {
            // Given
            carded();
            opened();
            match.takeFrom(0, LEFT, 30, start + READ);
            match.finish(0, start + READ);

            // When
            match.close();

            // Then
            expect([settledTurn().settlement.out?.paid, match.money()]).toEqual([70, [200, 0]]);
        });

        test('should put out a defender stopping an attack which goes on, its split told', () => {
            // Given
            carded();
            opened();
            expect(match.reveal(0, WORDED)).toEqual(IGNORED);

            // When
            expect(match.reveal(1, WORDED)).toEqual(ILLEGAL);

            // Then
            expect(settledTurn()).toMatchObject({ truth: WORDED, settlement: { out: { player: 1, cause: OutCause.CHEATED, paid: 100 } } });
        });

        test('should reveal a trunk forbidden instead of its split', () => {
            // Given
            carded([OPEN_LEFT, CLOSE, WORD]);
            match.openTrunk(0, LEFT, start + READ);

            // When
            expect(match.reveal(1, 0)).toEqual(APPLIED);

            // Then
            expect([match.phase(), match.outs()]).toEqual([COMPOSING, [1, 0]]);
            expect(match.split(1, 50, start + READ)).toEqual(IGNORED);
        });

        test('should put out the defender missing its card, revealing late or never, the loot kept', () => {
            // When it gives no card
            expect(match.close()).toEqual(APPLIED);
            expect(settledTurn()).toMatchObject({ taboos: [], truth: undefined, settlement: { out: { player: 1, cause: OutCause.MISSED, act: null, paid: 100 }, acts: [] } });
            expect([match.money(), match.turn(), match.attacker()]).toEqual([[200, 0], 1, 1]);

            // When the other one, rich, does not reveal its true taboo
            carded();
            opened(LEFT, 150);
            expect(match.events().at(-1)).toMatchObject({ kind: ThreeTaboosEventKind.SPLIT, left: 150, right: 50 });
            expect(match.close()).toEqual(IGNORED);
            match.takeFrom(1, LEFT, 30, start + READ);
            match.finish(1, start + READ);
            expect(match.close()).toEqual(APPLIED);

            // Then it pays the fine, over the loot
            expect(settledTurn().settlement).toMatchObject({ out: { player: 0, cause: OutCause.WITHHELD, act: null, paid: 100 }, returned: 0 });
            expect(match.money()).toEqual([70, 130]);
        });

        test.each<[string, OutCause, Applied, (now: number) => Applied]>([
            ['no split', OutCause.SPLIT, APPLIED, () => match.close()],
            ['a false split', OutCause.CHEATED, APPLIED, () => match.refuse(1)],
            ['a split over its money', OutCause.CHEATED, ILLEGAL, (now: number) => match.split(1, 141, now)],
            ['a taboo unbroken', OutCause.CHEATED, ILLEGAL, () => match.reveal(1, GUARDED)],
            ['no true taboo, the attack going on', OutCause.CHEATED, ILLEGAL, () => match.reveal(1, null)],
            ['a taboo out of its card', OutCause.CHEATED, ILLEGAL, () => match.reveal(1, 3)],
            ['a taboo which is none', OutCause.CHEATED, ILLEGAL, () => match.reveal(1, 'length')],
            ['a taboo in text', OutCause.CHEATED, ILLEGAL, () => match.reveal(1, '0')],
        ])('should take all the money of a defender revealing %s', (_: string, cause: OutCause, applied: Applied, cheat: (now: number) => Applied) => {
            // Given a defender with 140 million
            turn(0);
            turn(40);
            carded();
            match.openTrunk(0, LEFT, start + READ);

            // When - Then
            expect(match.refuse(0)).toEqual(IGNORED);
            expect(cheat(start + READ)).toEqual(applied);
            expect(settledTurn().settlement.out).toEqual({ player: 1, cause, act: null, paid: 140 });
            expect([match.money(), match.outs(), match.turn()]).toEqual([[200, 0], [0, 1], 3]);
        });
    });

    describe('the families', () => {
        test('should spend the family of each true taboo of a player, until a player is out', () => {
            // Given a true guard of the player 1, unbroken, then none of the player 0
            turn(0, GUARDED);
            turn(0);
            expect(match.spent()).toEqual([[], [TabooFamily.GUARD]]);

            // When the player 1 uses the family again, as a dummy, a word the true one
            turn(0, WORDED);
            expect(match.spent()).toEqual([[], [TabooFamily.GUARD, TabooFamily.TALK]]);

            // Then an out gives the families back to both players
            match.close();
            expect(match.spent()).toEqual([[], []]);
        });

        test('should put out a defender whose true taboo is of a family spent', () => {
            // Given
            turn(0, GUARDED);
            turn(0);
            carded();
            match.finish(0, start + READ);

            // When
            expect(match.reveal(1, GUARDED)).toEqual(ILLEGAL);

            // Then
            expect(settledTurn()).toMatchObject({ truth: undefined, settlement: { out: { player: 1, cause: OutCause.CHEATED, paid: 100 } } });
        });
    });

    describe('the end', () => {
        test('should give the match to the player with the more money, once both attacked as many times', () => {
            // Given
            match = game(2);
            [20, 0, 0].forEach((amount: number) => turn(amount));
            expect(match.result()).toBeNull();

            // When
            turn(10);

            // Then
            expect([match.phase(), match.awaited(), match.turn(), match.step()]).toEqual([OVER, [], 3, 20]);
            expect(match.result()).toEqual({ winner: 0, end: MatchEnd.ATTACKS, money: [110, 90], outs: [0, 0] });
            expect([match.close(), match.card(0, CARD, start), match.finish(1, start)]).toEqual([IGNORED, IGNORED, IGNORED]);
        });

        test('should give one more attack to both players tied, until their money differs', () => {
            // Given
            match = game(2);
            [0, 0, 20, 20].forEach((amount: number) => turn(amount));
            expect([match.phase(), match.turn(), match.suddenDeath(), match.result()]).toEqual([COMPOSING, 4, true, null]);

            // When
            turn(0);
            expect(match.phase()).toEqual(COMPOSING);
            turn(20);

            // Then
            expect(match.result()).toEqual({ winner: 1, end: MatchEnd.ATTACKS, money: [80, 120], outs: [0, 0] });
        });

        test('should give its attack to the other player, the first one of the sudden death taking some money', () => {
            // Given
            match = game(2);
            [0, 0, 0, 0].forEach((amount: number) => turn(amount));

            // When
            turn(20);

            // Then
            expect([match.phase(), match.attacker(), match.result()]).toEqual([COMPOSING, 1, null]);
        });

        test('should end the match at the second out of a player, all its money paid', () => {
            // Given the player 1 out once, rich again
            carded();
            match.say(1, 'gold', start + READ);
            match.reveal(1, WORDED);
            carded([TAKE_OVER, FINISH, QUESTION]);
            opened(LEFT, 200);
            for (let taken: number = 0; taken < 160; taken += 20) {
                match.takeFrom(1, LEFT, 20, start + READ);
            }
            match.finish(1, start + READ);
            match.reveal(0, null);
            expect(match.money()).toEqual([40, 160]);

            // When
            match.close();

            // Then
            expect(settledTurn().settlement.out).toEqual({ player: 1, cause: OutCause.MISSED, act: null, paid: 160 });
            expect(match.phase()).toEqual(OVER);
            expect(match.result()).toEqual({ winner: 0, end: MatchEnd.OUTS, money: [200, 0], outs: [0, 2] });
        });
    });
});
