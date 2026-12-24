import { describe, expect, test } from 'vitest';
import { DerivedSecrets } from './derived-secrets';

describe('DerivedSecrets', () => {
    const seed: string = '00'.repeat(32);

    test('should give the same secret again for a label, another one for another label or seed', async () => {
        // Given
        const secrets = new DerivedSecrets(seed);

        // When
        const secret: string = await secrets.hex('journal');

        // Then
        expect(secret).toMatch(/^[0-9a-f]{64}$/);
        expect(await secrets.hex('journal')).toEqual(secret);
        expect(await new DerivedSecrets(seed).hex('journal')).toEqual(secret);
        expect(await secrets.hex('rotation')).not.toEqual(secret);
        expect(await new DerivedSecrets('11'.repeat(32)).hex('journal')).not.toEqual(secret);
    });

    test('should derive integers below their bound, longer than a digest too', async () => {
        // Given
        const secrets = new DerivedSecrets(seed);
        const bound: bigint = 1n << 600n;

        // When
        const long: bigint = await secrets.below('long', bound);
        const offsets: ReadonlyArray<bigint> = await Promise.all(Array.from({ length: 60 }, (_, index: number) => secrets.below(`offset:${ index }`, 3n)));

        // Then
        expect(long < bound).toBe(true);
        expect(long > 1n << 400n).toBe(true);
        expect(new Set(offsets)).toEqual(new Set([0n, 1n, 2n]));
    });

    test('should derive the exponents from 1 to the order excluded', async () => {
        // Given
        const secrets = new DerivedSecrets(seed);

        // When
        const scalars: ReadonlyArray<bigint> = await Promise.all(Array.from({ length: 40 }, (_, index: number) => secrets.scalar(`scalar:${ index }`, 3n)));

        // Then
        expect(new Set(scalars)).toEqual(new Set([1n, 2n]));
    });

    test('should draw seeds of 256 bits', () => {
        // When
        const drawn: ReadonlyArray<string> = [DerivedSecrets.drawSeed(), DerivedSecrets.drawSeed()];

        // Then
        drawn.forEach((value: string) => expect(value).toMatch(/^[0-9a-f]{64}$/));
        expect(drawn[0]).not.toEqual(drawn[1]);
    });
});
