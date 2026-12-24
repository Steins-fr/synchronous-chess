import { HealingCounts } from './healing-counts';

describe('HealingCounts', () => {
    let healings: HealingCounts;

    beforeEach(() => healings = new HealingCounts([0, 0, 0]));

    it('should count the vaccines used since the last contact, as many as the other players at most', () => {
        healings.heal(1);
        expect([healings.counts(), healings.canHeal(1)]).toEqual([[0, 1, 0], true]);
        healings.heal(1);
        expect([healings.canHeal(1), healings.canHeal(0)]).toEqual([false, true]);

        healings.apply(1);
        expect(healings.counts()).toEqual([0, 0, 0]);
    });

    it('should tell what a player seen all along used, and what one out of a closed room may have used', () => {
        healings.heal(0);
        expect([0, 1, 2].map((count: number) => healings.mayBe(0, count))).toEqual([false, true, false]);

        healings.hide(0);
        expect(healings.counts()).toEqual([0, 0, 0]);
        healings.heal(0);
        expect([0, 1, 2].map((count: number) => healings.mayBe(0, count))).toEqual([false, true, true]);

        healings.apply(0);
        expect([0, 1].map((count: number) => healings.mayBe(0, count))).toEqual([true, false]);
    });

    it('should go on apart from its copy, the players hidden included', () => {
        healings.hide(0);
        healings.heal(1);
        const copy: HealingCounts = healings.copy();
        copy.heal(1);
        healings.apply(0);
        healings.hide(2);

        expect([healings.counts(), copy.counts()]).toEqual([[0, 1, 0], [0, 2, 0]]);
        expect([healings.mayBe(0, 1), copy.mayBe(0, 1), copy.mayBe(2, 1)]).toEqual([false, true, false]);
    });
});
