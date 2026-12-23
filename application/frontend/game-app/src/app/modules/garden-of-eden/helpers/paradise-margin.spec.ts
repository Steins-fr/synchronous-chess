import { describe, expect, test } from 'vitest';
import { EDEN_RULES } from '../classes/rules/eden-rules';
import { ParadiseMargin, paradiseMargin, ParadiseRisk } from './paradise-margin';

describe('paradiseMargin', () => {
    test.each<[string, number, ParadiseMargin]>([
        ['any loss puts out', -400, { amount: 100, part: 100 / 1500, risk: ParadiseRisk.HIGH }],
        ['a lone red apple only puts out', -300, { amount: 200, part: 200 / 1500, risk: ParadiseRisk.LONE_RED }],
        ['a lone red apple puts out at the floor', 500, { amount: 1000, part: 1000 / 1500, risk: ParadiseRisk.LONE_RED }],
        ['a lone red apple leaves in', 600, { amount: 1100, part: 1100 / 1500, risk: ParadiseRisk.NONE }],
        ['is far over the floor, its gauge full', 2400, { amount: 2900, part: 1, risk: ParadiseRisk.NONE }],
    ])('should tell the margin of a balance which %s', (_, balance: number, margin: ParadiseMargin) => {
        expect(paradiseMargin(balance, EDEN_RULES)).toEqual(margin);
    });
});
