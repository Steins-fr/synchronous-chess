import { Component, computed, input, Signal } from '@angular/core';
import { Money, moneyOf } from '../../helpers/money.helper';

/** The bundles of a pile, 50 million: higher, it would run over the line of a seat */
const PILE: number = 5;

/**
 * Some money of the table out of the trunk, in the ATM of a player or flying over the cloth: piles of banknotes, of 50
 * million at most, overlapping, or a gold bar. Decorative: the page writes the amount
 */
@Component({
    selector: 'app-contraband-money',
    templateUrl: './contraband-money.component.html',
    host: { 'class': 'inline-flex items-end -space-x-1.5 text-[0.5rem]', 'aria-hidden': 'true' },
})
export class ContrabandMoneyComponent {
    /** In millions */
    public readonly amount = input.required<number>();
    /** A gold bar rather than banknotes */
    public readonly gold = input<boolean>(false);

    protected readonly money: Signal<Readonly<Money>> = computed((): Readonly<Money> => moneyOf(this.amount()));
    /** The bundles of each pile, the full ones first */
    protected readonly piles: Signal<ReadonlyArray<number>> = computed((): ReadonlyArray<number> => {
        const { bundles } = this.money();
        return Array.from({ length: Math.ceil(bundles / PILE) }, (_: unknown, pile: number) => Math.min(PILE, bundles - pile * PILE));
    });
}
