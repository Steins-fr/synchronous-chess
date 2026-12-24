import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ElGamalCipherTextHex, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { InfectionContacts } from '@testing/infection-contacts';
import { TEST_GROUP } from '@testing/sra-test-group';
import { beforeEach, describe, expect, test } from 'vitest';
import { StepKind } from '../contacts/contact-ledger';
import { ContactMove, Outcome } from '../contacts/contact-moves';
import { isEnvelope, seal, SealedEnvelope } from '../contacts/sealed-envelope';
import { IGGameSessionType } from '../game-sessions/infection-messages';
import { HealingCounts } from '../rules/healing-counts';
import { InfectionEventKind } from '../rules/infection-game-state';
import { INFECTION_RULES } from '../rules/infection-rules';
import { ClosedRoom, writeMove } from './closed-room';

const [ALICE, BOB, CAROL, DAVE] = [0, 1, 2, 3];
const MESSAGE: AppMessage = { from: 'player', type: 'sealed', payload: {} };
const SEAL = { nonce: 'a'.repeat(24), tag: 'a'.repeat(64), data: '', keys: ['a'.repeat(64)] };

const ask = (to: number | null): ContactMove => ({ type: IGGameSessionType.ASK, payload: { to } });
const heal: ContactMove = { type: IGGameSessionType.HEAL, payload: {} };

describe('ClosedRoom', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    let healings: HealingCounts;
    let room: ClosedRoom;

    const play = (player: number, move: ContactMove, at: number = 5000): Outcome => room.play(player, writeMove(move), MESSAGE, at);

    beforeEach(async () => {
        sessionStorage.clear();
        const { ledger } = await InfectionContacts.start(cipher, 5);
        healings = new HealingCounts([1, 0, 0, 0, 0]);
        room = new ClosedRoom({
            stay: { id: 3, room: 0, players: [ALICE, BOB, CAROL], closedAt: 2000, endedAt: null },
            rules: INFECTION_RULES, startedAt: 1000, cipher, ledger: ledger.closing(3)(), healings,
        });
    });

    test('should write every move as long as the other ones', () => {
        expect([ask(1), heal].map((move: ContactMove) => writeMove(move).length)).toEqual([2900, 2900]);
    });

    test('should write the longest move of a match in this length too, its envelope one the pages accept', async () => {
        // The new states of a contact of 8 players, in the group of the game: 28 worlds, numbers of 2048 bits
        const recipients = [{ player: 1, pairKey: 7n }, { player: 2, pairKey: 9n }];
        const inner: SealedEnvelope = await seal('a'.repeat(64), 'contact', 0, recipients.slice(1), 'f'.repeat(28 + 1 + 3 * 64 + 2));
        const state: ElGamalCipherTextHex = ['f'.repeat(512), 'f'.repeat(512)];
        const text: string = writeMove({ type: IGGameSessionType.CONCLUDE, payload: { contact: 9999, seal: inner, states: [state, state] } });

        expect(text).toHaveLength(2900);
        expect(isEnvelope(await seal('a'.repeat(64), 'stay', 0, recipients, text), 2)).toBe(true);
    });

    test('should play the contacts of its players only, by the rules of the hall', () => {
        expect([play(ALICE, ask(DAVE)), play(ALICE, ask(ALICE)), play(ALICE, ask(BOB)), play(CAROL, ask(BOB))])
            .toEqual([Applied.IGNORED, Applied.IGNORED, Applied.APPLIED, Applied.APPLIED]);
        expect(play(BOB, { type: IGGameSessionType.REFUSE, payload: { contact: 1 } })).toBe(Applied.APPLIED);
        expect([play(ALICE, ask(null)), play(ALICE, ask(null))]).toEqual([Applied.APPLIED, Applied.IGNORED]);
        expect(room.board.requests()).toEqual([]);
        expect(play(BOB, { type: IGGameSessionType.CONFIRM, payload: { contact: 0 } })).toBe(Applied.IGNORED);
        expect(room.events()).toEqual([]);
    });

    test('should heal its players apart from the hall, not while they make a contact', () => {
        expect(play(ALICE, heal)).toBe(Applied.APPLIED);
        expect([room.healings.counts(), healings.counts()]).toEqual([[2, 0, 0, 0, 0], [1, 0, 0, 0, 0]]);
        expect(room.events()).toEqual([{ kind: InfectionEventKind.HEALING, at: 4000, player: ALICE }]);
        expect(room.moves.ledger.steps).toEqual([{ kind: StepKind.HEALING, player: ALICE }]);

        [heal, heal, heal].forEach((move: ContactMove) => play(ALICE, move));
        expect(room.healings.counts()[ALICE]).toEqual(4);
        play(ALICE, ask(BOB));
        play(BOB, { type: IGGameSessionType.ACCEPT, payload: { contact: 0, seal: SEAL } });
        expect(play(BOB, heal)).toBe(Applied.IGNORED);
        expect(room.contactOf(BOB)).toMatchObject({ from: ALICE, to: BOB });
    });

    test('should drop what waits for too long, on the time of the chain', () => {
        play(ALICE, ask(BOB));
        play(BOB, { type: IGGameSessionType.ACCEPT, payload: { contact: 0, seal: SEAL } });
        play(CAROL, heal, 15_000);

        expect(room.contactOf(ALICE)).toBeUndefined();
        expect(room.events()[0]).toEqual({ kind: InfectionEventKind.ABANDONED, at: 14_000, first: ALICE, second: BOB });
    });

    test('should report an envelope holding no move of the game, going on', () => {
        const texts: ReadonlyArray<string> = ['', 'null', '[]', '{"type":"IG_ask"}', '{"type":"IG_ask","payload":null}', '{"type":"IG_move","payload":{"room":0}}'];
        texts.forEach((text: string) => expect(room.play(ALICE, text, MESSAGE, 5000)).toBe(CheatReason.INVALID_MESSAGE));
        expect(room.play(ALICE, writeMove({ type: IGGameSessionType.ACCEPT, payload: { contact: 0, seal: { ...SEAL, tag: '' } } }), MESSAGE, 5000)).toBe(CheatReason.INVALID_MESSAGE);
        expect(room.readable()).toBe(true);
        expect(play(ALICE, heal)).toBe(Applied.APPLIED);
    });

    test('should stop at an envelope the page can not open', () => {
        expect(room.play(ALICE, undefined, MESSAGE, 5000)).toBe(CheatReason.INVALID_MESSAGE);
        expect(room.readable()).toBe(false);
        expect(play(BOB, heal)).toBe(Applied.IGNORED);
        expect(room.events()).toEqual([]);
    });
});
