import { Component, computed, inject, input, Signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TABOO_REVEAL } from '../../helpers/turn-view';

/** The time the doors take to shut, at the end of a turn told, in milliseconds */
const SHUT_TIME: number = 300;

/** A bundle of the rain of the winner: its place, in percents of the vault, and when it falls, in milliseconds */
interface FallingBundle {
    readonly place: number;
    readonly delay: number;
}

const RAIN: ReadonlyArray<FallingBundle> = [
    { place: 48, delay: 0 }, { place: 14, delay: 90 }, { place: 78, delay: 170 }, { place: 32, delay: 260 }, { place: 90, delay: 330 },
    { place: 5, delay: 420 }, { place: 62, delay: 480 }, { place: 23, delay: 600 }, { place: 84, delay: 690 }, { place: 41, delay: 780 },
];

/**
 * The armored doors of the vault: they shut at the end of a turn told, the vault changing its owner behind them, then part on
 * the next one, later on a sudden death, which a band tells. They part on a golden light once the match is won, banknotes
 * falling. Decorative, over the vault, nothing under them stops answering: the page writes all they tell
 */
@Component({
    selector: 'app-vault-doors',
    templateUrl: './vault-doors.component.html',
    styleUrl: './vault-doors.component.scss',
    imports: [TranslocoPipe],
    host: {
        'class': 'pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-3xl',
        'aria-hidden': 'true',
        '[class.shutting]': 'shutting()',
        '[class.parting]': '!shutting()',
        '[class.sudden]': 'sudden()',
        '[style.--shut-delay.ms]': 'shutDelay()',
    },
})
export class VaultDoorsComponent {
    /** The turn told is over: they shut at its end */
    public readonly shutting = input<boolean>(false);
    /** The players tied: they part on the sudden death */
    public readonly sudden = input<boolean>(false);
    /** The match was just won, by the local player or before a spectator */
    public readonly won = input<boolean>(false);

    private readonly reveal = inject(TABOO_REVEAL);
    protected readonly shutDelay: Signal<number> = computed((): number => Math.max(0, this.reveal.settled - SHUT_TIME));
    protected readonly rain: ReadonlyArray<FallingBundle> = RAIN;
}
