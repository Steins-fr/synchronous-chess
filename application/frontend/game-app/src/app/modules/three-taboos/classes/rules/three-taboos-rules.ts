import { SeededRandom } from '@app/modules/commit-reveal/classes/seeded-random';
import { CardContext, isTaboo, Taboo, tabooRefusal } from './taboo';

/** What the first player seated picks */
export interface ThreeTaboosSetup {
    /** The attacks of each player */
    readonly attacks: number;
    /** The seconds of an attack */
    readonly attackTime: number;
}

export interface ThreeTaboosRules {
    /** The seats of the table, one per player */
    readonly seats: number;
    /**
     * The seconds of each phase, a phase closing as soon as its player acted: to commit and reveal the random parts of the
     * draw, to reveal the split of the money or the true taboo. They exceed the 10 seconds of the watch of the censorship:
     * a sequencer holding a reveal is caught before the end
     */
    readonly drawTime: number;
    readonly revealTime: number;
    /** The seconds to compose a card */
    readonly composeTime: number;
    /** The seconds to read a card before its attack: nothing counts meanwhile, a message on its way least of all */
    readonly readTime: number;
    /** The seconds an attack goes on over its time, told by no page: the last act clicked is on its way to the chain */
    readonly graceTime: number;
    /** The seconds more a phase waits for a player away, once */
    readonly awayTime: number;
    /** The settings offered, the default ones among them */
    readonly attackCounts: ReadonlyArray<number>;
    readonly defaultAttacks: number;
    readonly attackTimes: ReadonlyArray<number>;
    readonly defaultAttackTime: number;
    /** The money each player starts the match with, in millions */
    readonly startMoney: number;
    /** What an out costs, in millions, or all its player has */
    readonly fine: number;
    /** The outs of a player ending the match */
    readonly maxOuts: number;
    /** The taboos of a card, one less when reduced */
    readonly cardSize: number;
}

/** The Taboo Game of Liar Game, its times shortened for a room */
export const THREE_TABOOS_RULES: ThreeTaboosRules = {
    seats: 2,
    drawTime: 20,
    revealTime: 15,
    composeTime: 120,
    readTime: 5,
    graceTime: 2,
    awayTime: 15,
    attackCounts: [2, 3, 4],
    defaultAttacks: 3,
    attackTimes: [60, 120, 180, 300],
    defaultAttackTime: 120,
    startMoney: 100,
    fine: 100,
    maxOuts: 2,
    cardSize: 3,
};

/** Whether a setup received from the network is one the rules offer */
export function isSetup(rules: ThreeTaboosRules, setup: Readonly<Record<keyof ThreeTaboosSetup, unknown>>): setup is ThreeTaboosSetup {
    return (rules.attackCounts as unknown[]).includes(setup.attacks) && (rules.attackTimes as unknown[]).includes(setup.attackTime);
}

/** Whether a value is some money between two bounds: a whole number of millions */
export function isMoney(value: unknown, least: number, most: number): value is number {
    return Number.isInteger(value) && (value as number) >= least && (value as number) <= most;
}

/** The taboos a card holds */
export function cardSizeOf(rules: ThreeTaboosRules, reduced: boolean): number {
    return reduced ? rules.cardSize - 1 : rules.cardSize;
}

/** Whether a value received from the network is the card of a defender: its taboos, of the catalogue, going together */
export function isCard(rules: ThreeTaboosRules, value: unknown, context: CardContext): value is ReadonlyArray<Taboo> {
    return Array.isArray(value) && value.length === cardSizeOf(rules, context.reduced) && value.every(isTaboo)
        && value.every((taboo: Taboo, index: number) => tabooRefusal(taboo, value.slice(0, index), context) === null);
}

/** The attacker of the first turn, drawn alike on every page from the seed of the match: no player chose it */
export async function drawAttacker(seed: string, rules: ThreeTaboosRules): Promise<number> {
    return new SeededRandom(`${ seed }:attacker`).below(rules.seats);
}
