import { Component, inject, InjectionToken, input } from '@angular/core';
import { ChipStackComponent } from '@app/modules/playing-cards/components/chip-stack/chip-stack.component';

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

/**
 * The trunk of a game, on the cloth of the customs: open while it is packed, shut once sealed, then open on its contents,
 * chips or a bar. Opening, it rattles first, the same whatever it holds, a trunk withheld rattling without opening.
 * Decorative: the page writes what it holds
 */
@Component({
    selector: 'app-contraband-trunk',
    templateUrl: './contraband-trunk.component.html',
    styleUrl: './contraband-trunk.component.scss',
    imports: [ChipStackComponent],
    host: {
        'class': 'trunk relative block h-28 w-40',
        'aria-hidden': 'true',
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
    /** The money it holds, in chips */
    public readonly amount = input<number>(0);
    /** The bar it holds instead, in the Gold Rush */
    public readonly bar = input<Bar | null>(null);
    /** The local player fills it: the chips drop in it as they are typed */
    public readonly filling = input<boolean>(false);

    protected readonly bars = Bar;
    protected readonly reveal: Readonly<TrunkReveal> = inject(TRUNK_REVEAL);
}
