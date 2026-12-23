import { Component, computed, input, Signal } from '@angular/core';

/** A folded ballot lying in the urn: its place, in em, and its turn, in degrees */
interface Slip {
    readonly left: number;
    readonly bottom: number;
    readonly turn: number;
}

/** The places of the ballots of a full table, 8 players, from the bottom of the urn */
const SLIPS: ReadonlyArray<Readonly<Slip>> = [
    { left: 0.7, bottom: 0.3, turn: -6 }, { left: 4.6, bottom: 0.35, turn: 8 }, { left: 2.6, bottom: 0.3, turn: 3 }, { left: 1.5, bottom: 1.15, turn: 12 },
    { left: 4, bottom: 1.2, turn: -10 }, { left: 0.6, bottom: 2, turn: -14 }, { left: 2.8, bottom: 2.05, turn: 5 }, { left: 4.7, bottom: 2.1, turn: 15 },
];

/**
 * The urn of a vote, on the cloth: a glass box, a folded ballot dropping in it for each vote sealed, telling nothing of it,
 * its lid lifted while the votes are revealed. Sized by its text. Decorative: the page writes the count of the votes
 */
@Component({
    selector: 'app-minority-urn',
    templateUrl: './minority-urn.component.html',
    styleUrl: './minority-urn.component.scss',
    host: {
        'class': 'relative block h-[7em] w-[8em]',
        'aria-hidden': 'true',
        '[class.open]': 'open()',
    },
})
export class MinorityUrnComponent {
    /** The ballots it holds */
    public readonly ballots = input<number>(0);
    /** Its lid is lifted: the votes are revealed */
    public readonly open = input<boolean>(false);

    protected readonly slips: Signal<ReadonlyArray<Readonly<Slip>>> = computed((): ReadonlyArray<Readonly<Slip>> => SLIPS.slice(0, this.ballots()));
}
