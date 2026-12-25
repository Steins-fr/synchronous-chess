import { describe, expect, test } from 'vitest';
import { Money, moneyOf } from './money.helper';

describe('moneyOf', () => {
    test.each<[number, Money]>([
        [0, { bundles: 0, loose: false }],
        [9, { bundles: 0, loose: true }],
        [40, { bundles: 4, loose: false }],
        [41, { bundles: 4, loose: true }],
    ])('should give %i million in bundles of 10 million, a few banknotes for the rest', (amount: number, money: Money) => {
        expect(moneyOf(amount)).toEqual(money);
    });

    test.each<[number, Money]>([
        [19, { bundles: 0, loose: true }],
        [41, { bundles: 2, loose: true }],
        [200, { bundles: 10, loose: false }],
    ])('should give %i million in larger bundles, of 20 million', (amount: number, money: Money) => {
        expect(moneyOf(amount, 20)).toEqual(money);
    });
});
