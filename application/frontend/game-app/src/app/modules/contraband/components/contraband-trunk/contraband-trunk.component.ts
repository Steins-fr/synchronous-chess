import { Component, computed, inject, InjectionToken, input, Signal } from '@angular/core';
import { Money, moneyOf } from '../../helpers/money.helper';

/** How long a trunk revealed holds the table, in milliseconds */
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

/** The bundles its foam holds: a full trunk, 100 million */
const SLOTS: ReadonlyArray<number> = Array.from({ length: 10 }, (_: unknown, slot: number) => slot);

/**
 * The trunk of a game, on the cloth of the customs: a cash case of aluminium seen from above, open while it is packed, shut
 * once sealed, then open on its contents, banknotes or a bar. Opening, it rattles first, the same whatever it holds, a
 * trunk withheld rattling without opening. Decorative: the page writes what it holds. The call of the inspector, given as
 * its content, lies on its lid, then on its lining
 */
@Component({
    selector: 'app-contraband-trunk',
    templateUrl: './contraband-trunk.component.html',
    styleUrl: './contraband-trunk.component.scss',
    host: {
        'class': 'relative block h-38 w-52',
        '[class.open]': 'open()',
        '[class.opening]': 'opening()',
        '[style.--opening.ms]': 'reveal.opening',
    },
})
export class ContrabandTrunkComponent {
    /** Its lid is lifted, or lifts once it rattled while opening */
    public readonly open = input<boolean>(false);
    /** The trunk is being revealed: it rattles, its lid lifting late */
    public readonly opening = input<boolean>(false);
    /** The money it holds, in banknotes: a bundle for 10 million, dropping in it as the money is typed */
    public readonly amount = input<number>(0);
    /** The bar it holds instead, in the Gold Rush */
    public readonly bar = input<Bar | null>(null);

    protected readonly bars = Bar;
    protected readonly slots: ReadonlyArray<number> = SLOTS;
    protected readonly money: Signal<Readonly<Money>> = computed((): Readonly<Money> => moneyOf(this.amount()));
    protected readonly reveal: Readonly<TrunkReveal> = inject(TRUNK_REVEAL);
}
