import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { TestHelper } from '@testing/test.helper';
import { TEST_GROUP } from '@testing/sra-test-group';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { IGGameSessionType, InfectionDrawMessage } from '../game-sessions/infection-messages';
import { DrawMove, DrawPlayer } from './draw-player';
import { DrawFault, DrawStep, InfectionDraw } from './infection-draw';

const cipher = new ExponentialElGamal(TEST_GROUP);
const PLAYERS: number = 5;
const WORLDS: number = 6;

type Payload = Record<string, unknown>;

/** The draw of a table, each player following it on its page */
describe('InfectionDraw', () => {
    let draws: InfectionDraw[];
    let players: DrawPlayer[];

    function storeOf(player: number): SecretStore<string> {
        return new SecretStore<string>('infection', 'room', `player-${ player }`);
    }

    function openDraw(id: string = 'match'): InfectionDraw {
        return new InfectionDraw({ id, players: PLAYERS, worlds: WORLDS, cipher, pause: () => Promise.resolve() });
    }

    function messageOf(player: number, move: DrawMove, change: (payload: Payload) => unknown = (payload: Payload) => payload): InfectionDrawMessage {
        const payload: unknown = change({ ...move.payload, game: 0, attempt: 0 } as unknown as Payload);
        return TestHelper.cast<InfectionDrawMessage>({ from: `player-${ player }`, type: move.type, payload });
    }

    /** Every page applies the message */
    async function apply(player: number, message: InfectionDrawMessage): Promise<DrawFault | Applied> {
        const applied: ReadonlyArray<DrawFault | Applied> = await Promise.all(draws.map((draw: InfectionDraw) => draw.apply(player, message)));
        expect(new Set(applied.map((one: DrawFault | Applied) => JSON.stringify(one))).size).toEqual(1);
        return applied[0];
    }

    const moveOf = async (player: number): Promise<DrawMove> => await players[player].move() as DrawMove;

    /** The players make every step before this one */
    async function reach(step: number): Promise<void> {
        while (draws[0].step < step && !draws[0].done) {
            const player: number = draws[0].waitingFor[0];
            expect(await apply(player, messageOf(player, await moveOf(player)))).toBe(Applied.APPLIED);
        }
    }

    /** The world drawn, every player giving its share of each cipher text */
    async function worldDrawn(): Promise<ReadonlyArray<number | undefined>> {
        const shares: ReadonlyArray<bigint> = await Promise.all(players.map(async (player: DrawPlayer) => await player.keyShare() as bigint));
        return draws[0].list.map((cipherText) =>
            draws[0].thresholdKey.decrypt(cipherText, new Map(shares.slice(2).map((share: bigint, index: number) => [index + 2, cipher.share(cipherText, share)])), 1));
    }

    beforeEach(() => {
        sessionStorage.clear();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        draws = Array.from({ length: PLAYERS }, () => openDraw());
        players = draws.map((draw: InfectionDraw, player: number) => new DrawPlayer(draw, player, storeOf(player)));
    });

    afterEach(() => vi.restoreAllMocks());

    test('should draw a single world, alike on every page, a majority of the players rotating the list', async () => {
        expect(draws[0].waitingFor).toEqual([0, 1, 2, 3, 4]);
        await reach(DrawStep.ROTATIONS);
        expect(draws[0].waitingFor).toEqual([0]);
        await reach(Infinity);

        expect(draws.map(({ done, step, waitingFor }) => ({ done, step, waitingFor })))
            .toEqual(draws.map(() => ({ done: true, step: DrawStep.ROTATIONS + 3, waitingFor: [] })));
        expect(draws[4].list).toEqual(draws[0].list);
        expect(draws[4].thresholdKey.key).toEqual(draws[0].thresholdKey.key);
        expect(draws[0].journals.size).toEqual(PLAYERS);
        const worlds: ReadonlyArray<number | undefined> = await worldDrawn();
        expect(worlds.filter((count) => count === 1)).toHaveLength(1);
        expect(worlds.filter((count) => count === 0)).toHaveLength(WORLDS - 1);
        expect(await players[0].move()).toBeNull();
    });

    test('should ignore a message out of its step, or sent again', async () => {
        const key: DrawMove = await moveOf(0);
        expect(await apply(0, messageOf(0, key))).toBe(Applied.APPLIED);
        expect(await apply(0, messageOf(0, key))).toBe(Applied.IGNORED);
        expect(await apply(1, messageOf(1, { ...key, type: IGGameSessionType.DEAL } as unknown as DrawMove))).toBe(Applied.IGNORED);

        await reach(DrawStep.ROTATIONS);
        expect(await apply(1, messageOf(1, key))).toBe(Applied.IGNORED);
    });

    test.each<[string, (payload: Payload) => unknown]>([
        ['a value out of the group', (payload: Payload) => ({ ...payload, key: '0' })],
        ['no proof', (payload: Payload) => ({ ...payload, proof: null })],
        ['the digest of its journal malformed', (payload: Payload) => ({ ...payload, journal: 'journal' })],
        ['no digest of its journal', (payload: Payload) => ({ ...payload, journal: undefined })],
    ])('should name a player giving a key with %s', async (_, change) => {
        const message: InfectionDrawMessage = messageOf(2, await moveOf(2), change);
        expect(await apply(2, message)).toEqual({ message, reason: CheatReason.INVALID_LOAD });
    });

    test('should name a player giving the key of another one', async () => {
        const message: InfectionDrawMessage = messageOf(2, await moveOf(1));
        expect(await apply(2, message)).toEqual({ message, reason: CheatReason.INVALID_LOAD });
    });

    test.each<[string, (payload: Payload) => unknown]>([
        ['too few commitments', (payload: Payload) => ({ ...payload, commitments: (payload['commitments'] as string[]).slice(1) })],
        ['a commitment out of the group', (payload: Payload) => ({ ...payload, commitments: ['0', '0', '0'] })],
        ['no values', (payload: Payload) => ({ ...payload, shares: null })],
        ['a value missing', (payload: Payload) => ({ ...payload, shares: (payload['shares'] as string[]).map(() => null) })],
        ['no proof', (payload: Payload) => ({ ...payload, proof: [] })],
    ])('should name a player dealing with %s', async (_, change) => {
        await reach(DrawStep.DEALS);
        const message: InfectionDrawMessage = messageOf(2, await moveOf(2), change);
        expect(await apply(2, message)).toEqual({ message, reason: CheatReason.INVALID_LOAD });
    });

    describe('verdicts', () => {
        /** Player 1 deals player 3 a value which is not the one it committed to */
        async function wronglyDealt(): Promise<InfectionDrawMessage> {
            await reach(DrawStep.DEALS);
            const deal: InfectionDrawMessage = messageOf(1, await moveOf(1), (payload: Payload) =>
                ({ ...payload, shares: (payload['shares'] as Array<string | null>).map((share: string | null, player: number) => player === 3 ? '5' : share) }));
            expect(await apply(1, deal)).toBe(Applied.APPLIED);
            await reach(DrawStep.VERDICTS);
            return deal;
        }

        test('should name the dealer of a wrong value, from the complaint of its player', async () => {
            const deal: InfectionDrawMessage = await wronglyDealt();
            const verdict: DrawMove = await moveOf(3);

            expect(verdict.payload).toMatchObject({ complaint: { dealer: 1 } });
            expect(await moveOf(0)).toEqual({ type: IGGameSessionType.VERDICT, payload: { complaint: null } });
            expect(await apply(3, messageOf(3, verdict))).toEqual({ message: deal, reason: CheatReason.INVALID_SHARE });
        });

        test('should name a player complaining of a right value, or without its proof', async () => {
            await wronglyDealt();
            const { complaint } = (await moveOf(3)).payload as unknown as { complaint: Payload };

            for (const forged of [
                { ...complaint, dealer: 0 }, { ...complaint, dealer: 3 }, { ...complaint, dealer: 9 }, { ...complaint, pairKey: null },
                { ...complaint, pairKey: cipher.power(7n).toString(16) }, { ...complaint, proof: null }, {}, undefined,
            ]) {
                const message: InfectionDrawMessage = messageOf(3, { type: IGGameSessionType.VERDICT, payload: { complaint: forged } } as unknown as DrawMove);
                expect(await apply(3, message)).toEqual({ message, reason: CheatReason.INVALID_SHARE });
            }
        });

        test('should not take the complaint of another player', async () => {
            await wronglyDealt();
            const message: InfectionDrawMessage = messageOf(4, await moveOf(3));
            expect(await apply(4, message)).toEqual({ message, reason: CheatReason.INVALID_SHARE });
        });

        test('should name a player proving the key it shares with a dealer who dealt it well', async () => {
            await reach(DrawStep.VERDICTS);
            const wrong: DrawPlayer = new DrawPlayer(TestHelper.cast<InfectionDraw>(new Proxy(draws[3], {
                get: (draw: InfectionDraw, name: keyof InfectionDraw) => name === 'dealtShare' ? (): Promise<undefined> => Promise.resolve(undefined) : draw[name],
            })), 3, storeOf(3));
            const message: InfectionDrawMessage = messageOf(3, await wrong.move() as DrawMove);
            expect(await apply(3, message)).toEqual({ message, reason: CheatReason.INVALID_SHARE });
        });
    });

    test('should name a player whose rotation is not one', async () => {
        await reach(DrawStep.ROTATIONS);
        const move: DrawMove = await moveOf(0);
        const fresh: ReadonlyArray<unknown> = draws[0].list.map((_, world: number) =>
            ExponentialElGamal.toHex(cipher.encrypt(Number(world === 2), draws[0].thresholdKey.key, cipher.randomScalar())));

        // A new list, its 1 where the player wants it, or a list which is none
        for (const list of [fresh, fresh.slice(1), null]) {
            const message: InfectionDrawMessage = messageOf(0, move, (payload: Payload) => ({ ...payload, list }));
            expect(await apply(0, message)).toEqual({ message, reason: CheatReason.INVALID_SPIN });
        }
        expect(await apply(0, messageOf(0, move))).toBe(Applied.APPLIED);
    });

    describe('page reloaded', () => {
        test('should make the same steps again, then find its share of the key', async () => {
            await reach(DrawStep.ROTATIONS);
            const [reloaded, share] = [new DrawPlayer(draws[0], 0, storeOf(0)), await players[0].keyShare()];

            expect((await reloaded.move() as DrawMove).payload).toMatchObject({ list: ((await moveOf(0)).payload as unknown as Payload)['list'] });
            expect(await reloaded.keyShare()).toEqual(share);
        });

        test('should not rotate the draw out of its turn, once the draw went on as the page caught up', async () => {
            // Given the page reloaded of a player whose verdict is still on its way
            await reach(DrawStep.VERDICTS);
            const verdict: InfectionDrawMessage = messageOf(1, await moveOf(1));
            for (const player of [0, 2, 3, 4]) {
                await apply(player, messageOf(player, await moveOf(player)));
            }

            // When it comes as the page finds its secrets again
            const move: Promise<DrawMove | null> = new DrawPlayer(draws[1], 1, storeOf(1)).move();
            expect(await apply(1, verdict)).toBe(Applied.APPLIED);

            // Then the first player rotates the draw first
            expect(await move).toBeNull();
            expect(draws[1].waitingFor).toEqual([0]);
        });

        test('should tell the secrets lost once the tab has other ones, or none', async () => {
            await reach(DrawStep.DEALS);
            const other = new DrawPlayer(draws[1], 1, storeOf(2));
            expect(await other.move()).toBeNull();
            expect(other.lost()).toBe(true);
            expect([await other.keyShare(), await other.provenPairKey(0)]).toEqual([undefined, undefined]);

            players[0].forget();
            const emptied = new DrawPlayer(draws[0], 0, storeOf(0));
            expect(await emptied.move()).toBeNull();
            // Nothing stored is no other secrets drawn: the first ones are in the chain
            expect(storeOf(0).get('match')).toBeUndefined();
        });
    });
});
