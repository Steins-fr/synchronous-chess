import { Component, computed, input, Signal } from '@angular/core';

/** The coins of a pile, at most, and the piles of a stack */
const PILE: number = 5;
const PILES: number = 3;
/** The amount each coin past the first pile stands for: the 300 coins of a player at the start fill the stack */
const COIN_WORTH: number = 30;

/** The coins drawn for an amount: one each for the first ones, then fewer and fewer, a stack never higher than its piles */
function coinsOf(amount: number): number {
    return amount <= PILE ? amount : Math.min(PILE * PILES, PILE + Math.ceil((amount - PILE) / COIN_WORTH));
}

/** An amount as piles of gold coins, as high whatever the amount. Decorative: the page writes the amount beside it */
@Component({
    selector: 'app-coin-stack',
    templateUrl: './coin-stack.component.html',
    styleUrl: './coin-stack.component.scss',
    host: { 'class': 'inline-flex h-6 items-end gap-0.5', 'aria-hidden': 'true' },
})
export class CoinStackComponent {
    public readonly amount = input.required<number>();

    /** The levels of the coins of each pile, from the bottom */
    protected readonly piles: Signal<ReadonlyArray<ReadonlyArray<number>>> = computed((): ReadonlyArray<ReadonlyArray<number>> => {
        const coins: number = coinsOf(this.amount());
        return Array.from({ length: Math.ceil(coins / PILE) }, (_, pile: number) =>
            Array.from({ length: Math.min(PILE, coins - pile * PILE) }, (__, level: number) => level));
    });
}
