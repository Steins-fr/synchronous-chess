import { DeviceState } from './device';
import { InfectionSetup, VictoryRule } from './infection-rules';

export interface Standing {
    readonly player: number;
    readonly state: DeviceState;
    /** The place of the player, from 1: the players alike share it */
    readonly place: number;
    readonly winner: boolean;
}

/** The healthy players first, then the ones with the most vaccines */
function compare(a: DeviceState, b: DeviceState): number {
    return Number(a.infected) - Number(b.infected) || b.vaccines - a.vaccines;
}

/**
 * The ranking of the match and its winners, several at once when they are alike
 *
 * @param states the state of each player in the end, none for one out of the ranking: it cheated, or its contacts can not be told
 */
export function standingsOf(setup: Readonly<InfectionSetup>, states: ReadonlyArray<DeviceState | null>): ReadonlyArray<Standing> {
    const ranked: ReadonlyArray<Omit<Standing, 'winner'>> = states
        .flatMap((state: DeviceState | null, player: number) => state === null ? [] : [{ player, state }])
        .sort((a, b) => compare(a.state, b.state) || a.player - b.player)
        .map(({ player, state }, _, sorted) => ({
            player,
            state,
            place: 1 + sorted.filter((other: { readonly state: DeviceState }) => compare(other.state, state) < 0).length,
        }));
    const qualifies = ({ state }: { readonly state: DeviceState }): boolean =>
        setup.victory !== VictoryRule.RANKING && !state.infected && state.vaccines >= setup.threshold;
    // The last place winning, when the qualified ones do not take it all: the players alike win together
    const lastPlace: number = setup.victory === VictoryRule.HALF ? Math.floor(states.length / 2) : Number(!ranked.some((standing) => qualifies(standing)));

    return ranked.map((standing: Omit<Standing, 'winner'>) => ({ ...standing, winner: qualifies(standing) || standing.place <= lastPlace }));
}
