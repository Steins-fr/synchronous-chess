import { describe, expect, test } from 'vitest';
import { AppleOutcome, CastApple } from '../classes/rules/apple-count';
import { EdenEventKind } from '../classes/rules/eden-game-state';
import { Apple } from '../classes/rules/eden-rules';
import { falls } from './apple-reveal';
import { CountedEvent } from './eden-texts.helper';

const { GOLD, SILVER, RED } = Apple;

/** The count of the apples of the players, in their order */
const counted = (...apples: ReadonlyArray<Apple>): CountedEvent => ({
    kind: EdenEventKind.COUNTED, round: 0, votes: apples.map((apple: Apple, player: number): CastApple => ({ player, apple })),
    outcome: AppleOutcome.MIXED, lone: null, color: null, gains: [],
});

describe('falls', () => {
    test('should drop the gold apples together, the silver ones, then the red ones one by one', () => {
        expect(falls(counted(RED, GOLD, SILVER, RED, GOLD, SILVER))).toEqual([[1, 4], [2, 5], [0], [3]]);
    });

    test('should take no time for a color nobody picked', () => {
        expect(falls(counted(RED, RED, RED))).toEqual([[0], [1], [2]]);
        expect(falls(counted(SILVER, SILVER, SILVER))).toEqual([[0, 1, 2]]);
    });
});
