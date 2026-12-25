import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { describe, expect, test } from 'vitest';
import { Trunk } from '../classes/rules/attack';
import { MatchEnd, ThreeTaboosResult } from '../classes/rules/three-taboos-game-state';
import { HeardTaboosTable, Prompt, tableSounds } from './table-sound.helper';
import { SlipView, TabooState, TabooView, TurnView } from './turn-view';

const [ALICE, BOB] = [0, 1];
const taboo = (state: TabooState): TabooView => ({ text: { key: 'chat.title' }, both: false, state, mine: false });
const DEALT: ReadonlyArray<TabooView> = [taboo(TabooState.PUBLIC), taboo(TabooState.PUBLIC)];
const BROKEN: ReadonlyArray<TabooView> = [taboo(TabooState.BROKEN), taboo(TabooState.PUBLIC)];
const SLIP: SlipView = { text: { key: 'chat.title' }, mark: '1' };
const BLANK: TurnView = {
    turn: 0, attacker: ALICE, defender: BOB, taboos: [], slip: null,
    trunks: [Trunk.LEFT, Trunk.RIGHT].map((trunk: Trunk) => ({ trunk, amount: 50, open: false, forced: false, bare: false, secret: false })),
    stock: 100, money: [100, 100], outs: [0, 0], gains: null, out: null,
};
const [LEFT, RIGHT] = BLANK.trunks;
const RESULT: ThreeTaboosResult = { winner: ALICE, end: MatchEnd.OUTS, money: [200, 0], outs: [0, 2] };
const EMPTY: HeardTaboosTable = { seatsTaken: 0, turn: null, prompt: null, result: null };
const turn = (changes: Partial<TurnView>, others: Partial<HeardTaboosTable> = {}): HeardTaboosTable => ({ ...EMPTY, turn: { ...BLANK, ...changes }, ...others });
const OPEN = { trunks: [{ ...LEFT, open: true }, RIGHT] };

describe('tableSounds', () => {
    test.each<{ name: string; before: HeardTaboosTable; after: HeardTaboosTable; me?: number | null; sounds: ReadonlyArray<[SoundEffect, number]> }>([
        { name: 'a seat taken', before: EMPTY, after: { ...EMPTY, seatsTaken: 1 }, sounds: [[SoundEffect.SEAT_TAKEN, 0]] },
        { name: 'the doors of the first turn', before: EMPTY, after: turn({}), sounds: [[SoundEffect.VAULT_DOOR, 0]] },
        {
            name: 'the doors of the next turn, then the call to compose', before: turn(OPEN), after: turn({ turn: 1 }, { prompt: Prompt.COMPOSE }),
            sounds: [[SoundEffect.VAULT_DOOR, 0], [SoundEffect.CHESS_TURN_START, 0.6]],
        },
        { name: 'the call to attack, once', before: turn({ taboos: DEALT }), after: turn({ taboos: DEALT }, { prompt: Prompt.ATTACK }), sounds: [[SoundEffect.CHESS_TURN_START, 0]] },
        { name: 'nothing for a prompt over', before: turn({}, { prompt: Prompt.COMPOSE }), after: turn({}), sounds: [] },
        { name: 'the card dealt, then its wax', before: turn({}), after: turn({ taboos: DEALT }), sounds: [[SoundEffect.POKER_DEAL, 0], [SoundEffect.TABOO_SEALED, 0.55]] },
        { name: 'a trunk opened', before: turn({}), after: turn(OPEN), sounds: [[SoundEffect.TRUNK_OPENED, 0]] },
        { name: 'a trunk shut, a taboo broken without alarm', before: turn({ ...OPEN, taboos: DEALT }), after: turn({ taboos: BROKEN }), sounds: [[SoundEffect.TRUNK_SHUT, 0], [SoundEffect.TABOO_DOUBT, 0]] },
        { name: 'the banknotes of a take', before: turn(OPEN), after: turn({ trunks: [{ ...LEFT, open: true, amount: 20 }, RIGHT] }), sounds: [[SoundEffect.BANKNOTES, 0]] },
        {
            name: 'the envelope opened, then its stamps', before: turn({ taboos: BROKEN }), after: turn({ taboos: [taboo(TabooState.TRUE), taboo(TabooState.DUMMY)], slip: SLIP }),
            sounds: [[SoundEffect.TABOO_UNSEALED, 0], [SoundEffect.AUCTION_HAMMER, 0.4]],
        },
        { name: 'the alarm and the fine of an out', before: turn({ slip: SLIP }), after: turn({ slip: SLIP, out: BOB, gains: [100, -100] }), sounds: [[SoundEffect.BANKNOTES, 0], [SoundEffect.TABOO_ALARM, 0]] },
        { name: 'the match won', before: turn({}), after: turn({}, { result: RESULT }), me: ALICE, sounds: [[SoundEffect.GAME_WON, 0]] },
        { name: 'the match lost', before: turn({}), after: turn({}, { result: RESULT }), me: BOB, sounds: [[SoundEffect.GAME_LOST, 0]] },
        { name: 'the match over for a spectator', before: turn({}), after: turn({}, { result: RESULT }), me: null, sounds: [[SoundEffect.GAME_WON, 0]] },
        { name: 'nothing for what it heard already', before: turn(OPEN, { seatsTaken: 2, prompt: Prompt.ATTACK, result: RESULT }), after: turn(OPEN, { seatsTaken: 2, prompt: Prompt.ATTACK, result: RESULT }), sounds: [] },
    ])('should play $name', ({ before, after, me = null, sounds }) => {
        expect(tableSounds(before, after, me)).toEqual(sounds.map(([effect, delay]) => ({ effect, delay })));
    });
});
