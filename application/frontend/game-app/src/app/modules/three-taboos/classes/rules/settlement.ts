import { otherSeat, SeatPair, withSeat } from '@app/helpers/seat-pair.helper';
import { Act, progressOf, totalTaken } from './attack';
import { ThreeTaboosRules } from './three-taboos-rules';

/** Why a player is out */
export enum OutCause {
    /** It broke the true taboo */
    BROKE = 'broke',
    /** The defender composed no card in its time */
    MISSED = 'missed',
    /** The defender did not reveal the split of its money */
    SPLIT = 'split',
    /** The defender did not reveal its true taboo, once the attack was over */
    WITHHELD = 'withheld',
    /** The defender revealed what it had not committed to, against the rules, or during an attack breaking nothing */
    CHEATED = 'cheated',
}

/** An out to settle */
export interface Fault {
    readonly player: number;
    readonly cause: OutCause;
    /** The index of the act breaking the true taboo, null for another cause */
    readonly act: number | null;
}

export interface Out extends Fault {
    /** In millions */
    readonly paid: number;
}

/** What an attack leaves once it is over */
export interface Settlement {
    readonly out: Out | null;
    /** The acts which count, the one breaking the true taboo the last */
    readonly acts: ReadonlyArray<Act>;
    /** Everything done, the acts after it included: what the pages showed until it was revealed */
    readonly done: ReadonlyArray<Act>;
    /** The money given back to the defender, in millions: the take breaking the true taboo, and the ones after it */
    readonly returned: number;
    /** The money of each player before the attack, then once it is settled */
    readonly before: SeatPair<number>;
    readonly after: SeatPair<number>;
}

/** A turn to settle */
export interface PlayedTurn {
    readonly attacker: number;
    readonly acts: ReadonlyArray<Act>;
    /** The money of each player before the attack */
    readonly money: SeatPair<number>;
    /** The outs of each player before this one */
    readonly outs: SeatPair<number>;
}

/** The money of the players once a loot changed hands */
export function lootedMoney(money: SeatPair<number>, attacker: number, loot: number): SeatPair<number> {
    const defender: number = otherSeat(attacker);
    return withSeat(withSeat(money, attacker, money[attacker] + loot), defender, money[defender] - loot);
}

/**
 * What an out costs: the fine, or all the player has. The last out of the match costs all of it, as a split hidden and a
 * secret forged: no rule of the game lets a player do either, a rich one would buy the end of an attack with it
 */
function priceOf(rules: ThreeTaboosRules, { player, cause }: Fault, money: number, outs: SeatPair<number>): number {
    const isLast: boolean = outs[player] + 1 >= rules.maxOuts;
    return isLast || cause === OutCause.SPLIT || cause === OutCause.CHEATED ? money : Math.min(rules.fine, money);
}

/**
 * Settles a turn: the money taken before the act breaking the true taboo stays taken, this act and the ones after it are
 * void, then the player out pays the other one
 */
export function settle(rules: ThreeTaboosRules, { attacker, acts, money, outs }: PlayedTurn, fault: Fault | null): Settlement {
    const broken: number | null = fault?.act ?? null;
    const loot: number = totalTaken(progressOf(broken === null ? acts : acts.slice(0, broken)));
    const looted: SeatPair<number> = lootedMoney(money, attacker, loot);
    const settlement: Settlement = {
        out: null,
        acts: broken === null ? acts : acts.slice(0, broken + 1),
        done: acts,
        returned: totalTaken(progressOf(acts)) - loot,
        before: money,
        after: looted,
    };

    if (fault === null) {
        return settlement;
    }
    const paid: number = priceOf(rules, fault, looted[fault.player], outs);
    return { ...settlement, out: { ...fault, paid }, after: lootedMoney(looted, otherSeat(fault.player), paid) };
}
