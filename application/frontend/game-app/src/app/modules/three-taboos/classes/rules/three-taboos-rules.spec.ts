import { Taboo, TabooKind, TrunkChoice } from './taboo';
import { drawAttacker, isCard, isMoney, isSetup, THREE_TABOOS_RULES } from './three-taboos-rules';
import { describe, expect, test } from 'vitest';

const SEED: string = 'a3cd47f2c3e7b1a8ff6cb04b2ed20b25bc7513837b4eb843db3ad76b68f2c430';
const CONTEXT = { money: 100, attackTime: 120, reduced: false };
const CLOSE: Taboo = { kind: TabooKind.CLOSE, param: null };
const OPEN: Taboo = { kind: TabooKind.OPEN, param: TrunkChoice.LEFT };
const FINISH: Taboo = { kind: TabooKind.FINISH, param: null };

describe('isSetup', () => {
    test('should take the settings offered only', () => {
        expect(isSetup(THREE_TABOOS_RULES, { attacks: 3, attackTime: 120 })).toBe(true);
        expect(isSetup(THREE_TABOOS_RULES, { attacks: 5, attackTime: 120 })).toBe(false);
        expect(isSetup(THREE_TABOOS_RULES, { attacks: 3, attackTime: '120' })).toBe(false);
    });
});

describe('isMoney', () => {
    test('should take a whole number of millions within its bounds only', () => {
        expect([1, 60, 100].every((amount: number) => isMoney(amount, 1, 100))).toBe(true);
        expect([0, 101, 1.5, Number.NaN, '20', null].some((amount: unknown) => isMoney(amount, 1, 100))).toBe(false);
    });
});

describe('isCard', () => {
    test('should take 3 taboos going together, 2 on a reduced card', () => {
        expect(isCard(THREE_TABOOS_RULES, [CLOSE, OPEN, FINISH], CONTEXT)).toBe(true);
        expect(isCard(THREE_TABOOS_RULES, [CLOSE, OPEN], CONTEXT)).toBe(false);
        expect(isCard(THREE_TABOOS_RULES, [CLOSE, OPEN], { ...CONTEXT, reduced: true })).toBe(true);
        expect(isCard(THREE_TABOOS_RULES, [CLOSE, OPEN, FINISH], { ...CONTEXT, reduced: true })).toBe(false);
    });

    test('should refuse anything else', () => {
        expect(isCard(THREE_TABOOS_RULES, 'card', CONTEXT)).toBe(false);
        expect(isCard(THREE_TABOOS_RULES, [CLOSE, OPEN, null], CONTEXT)).toBe(false);
        expect(isCard(THREE_TABOOS_RULES, [CLOSE, OPEN, CLOSE], CONTEXT)).toBe(false);
    });
});

describe('drawAttacker', () => {
    test('should draw a player alike from the same seed, either one from the seeds of the matches', async () => {
        // When
        const attackers: number[] = await Promise.all(Array.from({ length: 16 }, (_, match: number) => drawAttacker(`${ SEED }:${ match }`, THREE_TABOOS_RULES)));

        // Then
        expect(new Set(attackers)).toEqual(new Set([0, 1]));
        expect(await drawAttacker(`${ SEED }:0`, THREE_TABOOS_RULES)).toEqual(attackers[0]);
    });
});
