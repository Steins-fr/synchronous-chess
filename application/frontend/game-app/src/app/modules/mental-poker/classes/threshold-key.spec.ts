import { describe, expect, test } from 'vitest';
import { TEST_GROUP } from '@testing/sra-test-group';
import { dealThresholdKey } from '@testing/threshold-players';
import { ElGamalCipherText, ExponentialElGamal } from './exponential-elgamal';
import { isDealtShare, KeyDeal, maskShare, ProvenShare, ThresholdKey, thresholdOf, unmaskShare, verifyDeal } from './threshold-key';
import { proveEqualLogs, verifyEqualLogs } from './zk-proofs';

describe('threshold key', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);

    test.each<[number, number]>([[4, 3], [5, 3], [6, 4], [7, 4], [8, 5]])('should need a majority of %s players: %s', (players: number, threshold: number) => {
        expect(thresholdOf(players)).toEqual(threshold);
    });

    describe('deal', () => {
        test('should give each player a value it checks against the commitments of the dealer', () => {
            // Given
            const deal = new KeyDeal(cipher, [5n, 7n, 11n]);

            // Then
            expect(deal.shareFor(0)).toEqual(23n);
            expect(deal.shareFor(2)).toEqual(5n + 21n + 99n);
            expect(isDealtShare(cipher, deal.commitments, 2, deal.shareFor(2))).toBe(true);
            expect(isDealtShare(cipher, deal.commitments, 1, deal.shareFor(2))).toBe(false);
            expect(isDealtShare(cipher, deal.commitments, 2, deal.shareFor(2) + 1n)).toBe(false);
        });

        test('should prove its player knows its secret, for its context only', async () => {
            // Given
            const deal = new KeyDeal(cipher, [cipher.randomScalar(), cipher.randomScalar(), cipher.randomScalar()]);

            // When
            const proof = await deal.prove('deal:0');

            // Then
            expect(await verifyDeal(cipher, 'deal:0', 5, deal.commitments, proof)).toBe(true);
            expect(await verifyDeal(cipher, 'deal:1', 5, deal.commitments, proof)).toBe(false);
            // A first commitment made from the ones of the others
            expect(await verifyDeal(cipher, 'deal:0', 5, [...deal.commitments].reverse(), proof)).toBe(false);
        });

        test.each<[number]>([[0], [1], [2], [4]])('should be refused with %s commitments, 3 needed', async (length: number) => {
            // Given
            const deal = new KeyDeal(cipher, [5n, 7n, 11n, 13n]);
            const commitments: ReadonlyArray<bigint> = deal.commitments.slice(0, length);

            // Then
            expect(await verifyDeal(cipher, 'deal:0', 5, commitments, await deal.prove('deal:0'))).toBe(false);
            expect(() => new ThresholdKey(cipher, [...dealThresholdKey(cipher, 5).deals.slice(1).map((other: KeyDeal) => other.commitments), commitments]))
                .toThrow('A deal is not of 3 commitments');
        });
    });

    describe('masked value', () => {
        const [dealer, recipient] = [cipher.randomScalar(), cipher.randomScalar()];
        const pairKey: bigint = cipher.share({ c1: cipher.power(recipient), c2: 1n }, dealer);

        test('should be read by both players of the pair, for its context only', async () => {
            // Given
            const share: bigint = cipher.randomScalar();

            // When
            const masked: bigint = await maskShare(cipher, pairKey, 'deal:0:1', share);

            // Then
            const recipientKey: bigint = cipher.share({ c1: cipher.power(dealer), c2: 1n }, recipient);
            expect(masked).not.toEqual(share);
            expect(await unmaskShare(cipher, recipientKey, 'deal:0:1', masked)).toEqual(share);
            expect(await unmaskShare(cipher, recipientKey, 'deal:1:0', masked)).not.toEqual(share);
        });

        test('should be shown to every page by its recipient, proving the key of the pair', async () => {
            // Given
            const bases: ReadonlyArray<bigint> = [cipher.generator, cipher.power(dealer)];

            // When
            const proof = await proveEqualLogs(cipher, 'complaint', bases, [cipher.power(recipient), pairKey], recipient);

            // Then
            expect(await verifyEqualLogs(cipher, 'complaint', bases, [cipher.power(recipient), pairKey], proof)).toBe(true);
            expect(await verifyEqualLogs(cipher, 'complaint', bases, [cipher.power(recipient), cipher.power(3n)], proof)).toBe(false);
        });
    });

    describe('decryption', () => {
        const { key, shares, deals } = dealThresholdKey(cipher, 5);
        const cipherText: ElGamalCipherText = cipher.encrypt(6, key.key, cipher.randomScalar());
        const decryptWith = (players: ReadonlyArray<number>): number | undefined =>
            key.decrypt(cipherText, new Map(players.map((player: number) => [player, cipher.share(cipherText, shares[player])])), 10);

        test('should have the product of the secrets dealt as its public key', () => {
            expect(key.key).toEqual(cipher.multiplyValues(deals.map(({ commitments }: KeyDeal) => commitments[0])));
            expect(key.threshold).toEqual(3);
        });

        test.each<[ReadonlyArray<number>]>([[[0, 1, 2]], [[4, 2, 0]], [[1, 3, 4]], [[0, 1, 2, 3, 4]]])(
            'should be made by the players %j', (players: ReadonlyArray<number>) => {
                expect(decryptWith(players)).toEqual(6);
            });

        test('should not be made by fewer players', () => {
            expect(() => decryptWith([0, 1])).toThrow('2 shares, 3 needed');
        });

        test('should give no count from a wrong share, nor above the greatest count', () => {
            // Given
            const wrong: ReadonlyMap<number, bigint> = new Map([[0, cipher.share(cipherText, shares[1])], ...[1, 2].map((player: number): [number, bigint] =>
                [player, cipher.share(cipherText, shares[player])])]);

            // Then
            expect(key.decrypt(cipherText, wrong, 10)).toBeUndefined();
            expect(key.decrypt(cipher.multiply(cipherText, { c1: 1n, c2: cipher.power(5n) }), new Map([0, 1, 2].map((player: number) =>
                [player, cipher.share(cipherText, shares[player])])), 10)).toBeUndefined();
        });

        test('should tell a share made with the share of the key of its player from another one', async () => {
            // When
            const { share, proof }: ProvenShare = await key.proveShare('share:1', cipherText.c1, 1, shares[1]);

            // Then
            expect(share).toEqual(cipher.share(cipherText, shares[1]));
            expect(await key.verifyShare('share:1', cipherText.c1, 1, share, proof)).toBe(true);
            expect(await key.verifyShare('share:2', cipherText.c1, 1, share, proof)).toBe(false);
            expect(await key.verifyShare('share:1', cipherText.c1, 2, share, proof)).toBe(false);
            const forged: ProvenShare = await key.proveShare('share:1', cipherText.c1, 1, shares[2]);
            expect(await key.verifyShare('share:1', cipherText.c1, 1, forged.share, forged.proof)).toBe(false);
        });
    });
});
