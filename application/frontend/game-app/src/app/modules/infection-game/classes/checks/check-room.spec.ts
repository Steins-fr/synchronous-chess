import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { Blinding } from '@app/modules/mental-poker/classes/blinded-reading';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { ProvenShare } from '@app/modules/mental-poker/classes/threshold-key';
import { MadeDraw, makeDraw } from '@testing/infection-draw';
import { TEST_GROUP } from '@testing/sra-test-group';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DrawPlayer } from '../draw/draw-player';
import { CheckRoom } from './check-room';

const PLAYERS: number = 5;
const BOB: number = 1;

describe('CheckRoom', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    let made: MadeDraw;
    let room: CheckRoom;

    const veil = (state: number): ElGamalCipherText => cipher.encrypt(state, made.draw.thresholdKey.key, cipher.randomScalar());

    async function ask(visit: number): Promise<Blinding> {
        const blinding: Blinding = await room.blindingOf(visit, made.players[BOB]) as Blinding;
        expect(await room.ask(visit, blinding.blinded.toString(16), blinding.proof)).toBe(true);
        return blinding;
    }

    async function answer(visit: number, player: number): Promise<ProvenShare> {
        const answered: ProvenShare = await room.answerOf(visit, player, made.players[player]) as ProvenShare;
        expect(await room.answer(visit, player, answered.share.toString(16), answered.proof)).toBe(true);
        return answered;
    }

    beforeEach(async () => {
        sessionStorage.clear();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        made = await makeDraw(cipher, PLAYERS, 6);
        room = new CheckRoom(made.draw);
    });

    afterEach(() => vi.restoreAllMocks());

    test.each([
        ['healthy, with 2 vaccines', 4, 0, { infected: false, vaccines: 2 }],
        ['infected, with a vaccine', 3, 0, { infected: true, vaccines: 1 }],
        ['healed since its last contact', 3, 1, { infected: false, vaccines: 0 }],
        ['no state of the rules', 12, 0, null],
    ])('should let a player read its device, %s, with the answers of a majority', async (_, state, healings, expected) => {
        room.enter(0, BOB, veil(state), healings);
        expect([room.awaits(0, 0), room.awaits(1, 0), room.isAnswered(1)]).toEqual([false, false, false]);
        await ask(0);
        expect([room.awaits(0, 0), room.awaits(0, BOB)]).toEqual([true, false]);
        await answer(0, 0);
        expect([room.awaits(0, 0), room.awaits(0, 4), room.isAnswered(0), room.answeredVisits(BOB)]).toEqual([false, true, false, []]);
        await answer(0, 4);

        expect([room.awaits(0, 2), room.isAnswered(0), room.answeredVisits(BOB), room.answeredVisits(0)]).toEqual([false, true, [0], []]);
        expect(await room.read(0, made.players[BOB])).toEqual({ visit: 0, state: expected });
    });

    test('should ask nothing but its own state blinded, for this stay', async () => {
        const [state, other] = [veil(2), veil(3)];
        room.enter(0, BOB, other, 0);
        const former: Blinding = await ask(0);
        room.enter(1, BOB, state, 0);
        const blinding: Blinding = await room.blindingOf(1, made.players[BOB]) as Blinding;

        const forgeries: ReadonlyArray<[unknown, unknown]> = [
            [former.blinded.toString(16), former.proof], [state.c1.toString(16), blinding.proof], [other.c1.toString(16), blinding.proof],
            [blinding.blinded.toString(16), null], ['0', blinding.proof], [undefined, undefined],
        ];
        for (const [value, proof] of forgeries) {
            expect(await room.ask(1, value, proof)).toBe(false);
        }
        expect(room.reading(1)?.blinded).toBeNull();
    });

    test('should refuse an answer not made with the share of the key of its player', async () => {
        room.enter(0, BOB, veil(2), 0);
        await ask(0);
        const { share, proof }: ProvenShare = await room.answerOf(0, 2, made.players[2]) as ProvenShare;

        for (const [player, value, given] of [[3, share, proof], [2, cipher.generator, proof], [2, share, null], [2, 0n, proof]] as const) {
            expect(await room.answer(0, player, value.toString(16), given)).toBe(false);
        }
        expect(room.awaits(0, 2)).toBe(true);
    });

    test('should neither ask, answer nor read without its secrets', async () => {
        room.enter(0, BOB, veil(2), 0);
        await ask(0);
        // The secrets of another draw in its tab
        sessionStorage.clear();
        await makeDraw(cipher, PLAYERS, 6);
        const lost = new DrawPlayer(made.draw, BOB, new SecretStore<string>('infection', 'room', 'player-1'));

        expect(await room.blindingOf(0, lost)).toBeUndefined();
        expect(await room.answerOf(0, BOB, lost)).toBeUndefined();
        expect(await room.read(0, lost)).toBeUndefined();
    });
});
