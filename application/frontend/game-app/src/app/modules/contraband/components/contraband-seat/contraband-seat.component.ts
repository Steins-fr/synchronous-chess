import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { signed } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { BanknotesComponent } from '@app/modules/game-table/components/banknotes/banknotes.component';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { Team } from '../../classes/rules/contraband-rules';

/** The part of a player in the game in progress */
export enum CustomsRole {
    SMUGGLER = 'smuggler',
    INSPECTOR = 'inspector',
}

/**
 * A seat of the table, in the color of its country: its player, its part in the game in progress on its border, the money
 * left in its ATM, in banknotes, and on its account of the third country. The seat the game waits for is outlined, a halo
 * beating around it; at the end, the balance of its player
 */
@Component({
    selector: 'app-contraband-seat',
    templateUrl: './contraband-seat.component.html',
    imports: [BanknotesComponent, MatButtonModule, TranslocoDirective, TranslocoPipe],
    host: {
        'class': 'table-seat border-l-4',
        '[id]': '"seat-" + seat()',
        '[class.outline-2]': 'awaited()',
        '[class.outline-app-accent-text]': 'awaited()',
        '[class.action-pulse]': 'awaited()',
        '[class.border-l-app-country-north]': 'team() === teams.NORTH',
        '[class.border-l-app-country-south]': 'team() === teams.SOUTH',
    },
})
export class ContrabandSeatComponent {
    public readonly seat = input.required<number>();
    /** Its country */
    public readonly team = input.required<Team>();
    /** Its player, null for a free seat */
    public readonly name = input.required<string | null>();
    /** Its player is ready for the next match */
    public readonly ready = input<boolean>(false);
    /** The game waits for its player */
    public readonly awaited = input<boolean>(false);
    /** Its player let a phase close without acting */
    public readonly absent = input<boolean>(false);
    /** The part of its player in the game in progress */
    public readonly role = input<CustomsRole | null>(null);
    /** The money left in the ATM of its player, in millions: none out of a match */
    public readonly atm = input<number | null>(null);
    /** The money on the account of its player in the third country */
    public readonly account = input<number | null>(null);
    /** What its player won, or lost below 0, once the match is over */
    public readonly balance = input<number | null>(null);
    public readonly canTake = input<boolean>(false);
    public readonly canLeave = input<boolean>(false);
    public readonly canRelease = input<boolean>(false);
    public readonly take = output<void>();
    public readonly leave = output<void>();
    public readonly release = output<void>();

    protected readonly teams = Team;
    protected readonly signed = signed;
}
