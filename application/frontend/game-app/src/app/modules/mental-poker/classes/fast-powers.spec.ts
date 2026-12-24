import { describe, expect, test } from 'vitest';
import { TEST_GROUP } from '@testing/sra-test-group';
import { FixedBasePowers, MultiPowers } from './fast-powers';
import { MODP_2048_GROUP, modPow } from './sra-cipher';

describe('fast powers', () => {
    const { prime, order } = TEST_GROUP;

    describe('FixedBasePowers', () => {
        test.each<[string, bigint]>([
            ['0', 0n], ['1', 1n], ['a digit', 31n], ['a digit of 0', 32n], ['a long exponent', order / 3n], ['the greatest exponent', order - 1n],
        ])('should raise its base to %s', (_: string, exponent: bigint) => {
            expect(new FixedBasePowers(9n, TEST_GROUP).power(exponent)).toEqual(modPow(9n, exponent, prime));
        });

        test('should take an exponent modulo the order of the group', () => {
            // Given
            const powers = new FixedBasePowers(9n, TEST_GROUP);

            // Then
            expect(powers.base).toEqual(9n);
            expect(powers.power(order)).toEqual(1n);
            expect(powers.power(order + 5n)).toEqual(9n ** 5n);
        });

        test('should raise a base of the group of the app', () => {
            // Given
            const exponent: bigint = MODP_2048_GROUP.order / 7n;

            // Then
            expect(new FixedBasePowers(4n, MODP_2048_GROUP).power(exponent)).toEqual(modPow(4n, exponent, MODP_2048_GROUP.prime));
        });
    });

    describe('MultiPowers', () => {
        test('should multiply the powers of its bases, whatever the lengths of their exponents', () => {
            // Given
            const bases: ReadonlyArray<bigint> = [4n, 9n, 25n];
            const powers = new MultiPowers(bases, prime);
            const naive = (exponents: ReadonlyArray<bigint>): bigint =>
                exponents.reduce((product: bigint, exponent: bigint, index: number) => product * modPow(bases[index], exponent, prime) % prime, 1n);

            // Then
            [[order / 5n, 3n, 0n], [1n, 2n, 3n], [order - 1n, order - 2n, 1024n]]
                .forEach((exponents: ReadonlyArray<bigint>) => expect(powers.product(exponents)).toEqual(naive(exponents)));
        });

        test('should give 1 for no base, and for exponents of 0', () => {
            expect(new MultiPowers([], prime).product([])).toEqual(1n);
            expect(new MultiPowers([4n], prime).product([0n])).toEqual(1n);
        });
    });
});
