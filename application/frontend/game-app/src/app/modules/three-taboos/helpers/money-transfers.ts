import { Trunk } from '../classes/rules/attack';
import { TrunkView, TurnView } from './turn-view';

/** Where money lies on the table: a trunk, or the player of the match holding it */
export type MoneyPlace = Trunk | number;

/** The money a flight over the table holds at most, in millions */
const FLIGHT: number = 20;

/** Some money moved from a place of the table to another one, in millions */
export interface MoneyTransfer {
    readonly amount: number;
    readonly from: MoneyPlace;
    readonly to: MoneyPlace;
}

/**
 * The money moved between two views of the table: taken from a trunk by the attacker, given back to it by the acts void once
 * the envelope opened, then paid from a player to the other one by an out. None from a turn to another one, nor out of a
 * trunk whose money was not known
 */
export function moneyTransfers(before: Readonly<TurnView>, after: Readonly<TurnView>): ReadonlyArray<MoneyTransfer> {
    if (before.turn !== after.turn) {
        return [];
    }

    const { attacker, gains }: TurnView = after;
    const trunks: ReadonlyArray<MoneyTransfer> = after.trunks.map(({ trunk, amount }: TrunkView, index: number): MoneyTransfer => {
        const former: number | null = before.trunks[index].amount;
        const taken: number = former === null || amount === null ? 0 : former - amount;
        return taken < 0 ? { amount: -taken, from: attacker, to: trunk } : { amount: taken, from: trunk, to: attacker };
    });
    const paid: ReadonlyArray<MoneyTransfer> = gains === null || before.gains !== null
        ? []
        : [{ amount: Math.abs(gains[0]), from: gains[0] < 0 ? 0 : 1, to: gains[0] < 0 ? 1 : 0 }];
    return [...trunks, ...paid].filter(({ amount }: MoneyTransfer) => amount > 0);
}

/** The piles some money flies in, one after the other: 25 million as 20 then 5 */
export function pilesOf(amount: number): ReadonlyArray<number> {
    return Array.from({ length: Math.ceil(amount / FLIGHT) }, (_: unknown, index: number) => Math.min(FLIGHT, amount - index * FLIGHT));
}
