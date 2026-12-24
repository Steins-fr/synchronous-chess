import { DeviceState } from './device';
import { InfectionSetup, VictoryRule } from './infection-rules';
import { Standing, standingsOf } from './standings';

const healthy = (vaccines: number): DeviceState => ({ infected: false, vaccines });
const infected = (vaccines: number): DeviceState => ({ infected: true, vaccines });
const setup = (victory: VictoryRule, threshold: number = 2): InfectionSetup => ({ length: 600, victory, threshold });

const places = (standings: ReadonlyArray<Standing>): ReadonlyArray<[number, number]> => standings.map(({ player, place }) => [player, place]);
const winners = (standings: ReadonlyArray<Standing>): ReadonlyArray<number> => standings.filter(({ winner }) => winner).map(({ player }) => player);

describe('standingsOf', () => {
    const states: ReadonlyArray<DeviceState> = [infected(3), healthy(1), healthy(2), infected(0), healthy(3), healthy(1)];

    it('should rank the healthy players first, then by their vaccines, the players alike sharing their place', () => {
        expect(places(standingsOf(setup(VictoryRule.THRESHOLD), states))).toEqual([[4, 1], [2, 2], [1, 3], [5, 3], [0, 5], [3, 6]]);
    });

    it('should qualify the healthy players with enough vaccines', () => {
        expect(winners(standingsOf(setup(VictoryRule.THRESHOLD), states))).toEqual([4, 2]);
        expect(winners(standingsOf(setup(VictoryRule.THRESHOLD, 3), states))).toEqual([4]);
    });

    it('should give the match to the first of the ranking without anyone qualified, several alike', () => {
        expect(winners(standingsOf(setup(VictoryRule.THRESHOLD), [healthy(1), infected(4), healthy(1), healthy(0), infected(0)]))).toEqual([0, 2]);
        expect(winners(standingsOf(setup(VictoryRule.RANKING), states))).toEqual([4]);
    });

    it('should complete the qualified players up to half of the players, the ones alike together', () => {
        expect(winners(standingsOf(setup(VictoryRule.HALF), states))).toEqual([4, 2, 1, 5]);
        expect(winners(standingsOf(setup(VictoryRule.HALF), [healthy(2), healthy(2), healthy(3), healthy(4), infected(0)]))).toEqual([3, 2, 0, 1]);
    });

    it('should leave a player without state out of the ranking', () => {
        expect(places(standingsOf(setup(VictoryRule.THRESHOLD), [healthy(1), null, healthy(4)]))).toEqual([[2, 1], [0, 2]]);
        expect(standingsOf(setup(VictoryRule.THRESHOLD), [null, null])).toEqual([]);
        // Half of the players of the match, the one left out included
        expect(winners(standingsOf(setup(VictoryRule.HALF), [healthy(1), null, healthy(0), infected(1), infected(0), null]))).toEqual([0, 2, 3]);
    });
});
