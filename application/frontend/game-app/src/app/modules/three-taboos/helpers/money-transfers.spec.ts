import { describe, expect, test } from 'vitest';
import { Trunk } from '../classes/rules/attack';
import { moneyTransfers, pilesOf } from './money-transfers';
import { TrunkView, TurnView } from './turn-view';

const { LEFT, RIGHT } = Trunk;
const [ALICE, BOB] = [0, 1];

const trunk = (side: Trunk, amount: number | null): TrunkView => ({ trunk: side, amount, open: true, forced: false, bare: false, secret: false });
/** An attack of alice on bob */
const view = (left: number | null, right: number | null, others: Partial<TurnView> = {}): TurnView => ({
    turn: 0, attacker: ALICE, defender: BOB, taboos: [], slip: null, trunks: [trunk(LEFT, left), trunk(RIGHT, right)],
    stock: 100, money: [100, 100], outs: [0, 0], gains: null, out: null, ...others,
});

describe('moneyTransfers', () => {
    test.each([
        { name: 'nothing', before: view(60, 40), after: view(60, 40), moved: [] },
        { name: 'a take', before: view(60, 40), after: view(50, 40), moved: [{ amount: 10, from: LEFT, to: ALICE }] },
        { name: 'the acts void, given back', before: view(50, 0), after: view(60, 40), moved: [{ amount: 10, from: ALICE, to: LEFT }, { amount: 40, from: ALICE, to: RIGHT }] },
        { name: 'nothing for a split told', before: view(null, null), after: view(60, 40), moved: [] },
        { name: 'nothing for a split never told', before: view(60, 40), after: view(null, null), moved: [] },
        { name: 'the fine of alice', before: view(60, 40), after: view(60, 40, { gains: [-100, 100] }), moved: [{ amount: 100, from: ALICE, to: BOB }] },
        { name: 'the fine of bob', before: view(60, 40), after: view(60, 40, { gains: [70, -70] }), moved: [{ amount: 70, from: BOB, to: ALICE }] },
        { name: 'nothing for a fine told already', before: view(60, 40, { gains: [70, -70] }), after: view(60, 40, { gains: [70, -70] }), moved: [] },
        { name: 'nothing from a turn to the next one', before: view(60, 40), after: view(10, 40, { turn: 1 }), moved: [] },
    ])('should move $name', ({ before, after, moved }) => {
        expect(moneyTransfers(before, after)).toEqual(moved);
    });
});

describe('pilesOf', () => {
    test.each([
        [5, [5]],
        [20, [20]],
        [45, [20, 20, 5]],
        [100, [20, 20, 20, 20, 20]],
    ])('should fly %i million in piles', (amount: number, piles: ReadonlyArray<number>) => {
        expect(pilesOf(amount)).toEqual(piles);
    });
});
