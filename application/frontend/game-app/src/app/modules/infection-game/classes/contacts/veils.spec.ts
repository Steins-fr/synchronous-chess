import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { TEST_GROUP } from '@testing/sra-test-group';
import { describe, expect, test } from 'vitest';
import { Opening, Veils } from './veils';

describe('Veils', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    const secret: bigint = 987654321n;
    const key: bigint = cipher.power(secret);
    const draw = [0, 0, 1, 0].map((count: number) => cipher.encrypt(count, key, cipher.randomScalar()));
    const veils = new Veils(cipher, draw, key, 5);

    test('should hide the state of the real world', () => {
        const randomness: bigint = Veils.randomness();
        expect(cipher.decryptWithKey(veils.veil({ states: [1, 2, 7, 0], randomness }), secret, 15)).toEqual(7);
        expect(cipher.decryptWithKey(veils.veil({ states: [1, 2, 0, 9], randomness }), secret, 15)).toEqual(0);
        expect(veils.veil({ states: [1, 2, 7, 0], randomness })).not.toEqual(veils.veil({ states: [1, 2, 7, 0], randomness: Veils.randomness() }));
    });

    test('should tell the opening of a veiled state from another one', () => {
        const opening: Opening = { states: [1, 2, 7, 0], randomness: Veils.randomness() };
        const veiled = veils.veil(opening);

        expect(veils.isOpening(veiled, opening)).toBe(true);
        expect(veils.isOpening(veiled, { ...opening, states: [1, 3, 7, 0] })).toBe(false);
        expect(veils.isOpening(veiled, { ...opening, randomness: opening.randomness + 1n })).toBe(false);
        expect(veils.isOpening({ ...veiled, c2: veiled.c1 }, opening)).toBe(false);
    });

    test('should write an opening, always as long, then read it', () => {
        const opening: Opening = { states: [1, 2, 9, 0], randomness: 5n };
        expect(veils.write(opening)).toEqual(`1290${ '5'.padStart(64, '0') }`);
        expect(veils.read(veils.write(opening))).toEqual(opening);
    });

    test('should read no opening of another form, nor a state no device of the match reaches', () => {
        const randomness: string = '5'.padStart(64, '0');
        [undefined, 12, '', `129${ randomness }`, `12900${ randomness }`, `129Z${ randomness }`, `129a${ randomness }`]
            .forEach((text: unknown) => expect(veils.read(text)).toBeUndefined());
    });
});
