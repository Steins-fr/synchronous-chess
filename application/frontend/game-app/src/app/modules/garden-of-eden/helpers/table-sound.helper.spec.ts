import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { describe, expect, test } from 'vitest';
import { AppleOutcome } from '../classes/rules/apple-count';
import { EdenEvent, EdenEventKind } from '../classes/rules/eden-game-state';
import { Apple } from '../classes/rules/eden-rules';
import { EdenResult } from '../classes/rules/standings';
import { CountedEvent } from './eden-texts.helper';
import { HeardEdenTable, tableSounds } from './table-sound.helper';

const EMPTY: HeardEdenTable = { seatsTaken: 0, count: null, fallen: 0, events: [], lostParadise: false, result: null };
const RESULT: EdenResult = { winners: [1], standings: [] };
const COUNT: CountedEvent = {
    kind: EdenEventKind.COUNTED, round: 0, votes: [{ player: 0, apple: Apple.RED }], outcome: AppleOutcome.ALL_RED, lone: null, color: null, gains: [],
};
const OUT: EdenEvent = { kind: EdenEventKind.OUT, round: 0, players: [0] };
const { APPLE_FALL, GAME_DRAW, GAME_LOST, GAME_WON, SEAT_TAKEN } = SoundEffect;

describe('tableSounds', () => {
    test.each([
        { name: 'a seat taken', after: { ...EMPTY, seatsTaken: 1 }, me: 0, sounds: [SEAT_TAKEN] },
        { name: 'nothing as the tree shivers', after: { ...EMPTY, count: COUNT }, me: 0, sounds: [] },
        { name: 'the first apples fallen', after: { ...EMPTY, count: COUNT, fallen: 2 }, me: 0, sounds: [APPLE_FALL] },
        { name: 'the apples told at once on a page hidden, once', after: { ...EMPTY, events: [COUNT, OUT], lostParadise: true }, me: 0, sounds: [APPLE_FALL, GAME_LOST] },
        { name: 'the apples and the verdict shown together, once', after: { ...EMPTY, count: COUNT, fallen: 4, events: [COUNT] }, me: 0, sounds: [APPLE_FALL] },
        { name: 'nothing for a round without any apple', after: { ...EMPTY, events: [{ ...COUNT, votes: [] }] }, me: 0, sounds: [] },
        { name: 'the game won', after: { ...EMPTY, result: RESULT }, me: 1, sounds: [GAME_WON] },
        { name: 'the game lost, out of paradise in the last round, once', after: { ...EMPTY, lostParadise: true, result: RESULT }, me: 0, sounds: [GAME_LOST] },
        { name: 'the game over for a spectator', after: { ...EMPTY, result: RESULT }, me: null, sounds: [GAME_WON] },
        { name: 'the game over without winner for a spectator', after: { ...EMPTY, result: { ...RESULT, winners: [] } }, me: null, sounds: [GAME_DRAW] },
    ])('should play $name', ({ after, me, sounds }) => {
        expect(tableSounds(EMPTY, after, me)).toEqual(sounds);
    });

    test('should play each fall of a count, its verdict silent, the apples of the next one counted again', () => {
        // Given
        const falling: HeardEdenTable = { ...EMPTY, count: COUNT, fallen: 2 };

        // Then
        expect(tableSounds(falling, { ...falling, fallen: 3 }, 1)).toEqual([APPLE_FALL]);
        expect(tableSounds(falling, { ...falling, events: [COUNT] }, 1)).toEqual([]);
        expect(tableSounds({ ...falling, events: [COUNT] }, { ...EMPTY, events: [COUNT] }, 1)).toEqual([]);
        expect(tableSounds(falling, { ...EMPTY, events: [COUNT] }, 1)).toEqual([]);
        expect(tableSounds(falling, { ...falling, count: { ...COUNT, round: 1 }, fallen: 1 }, 1)).toEqual([APPLE_FALL]);
    });

    test('should play nothing at the end for a player out of paradise before, nor for what it heard already', () => {
        // Given
        const before: HeardEdenTable = { ...EMPTY, seatsTaken: 3, events: [COUNT], lostParadise: true };

        // Then
        expect(tableSounds(before, { ...before, result: RESULT }, 0)).toEqual([]);
        expect(tableSounds(before, before, 0)).toEqual([]);
    });
});
