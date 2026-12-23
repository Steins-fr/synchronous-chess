import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { describe, expect, test } from 'vitest';
import { MinorityEvent, MinorityEventKind, VoteOutcome } from '../classes/rules/minority-game-state';
import { MinorityVariant, Vote } from '../classes/rules/minority-rules';
import { MinorityResult } from '../classes/rules/standings';
import { HeardMinorityTable, tableSounds } from './table-sound.helper';
import { VoteReveal } from './vote-reveal';

const EMPTY: HeardMinorityTable = { seatsTaken: 0, events: [], eliminated: false, result: null };
const RESULT: MinorityResult = { variant: MinorityVariant.ELIMINATION, winners: [1], standings: [] };
const REVEAL: VoteReveal = { lead: 500, ballot: 250, stay: 1000 };
const ASKED: MinorityEvent = { kind: MinorityEventKind.ASKED, round: 0, asker: 0, question: 'Rain?' };
const { SEAT_TAKEN, CHESS_TURN_START, POKER_CARD_TURN, GAME_LOST, GAME_WON, GAME_DRAW } = SoundEffect;

/** A count of the votes of the first players */
const counted = (votes: number): MinorityEvent => ({
    kind: MinorityEventKind.COUNTED, round: 0, asker: 0, question: 'Rain?', outcome: VoteOutcome.UNANIMOUS, eliminated: [], points: [],
    votes: Array.from({ length: votes }, (_, player: number) => ({ player, vote: Vote.YES })),
});

describe('tableSounds', () => {
    test.each([
        { name: 'a seat taken', after: { seatsTaken: 1 }, me: 0, sounds: [[SEAT_TAKEN, 0]] },
        { name: 'a question asked', after: { events: [ASKED] }, me: 0, sounds: [[CHESS_TURN_START, 0]] },
        { name: 'each ballot leaving the urn', after: { events: [ASKED, counted(2)] }, me: 0, sounds: [[CHESS_TURN_START, 0], [POKER_CARD_TURN, 0.5], [POKER_CARD_TURN, 0.75]] },
        { name: 'the local player eliminated by the verdict', after: { events: [counted(1)], eliminated: true }, me: 0, sounds: [[POKER_CARD_TURN, 0.5], [GAME_LOST, 0.75]] },
        { name: 'the end once the verdict was read, a single loss', after: { events: [counted(1)], eliminated: true, result: RESULT }, me: 0, sounds: [[POKER_CARD_TURN, 0.5], [GAME_LOST, 1.75]] },
        { name: 'the end at once, no vote counted', after: { events: [counted(0)], eliminated: true, result: RESULT }, me: 0, sounds: [[GAME_LOST, 0]] },
        { name: 'the game won', after: { result: RESULT }, me: 1, sounds: [[GAME_WON, 0]] },
        { name: 'the game over for a spectator', after: { result: RESULT }, me: null, sounds: [[GAME_WON, 0]] },
        { name: 'the game over without winner for a spectator', after: { result: { ...RESULT, winners: [] } }, me: null, sounds: [[GAME_DRAW, 0]] },
    ])('should play $name', ({ after, me, sounds }) => {
        expect(tableSounds(EMPTY, { ...EMPTY, ...after }, me, REVEAL).map(({ effect, delay }) => [effect, delay])).toEqual(sounds);
    });

    test('should make a single sound of the ballots shown at once', () => {
        expect(tableSounds(EMPTY, { ...EMPTY, events: [counted(8)] }, 0, { lead: 0, ballot: 0, stay: 1000 })).toEqual([{ effect: POKER_CARD_TURN, delay: 0 }]);
    });

    test('should play nothing at the end for a player eliminated before, nor for what it heard already', () => {
        // Given
        const before: HeardMinorityTable = { seatsTaken: 3, events: [ASKED], eliminated: true, result: null };

        // Then
        expect(tableSounds(before, { ...before, result: RESULT }, 0, REVEAL)).toEqual([]);
        expect(tableSounds(before, before, 0, REVEAL)).toEqual([]);
    });
});
