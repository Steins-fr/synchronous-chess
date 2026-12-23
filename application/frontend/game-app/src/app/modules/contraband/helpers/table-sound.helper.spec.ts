import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { describe, expect, test } from 'vitest';
import { ContrabandEvent, ContrabandEventKind } from '../classes/rules/contraband-game-state';
import { CallKind, Team } from '../classes/rules/contraband-rules';
import { CustomsOutcome } from '../classes/rules/customs';
import { ContrabandResult } from '../classes/rules/standings';
import { HeardContrabandTable, RevealTimes, tableSounds } from './table-sound.helper';

const EMPTY: HeardContrabandTable = { seatsTaken: 0, events: [], result: null };
const NORTH_WINS: ContrabandResult = { winner: Team.NORTH, totals: { [Team.NORTH]: 75, [Team.SOUTH]: -75 }, standings: [] };
const TIE: ContrabandResult = { winner: null, totals: { [Team.NORTH]: 0, [Team.SOUTH]: 0 }, standings: [] };
const DUEL = { crossing: 0, smuggler: 0, inspector: 1 };
const PACKED: ContrabandEvent = { kind: ContrabandEventKind.PACKED, ...DUEL };
const CALLED: ContrabandEvent = { kind: ContrabandEventKind.CALLED, ...DUEL, call: { kind: CallKind.PASS } };
const settled = (moved: number): ContrabandEvent => ({
    kind: ContrabandEventKind.SETTLED, ...DUEL, call: { kind: CallKind.PASS }, lateCall: false, contents: moved, reason: null,
    movement: { outcome: CustomsOutcome.PASSED, smuggled: moved, seized: 0, indemnity: 0, fromAtm: moved },
});
const TIMES: RevealTimes = { lid: 1, opened: 1.5, rested: 3 };

describe('tableSounds', () => {
    test.each([
        { name: 'a seat taken', after: { ...EMPTY, seatsTaken: 1 }, team: null, sounds: [[SoundEffect.SEAT_TAKEN, 0]] },
        { name: 'the customs open', after: { ...EMPTY, events: [PACKED] }, team: Team.NORTH, sounds: [[SoundEffect.CHESS_TURN_START, 0]] },
        {
            name: 'the lid of the trunk revealed, then its money', after: { ...EMPTY, events: [PACKED, CALLED, settled(40)] }, team: Team.NORTH,
            sounds: [[SoundEffect.CHESS_TURN_START, 0], [SoundEffect.POKER_CARD_TURN, 1], [SoundEffect.CHIPS, 1.5]],
        },
        { name: 'half a million moved', after: { ...EMPTY, events: [settled(0.5)] }, team: Team.NORTH, sounds: [[SoundEffect.POKER_CARD_TURN, 1], [SoundEffect.CHIPS, 1.5]] },
        { name: 'no money for an iron bar let through', after: { ...EMPTY, events: [settled(0)] }, team: Team.NORTH, sounds: [[SoundEffect.POKER_CARD_TURN, 1]] },
        { name: 'the match won once its last trunk is read', after: { ...EMPTY, events: [settled(0)], result: NORTH_WINS }, team: Team.NORTH, sounds: [[SoundEffect.POKER_CARD_TURN, 1], [SoundEffect.GAME_WON, 3]] },
        { name: 'the match won', after: { ...EMPTY, result: NORTH_WINS }, team: Team.NORTH, sounds: [[SoundEffect.GAME_WON, 0]] },
        { name: 'the match lost', after: { ...EMPTY, result: NORTH_WINS }, team: Team.SOUTH, sounds: [[SoundEffect.GAME_LOST, 0]] },
        { name: 'the match over for a spectator', after: { ...EMPTY, result: NORTH_WINS }, team: null, sounds: [[SoundEffect.GAME_WON, 0]] },
        { name: 'a tie', after: { ...EMPTY, result: TIE }, team: Team.SOUTH, sounds: [[SoundEffect.GAME_DRAW, 0]] },
    ])('should play $name', ({ after, team, sounds }) => {
        expect(tableSounds(EMPTY, after, team, TIMES)).toEqual(sounds.map(([effect, delay]) => ({ effect, delay })));
    });

    test('should play nothing for what the page heard already', () => {
        // Given
        const before: HeardContrabandTable = { seatsTaken: 4, events: [PACKED, CALLED, settled(40)], result: NORTH_WINS };

        // Then
        expect(tableSounds(before, before, Team.NORTH, TIMES)).toEqual([]);
    });
});
