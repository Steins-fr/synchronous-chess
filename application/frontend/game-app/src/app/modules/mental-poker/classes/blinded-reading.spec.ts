import { describe, expect, test } from 'vitest';
import { TEST_GROUP } from '@testing/sra-test-group';
import { dealThresholdKey } from '@testing/threshold-players';
import { blind, Blinding, readBlinded, verifyBlinding } from './blinded-reading';
import { ElGamalCipherText, ExponentialElGamal } from './exponential-elgamal';
import { proveEqualLogs } from './zk-proofs';

describe('blinded reading', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    const { key, shares } = dealThresholdKey(cipher, 5);
    const cipherText: ElGamalCipherText = cipher.encrypt(5, key.key, cipher.randomScalar());

    /** The shares of the players of a blinded value */
    const sharesOf = (value: bigint, players: ReadonlyArray<number>): ReadonlyMap<number, bigint> =>
        new Map(players.map((player: number) => [player, cipher.share({ c1: value, c2: 1n }, shares[player])]));

    test('should give the count to the player who blinded it, not to the others', async () => {
        // Given
        const secret: bigint = cipher.randomScalar();
        const { blinded }: Blinding = await blind(cipher, 'check:0', cipherText, secret);

        // When
        const given: ReadonlyMap<number, bigint> = sharesOf(blinded, [0, 2, 3]);

        // Then
        expect(readBlinded(cipher, key, cipherText, secret, given, 10)).toEqual(5);
        expect(readBlinded(cipher, key, cipherText, secret + 1n, given, 10)).toBeUndefined();
        expect(key.decrypt(cipherText, given, 10)).toBeUndefined();
    });

    test('should read a cipher text whose count every page knows, never encrypted', async () => {
        // Given
        const known: ElGamalCipherText = { c1: 1n, c2: 1n };
        const secret: bigint = cipher.randomScalar();

        // When
        const { blinded, proof }: Blinding = await blind(cipher, 'check:0', known, secret);

        // Then
        expect(await verifyBlinding(cipher, 'check:0', known, blinded, proof)).toBe(true);
        expect(readBlinded(cipher, key, known, secret, sharesOf(blinded, [1, 2, 4]), 10)).toEqual(0);
    });

    test('should prove the value is the cipher text of the player, for its context only', async () => {
        // Given
        const other: ElGamalCipherText = cipher.encrypt(3, key.key, cipher.randomScalar());

        // When
        const { blinded, proof }: Blinding = await blind(cipher, 'check:0', cipherText, cipher.randomScalar());

        // Then
        expect(await verifyBlinding(cipher, 'check:0', cipherText, blinded, proof)).toBe(true);
        expect(await verifyBlinding(cipher, 'check:1', cipherText, blinded, proof)).toBe(false);
        expect(await verifyBlinding(cipher, 'check:0', other, blinded, proof)).toBe(false);
    });

    test('should refuse the value of another reading blinded again', async () => {
        // Given
        const own: ElGamalCipherText = cipher.encrypt(3, key.key, cipher.randomScalar());
        const { blinded }: Blinding = await blind(cipher, 'check:0', cipherText, cipher.randomScalar());
        const secret: bigint = cipher.randomScalar();

        // When
        const reused: bigint = blinded * cipher.power(secret) % TEST_GROUP.prime;
        const { proof }: Blinding = await blind(cipher, 'check:1', { ...own, c1: blinded }, secret);

        // Then
        expect(await verifyBlinding(cipher, 'check:1', own, reused, proof)).toBe(false);
    });

    test('should refuse the proof of another reader copied, which would tell everyone the difference of both counts', async () => {
        // Given
        const other: ElGamalCipherText = cipher.encrypt(3, key.key, cipher.randomScalar());
        const secret: bigint = cipher.randomScalar();

        // When
        const { proof }: Blinding = await blind(cipher, 'check', cipherText, secret);
        const copied: bigint = other.c1 * cipher.power(secret) % TEST_GROUP.prime;

        // Then
        expect(await verifyBlinding(cipher, 'check', other, copied, proof)).toBe(false);
    });

    test('should refuse a value that is not a square, its proof valid or not', async () => {
        // Given
        const verdicts: boolean[] = [];

        // When: the proof of -g^t passes once its challenge is even
        for (let attempt = 0; attempt < 20; attempt++) {
            const secret: bigint = cipher.randomScalar();
            const factor: bigint = TEST_GROUP.prime - cipher.power(secret);
            const blinded: bigint = cipherText.c1 * factor % TEST_GROUP.prime;
            const context: string = ['check', ...[cipherText.c1, cipherText.c2, blinded].map((value: bigint) => value.toString(16))].join('|');
            const proof = await proveEqualLogs(cipher, context, [cipher.generator], [factor], secret);
            verdicts.push(await verifyBlinding(cipher, 'check', cipherText, blinded, proof));
        }

        // Then
        expect(verdicts).not.toContain(true);
        expect(await verifyBlinding(cipher, 'check', cipherText, 0n, ['1', '1'])).toBe(false);
    });

    test('should refuse a cipher text not blinded', async () => {
        // When
        const { blinded, proof }: Blinding = await blind(cipher, 'check:0', cipherText, 0n);

        // Then
        expect(blinded).toEqual(cipherText.c1);
        expect(await verifyBlinding(cipher, 'check:0', cipherText, blinded, proof)).toBe(false);
    });
});
