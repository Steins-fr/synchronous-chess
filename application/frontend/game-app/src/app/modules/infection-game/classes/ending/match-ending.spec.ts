import { CryptoHelper } from '@app/helpers/crypto.helper';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { ProvenShare } from '@app/modules/mental-poker/classes/threshold-key';
import { InfectionContacts } from '@testing/infection-contacts';
import { TEST_GROUP } from '@testing/sra-test-group';
import { TestHelper } from '@testing/test.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { envelopeKey, seal, SealedEnvelope } from '../contacts/sealed-envelope';
import { IGGameSessionType } from '../game-sessions/infection-messages';
import { Audit } from './audit';
import { MatchEnding } from './match-ending';

const PLAYERS: number = 5;
const JOURNAL: string = 'a'.repeat(64);
const [ALICE, BOB, CAROL, DAVE] = [0, 1, 2, 3];

describe('MatchEnding', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    let table: InfectionContacts;
    let ending: MatchEnding;

    const journalOf = async (player: number): Promise<string> => await table.made.players[player].journal() as string;

    const context = (step: 'accept' | 'conclude'): string => table.made.draw.context('contact', 'hall', 0, step);

    const disclose = (player: number, journal: unknown, keys: unknown, complaints: unknown): Promise<boolean> =>
        ending.disclose(player, TestHelper.cast({ from: `player-${ player }`, type: IGGameSessionType.DISCLOSE, payload: { journal, keys, complaints } }));

    /** Every player discloses its journal, but some of them, gone */
    async function disclosed(...gone: ReadonlyArray<number>): Promise<void> {
        for (const [player, page] of table.pages.entries()) {
            if (!gone.includes(player)) {
                await page.currentOpening();
                expect(await disclose(player, await journalOf(player), table.envelopes[player].receivedKeys(), [])).toBe(true);
            }
        }
    }

    async function shareOf(player: number): Promise<ProvenShare> {
        return ending.shareOf(player, await table.made.players[player].keyShare() as bigint);
    }

    /** The players the audit names, then the ones it can not judge */
    async function audited(): Promise<[number[], number[]]> {
        const { forgers, unverified }: Audit = await ending.audit(0);
        return [[...forgers.keys()], [...unverified]];
    }

    beforeEach(async () => {
        sessionStorage.clear();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        table = await InfectionContacts.start(cipher, PLAYERS);
        ending = new MatchEnding(table.made.draw, table.ledger);
    });

    afterEach(() => vi.restoreAllMocks());

    test('should tell the real world once a majority of the players opened the draw', async () => {
        for (const player of [4, 1]) {
            const { share, proof }: ProvenShare = await shareOf(player);
            expect(await ending.open(player, share.toString(16), proof)).toBe(true);
            expect(ending.world()).toBeUndefined();
        }
        const { share, proof }: ProvenShare = await shareOf(0);
        await ending.open(0, share.toString(16), proof);

        const counts: ReadonlyArray<number | undefined> = await Promise.all(table.made.draw.list.map((cipherText) => table.made.decrypt(cipherText)));
        expect(ending.world()).toBe(counts.indexOf(1));
    });

    test('should refuse a share not made with the share of the key of its player', async () => {
        const { share, proof }: ProvenShare = await shareOf(BOB);
        for (const [player, value, given] of [[CAROL, share, proof], [BOB, cipher.generator, proof], [BOB, share, null], [BOB, 0n, proof]] as const) {
            expect(await ending.open(player, value.toString(16), given)).toBe(false);
        }
    });

    test('should refuse a journal the player did not commit to, or of another form than the one of a page, or keys of another form', async () => {
        await table.meet(ALICE, BOB);
        const journal: string = await journalOf(ALICE);
        const disclosures: ReadonlyArray<[unknown, unknown]> = [
            [JOURNAL, []], [undefined, []], [await journalOf(BOB), []], [journal, null], [journal, ['key']], [journal, [1]], [journal, Array.from({ length: 4001 }, () => JOURNAL)],
        ];
        for (const [value, keys] of disclosures) {
            expect(await disclose(ALICE, value, keys, [])).toBe(false);
        }
        expect(await disclose(ALICE, journal, [], null)).toBe(false);
        // No key derives from an empty one, its digest committed to
        const committed = vi.spyOn(table.made.draw.journals, 'get').mockReturnValue(await CryptoHelper.sha256(''));
        expect(await disclose(ALICE, '', [], [])).toBe(false);
        committed.mockRestore();
        expect(await disclose(ALICE, journal, [], [])).toBe(true);
    });

    describe('audit', () => {
        test('should find nothing against honest players, some of them gone', async () => {
            for (const [from, to] of [[ALICE, BOB], [CAROL, ALICE], [BOB, ALICE], [DAVE, CAROL], [ALICE, BOB]]) {
                table.heal(from);
                await table.meet(from, to);
            }
            await disclosed(ALICE);
            expect(await audited()).toEqual([[], []]);
        });

        test('should name both players of a contact giving states the rules do not, once', async () => {
            await table.meet(ALICE, BOB);
            const { seal: sealed, after } = await table.conclude(CAROL, DAVE);
            table.ledger.conclude(table.next, sealed, [after[1], after[1]], table.messageOf(CAROL));
            table.confirm(CAROL, DAVE);
            await disclosed();

            const { forgers }: Audit = await ending.audit(0);
            expect([...forgers]).toEqual([CAROL, DAVE].map((player: number) => [player, { from: `player-${ player }`, type: 'contact', payload: 1 }]));
        });

        test('should name both players of a contact whose envelopes hold no opening', async () => {
            await table.conclude(ALICE, BOB);
            const { pairKey } = await table.made.players[BOB].sealingKeys(ALICE) as { pairKey: bigint };
            table.ledger.accept(0, await seal(await journalOf(BOB), context('accept'), BOB, [{ player: ALICE, pairKey }], 'opening'));
            const { concluded, after } = { concluded: await seal(await journalOf(ALICE), context('conclude'), ALICE, [{ player: BOB, pairKey }], 'none'),
                after: [table.ledger.stateOf(ALICE), table.ledger.stateOf(BOB)] as const };
            table.ledger.conclude(0, concluded, after, table.messageOf(ALICE));
            table.confirm(ALICE, BOB);
            await disclosed();
            expect(await audited()).toEqual([[ALICE, BOB], []]);
        });

        test('should name alone the author of an envelope its journal does not open', async () => {
            const { seal: sealed, after } = await table.conclude(ALICE, BOB);
            const { pairKey } = await table.made.players[BOB].sealingKeys(ALICE) as { pairKey: bigint };
            const other: SealedEnvelope = await seal(JOURNAL, context('accept'), BOB, [{ player: ALICE, pairKey }],
                table.ledger.veils.write(await table.pages[BOB].currentOpening() as never));
            table.ledger.accept(0, other);
            table.ledger.conclude(0, sealed, after, table.messageOf(ALICE));
            table.confirm(ALICE, BOB);
            await disclosed();

            expect(await audited()).toEqual([[BOB], []]);
        });

        test('should name both players of a forged contact, its author sealing it with another secret to take the blame alone', async () => {
            const { after } = await table.conclude(ALICE, BOB);
            const { pairKey } = await table.made.players[BOB].sealingKeys(ALICE) as { pairKey: bigint };
            const forged: SealedEnvelope = await seal(JOURNAL, context('conclude'), ALICE, [{ player: BOB, pairKey }], 'none');
            table.ledger.conclude(0, forged, [after[1], after[1]], table.messageOf(ALICE));
            table.confirm(ALICE, BOB);
            const key: string = await envelopeKey(JOURNAL, context('conclude'), forged.nonce);

            // Whether the accomplice gives the key it received, or tells it has none
            for (const keys of [[key], []]) {
                await disclosed(BOB);
                await disclose(BOB, await journalOf(BOB), keys, []);
                expect(await audited()).toEqual([[ALICE, BOB], []]);
            }
        });

        test('should name alone the author of an envelope its journal does not open, its recipient gone', async () => {
            const { seal: sealed, after } = await table.conclude(ALICE, BOB);
            table.ledger.conclude(0, { ...sealed, nonce: 'a'.repeat(24) }, after, table.messageOf(ALICE));
            table.confirm(ALICE, BOB);
            await disclosed(BOB);
            expect((await audited())[0]).toEqual([ALICE]);
        });

        test('should name once a player not giving the keys it received from players gone, themselves left out', async () => {
            await table.meet(ALICE, BOB);
            await table.meet(CAROL, BOB);
            await disclosed(ALICE, BOB, CAROL);
            await disclose(BOB, await journalOf(BOB), [], []);
            expect(await audited()).toEqual([[BOB], [ALICE, CAROL]]);
        });

        test('should name a player giving a wrong key', async () => {
            await table.meet(ALICE, BOB);
            await disclosed(ALICE, BOB);
            await disclose(BOB, await journalOf(BOB), [JOURNAL], []);
            expect(await audited()).toEqual([[BOB], [ALICE]]);
        });

        test('should not judge the contacts of two players both gone', async () => {
            await table.meet(ALICE, BOB);
            await table.meet(BOB, ALICE);
            await table.meet(BOB, CAROL);
            await disclosed(ALICE, BOB);
            expect(await audited()).toEqual([[], [ALICE, BOB]]);
        });
    });
});
