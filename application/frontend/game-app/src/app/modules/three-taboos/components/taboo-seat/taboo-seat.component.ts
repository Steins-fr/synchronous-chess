import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TableSeat } from '@app/helpers/seat-pair.helper';
import { BanknotesComponent } from '@app/modules/game-table/components/banknotes/banknotes.component';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';

/** The part of a player in an attack */
export enum TabooRole {
    ATTACKER = 'attacker',
    DEFENDER = 'defender',
}

/** The outs a seat counts: the second one ends the match */
const OUTS: ReadonlyArray<number> = [1, 2];

/**
 * A seat of the duel, red or blue as told by its color and its shape: its player, its part in the attack, its money, its
 * outs, what an out gave it or took from it, and what its player wrote last, in a bubble
 */
@Component({
    selector: 'app-taboo-seat',
    templateUrl: './taboo-seat.component.html',
    styleUrl: './taboo-seat.component.scss',
    imports: [BanknotesComponent, MatButtonModule, TranslocoDirective, TranslocoPipe],
    host: {
        class: 'table-seat border-l-6',
        '[class.border-l-app-side-red]': 'side() === seats.ONE',
        '[class.border-l-app-side-blue]': 'side() === seats.TWO',
        '[class.outline-2]': 'awaited()',
        '[class.outline-app-accent-text]': 'awaited()',
        '[class.action-pulse]': 'awaited()',
    },
})
export class TabooSeatComponent {
    /** The place of the seat, which gives its color */
    public readonly side = input.required<TableSeat>();
    /** Its player, null for a free seat */
    public readonly name = input.required<string | null>();
    /** Its player is ready for the next match */
    public readonly ready = input<boolean>(false);
    /** The table waits for its player */
    public readonly awaited = input<boolean>(false);
    public readonly role = input<TabooRole | null>(null);
    /** In millions, null out of a match */
    public readonly money = input<number | null>(null);
    /** What an out just gave its player, or took from it below 0, in millions */
    public readonly gain = input<number | null>(null);
    public readonly outs = input<number>(0);
    /** What its player wrote last in the chat, null for nothing */
    public readonly said = input<string | null>(null);
    public readonly canTake = input<boolean>(false);
    public readonly canLeave = input<boolean>(false);
    public readonly canRelease = input<boolean>(false);
    public readonly take = output<void>();
    public readonly leave = output<void>();
    public readonly release = output<void>();

    protected readonly seats = TableSeat;
    protected readonly outPips: ReadonlyArray<number> = OUTS;
}
