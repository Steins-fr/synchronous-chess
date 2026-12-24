import { describe, expect, test, vi } from 'vitest';
import { CryptoHelper } from '@app/helpers/crypto.helper';
import { TEST_GROUP } from '@testing/sra-test-group';
import { ElGamalCipherText, ExponentialElGamal } from './exponential-elgamal';
import { ListRotation, RotationProof } from './list-rotation';

describe('ListRotation', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    const secret: bigint = cipher.randomScalar();
    const key: bigint = cipher.power(secret);
    const rotation = new ListRotation(cipher, key);
    const LENGTH: number = 6;

    const scalars = (length: number = LENGTH): ReadonlyArray<bigint> => Array.from({ length }, () => cipher.randomScalar());
    const countsOf = (list: ReadonlyArray<ElGamalCipherText>): ReadonlyArray<number | undefined> =>
        list.map((cipherText: ElGamalCipherText) => cipher.decryptWithKey(cipherText, secret, 5));
    const encrypt = (counts: ReadonlyArray<number>): ReadonlyArray<ElGamalCipherText> =>
        counts.map((count: number) => cipher.encrypt(count, key, cipher.randomScalar()));

    test('should start from a list whose first cipher text hides 1', () => {
        expect(countsOf(ListRotation.start(cipher, 3))).toEqual([1, 0, 0]);
    });

    test('should rotate the list, each cipher text under another randomness', async () => {
        // Given
        const input: ReadonlyArray<ElGamalCipherText> = encrypt([0, 1, 2, 3, 4, 5]);

        // When
        const output: ReadonlyArray<ElGamalCipherText> = await rotation.rotate(input, 2, scalars());

        // Then
        expect(countsOf(output)).toEqual([2, 3, 4, 5, 0, 1]);
        output.forEach(({ c1 }: ElGamalCipherText) => expect(input.map((cipherText: ElGamalCipherText) => cipherText.c1)).not.toContain(c1));
    });

    test.each<[number]>([[0], [1], [5]])('should prove a rotation by %s, for its context only', async (offset: number) => {
        // Given
        const input: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);
        const randomness: ReadonlyArray<bigint> = scalars();
        const output: ReadonlyArray<ElGamalCipherText> = await rotation.rotate(input, offset, randomness);

        // When
        const proof: RotationProof = await rotation.prove('rotate:0', input, output, offset, randomness);

        // Then
        expect(await rotation.verify('rotate:0', input, output, proof)).toBe(true);
        expect(await rotation.verify('rotate:1', input, output, proof)).toBe(false);
        expect(await rotation.verify('rotate:0', output, output, proof)).toBe(false);
    });

    test('should prove a chain of rotations, each one from the former list', async () => {
        // Given
        let list: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);

        for (const offset of [2, 3, 4]) {
            // When
            const randomness: ReadonlyArray<bigint> = scalars();
            const output: ReadonlyArray<ElGamalCipherText> = await rotation.rotate(list, offset, randomness);
            const proof: RotationProof = await rotation.prove('rotate', list, output, offset, randomness);

            // Then
            expect(await rotation.verify('rotate', list, output, proof)).toBe(true);
            list = output;
        }
        // 1 is at 0, then at -2, -5 and -9, modulo 6
        expect(countsOf(list)).toEqual([0, 0, 0, 1, 0, 0]);
    });

    describe('should not prove', () => {
        test.each<[string, ReadonlyArray<number>]>([
            ['a list of two 1', [1, 0, 0, 1, 0, 0]],
            ['a list without any 1', [0, 0, 0, 0, 0, 0]],
            ['a list of other counts', [0, 1, 2, 3, 4, 5]],
        ])('%s', async (_: string, counts: ReadonlyArray<number>) => {
            // Given
            // The randomness of this input is 0, so only the counts of the output make it another list
            const input: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);
            const randomness: ReadonlyArray<bigint> = scalars();
            const forged: ReadonlyArray<ElGamalCipherText> = counts.map((count: number, index: number) => cipher.encrypt(count, key, randomness[index]));

            // Then
            for (let offset = 0; offset < LENGTH; offset++) {
                expect(await rotation.verify('rotate', input, forged, await rotation.prove('rotate', input, forged, offset, randomness))).toBe(false);
            }
        });

        test('a new list, its 1 placed by the player', async () => {
            // Given
            const input: ReadonlyArray<ElGamalCipherText> = await rotation.rotate(ListRotation.start(cipher, LENGTH), 1, scalars());
            const randomness: ReadonlyArray<bigint> = scalars();
            const replaced: ReadonlyArray<ElGamalCipherText> = [0, 0, 0, 1, 0, 0].map((count: number, index: number) => cipher.encrypt(count, key, randomness[index]));

            // Then
            for (let offset = 0; offset < LENGTH; offset++) {
                expect(await rotation.verify('rotate', input, replaced, await rotation.prove('rotate', input, replaced, offset, randomness))).toBe(false);
            }
        });

        test('a rotation whose changes cancel out, but for the weights the lists give', async () => {
            // Given
            const input: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);
            const randomness: ReadonlyArray<bigint> = scalars();
            const output: ReadonlyArray<ElGamalCipherText> = await rotation.rotate(input, 2, randomness);

            // When
            const factors: ReadonlyMap<number, bigint> = new Map([[1, cipher.generator], [3, cipher.inverseGenerator]]);
            const changed: ReadonlyArray<ElGamalCipherText> = output.map((cipherText: ElGamalCipherText, index: number) =>
                cipher.multiply(cipherText, { c1: 1n, c2: factors.get(index) ?? 1n }));

            // Then
            expect(await rotation.verify('rotate', input, output, await rotation.prove('rotate', input, output, 2, randomness))).toBe(true);
            expect(await rotation.verify('rotate', input, changed, await rotation.prove('rotate', input, changed, 2, randomness))).toBe(false);
        });

        test('another list with the proof of a rotation, both lists being bound by the weights', async () => {
            // Given
            const input: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);
            const randomness: ReadonlyArray<bigint> = scalars();
            const output: ReadonlyArray<ElGamalCipherText> = await rotation.rotate(input, 2, randomness);
            const sha256 = vi.spyOn(CryptoHelper, 'sha256');

            // When
            await rotation.prove('rotate', input, output, 2, randomness);

            // Then
            const [statement] = sha256.mock.calls[0];
            [...input, ...output].forEach(({ c1, c2 }: ElGamalCipherText) => expect(statement).toContain(`|${ c1.toString(16) }|${ c2.toString(16) }`));
            const digest: string = await sha256.mock.results[0].value;
            sha256.mock.calls.slice(1).forEach(([text]: [string]) => expect(text.startsWith(`${ digest }|`)).toBe(true));
            sha256.mockRestore();
        });

        test('a rotation with a cipher text changed', async () => {
            // Given
            const input: ReadonlyArray<ElGamalCipherText> = encrypt([1, 0, 0, 0, 0, 0]);
            const randomness: ReadonlyArray<bigint> = scalars();
            const output: ReadonlyArray<ElGamalCipherText> = await rotation.rotate(input, 3, randomness);

            // When
            const changed: ReadonlyArray<ElGamalCipherText> = output.map((cipherText: ElGamalCipherText, index: number) =>
                index === 4 ? cipher.multiply(cipherText, { c1: 1n, c2: cipher.generator }) : cipherText);

            // Then
            expect(await rotation.verify('rotate', input, changed, await rotation.prove('rotate', input, changed, 3, randomness))).toBe(false);
        });
    });

    describe('received from a peer', () => {
        const values: ReadonlyArray<string> = Array.from({ length: LENGTH }, () => '1');

        test.each<[string, unknown]>([
            ['nothing', null],
            ['no list', { challenges: '1', responses: values }],
            ['a missing challenge', { challenges: values.slice(1), responses: values }],
            ['a malformed response', { challenges: values, responses: ['x', ...values.slice(1)] }],
            ['a malformed challenge', { challenges: ['x', ...values.slice(1)], responses: values }],
            ['a challenge of more than 128 bits', { challenges: [(1n << 128n).toString(16), ...values.slice(1)], responses: values }],
        ])('should refuse a proof with %s', async (_: string, proof: unknown) => {
            const list: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);
            expect(await rotation.verify('rotate', list, list, proof)).toBe(false);
        });

        test('should refuse a list of another length', async () => {
            // Given
            const list: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);

            // Then
            expect(await rotation.verify('rotate', list, list.slice(1), { challenges: values, responses: values })).toBe(false);
        });
    });

    test('should yield to the browser between its steps', async () => {
        // Given
        const pause = vi.fn(() => Promise.resolve());
        const input: ReadonlyArray<ElGamalCipherText> = ListRotation.start(cipher, LENGTH);

        // When
        await new ListRotation(cipher, key, pause).rotate(input, 1, scalars());

        // Then
        expect(pause).toHaveBeenCalledTimes(LENGTH);
    });
});
