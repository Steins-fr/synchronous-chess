import { Component, computed, inject, InjectionToken, input, Signal } from '@angular/core';
import { BUNDLE, Money, moneyOf } from '../../helpers/money.helper';

/** How long a trunk revealed at the Contraband holds the table, in milliseconds */
export interface TrunkReveal {
    /** From the call to the lid open, its money showing: the trunk rattles, then its lid lifts */
    readonly opening: number;
    /** The time to read it, its money moving, before the next game */
    readonly stay: number;
}

export const TRUNK_REVEAL = new InjectionToken<Readonly<TrunkReveal>>('TRUNK_REVEAL', { factory: (): TrunkReveal => ({ opening: 1500, stay: 1500 }) });

/** The bar of a trunk of the Gold Rush */
export enum Bar {
    GOLD = 'gold',
    IRON = 'iron',
}

/** The bundles its foam holds: a full trunk, 100 million in bundles of 10 */
const SLOTS: ReadonlyArray<number> = Array.from({ length: 10 }, (_: unknown, slot: number) => slot);

/**
 * A trunk of a game played for money, the Contraband for one: a cash case of aluminium seen from above, shut, or open on its
 * contents, banknotes or a bar. Opening at a reveal, it rattles first, the same whatever it holds, a trunk withheld rattling
 * without opening. Decorative: the page writes what it holds. Its content, the call of the inspector at the Contraband, lies
 * on its lid, then on its lining
 */
@Component({
    selector: 'app-trunk',
    templateUrl: './trunk.component.html',
    styleUrl: './trunk.component.scss',
    host: {
        'class': 'relative block h-38 w-52',
        '[class.open]': 'open()',
        '[class.opening]': 'opening()',
        '[style.--opening.ms]': 'reveal.opening',
    },
})
export class TrunkComponent {
    /** Its lid is lifted, or lifts once it rattled while opening */
    public readonly open = input<boolean>(false);
    /** The trunk is being revealed: it rattles, its lid lifting late */
    public readonly opening = input<boolean>(false);
    /** The money it holds, in millions, in banknotes: its bundles drop in it as the money is typed */
    public readonly amount = input<number>(0);
    /** The money of a bundle, in millions: larger where a trunk may hold more than 100 million */
    public readonly bundle = input<number>(BUNDLE);
    /** The bar it holds instead, in the Gold Rush */
    public readonly bar = input<Bar | null>(null);

    protected readonly bars = Bar;
    protected readonly slots: ReadonlyArray<number> = SLOTS;
    protected readonly money: Signal<Readonly<Money>> = computed((): Readonly<Money> => moneyOf(this.amount(), this.bundle()));
    protected readonly reveal: Readonly<TrunkReveal> = inject(TRUNK_REVEAL);
}
