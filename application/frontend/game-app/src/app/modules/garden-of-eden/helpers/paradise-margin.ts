import { EdenRules } from '../classes/rules/eden-rules';

/** How close to the loss of paradise a balance is */
export enum ParadiseRisk {
    /** Any loss of a round loses it */
    HIGH = 'high',
    /** A lone red apple loses it */
    LONE_RED = 'loneRed',
    NONE = 'none',
}

/** What parts a balance from the loss of paradise */
export interface ParadiseMargin {
    /** In millions */
    readonly amount: number;
    /** From 0 at the floor to 1, where a lone red apple leaves as much as a starting balance of 0 */
    readonly part: number;
    readonly risk: ParadiseRisk;
}

/** The margin of a player still in paradise, by the rules of the game */
export function paradiseMargin(balance: number, rules: EdenRules): ParadiseMargin {
    const amount: number = balance - rules.paradiseFloor;
    const full: number = rules.loneRedLoss - rules.paradiseFloor;
    const riskOf = (): ParadiseRisk => {
        if (amount <= rules.gain) {
            return ParadiseRisk.HIGH;
        }
        return amount <= rules.loneRedLoss ? ParadiseRisk.LONE_RED : ParadiseRisk.NONE;
    };
    return { amount, part: Math.min(1, amount / full), risk: riskOf() };
}
