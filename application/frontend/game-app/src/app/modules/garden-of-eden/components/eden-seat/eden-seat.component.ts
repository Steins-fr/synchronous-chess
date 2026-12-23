import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { SignedAmount } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { ParadiseMargin } from '../../helpers/paradise-margin';

/**
 * A seat of the table: its player, what became of it, its balance, what the last round gave it or took from it, and what
 * parts it from the loss of paradise. The seat the game waits for is outlined; an apple sealed is told, never its color.
 * A player out of paradise shows faded
 */
@Component({
    selector: 'app-eden-seat',
    templateUrl: './eden-seat.component.html',
    styleUrl: './eden-seat.component.scss',
    imports: [MatButtonModule, TranslocoDirective, TranslocoPipe],
    host: {
        class: 'table-seat',
        '[id]': '"seat-" + seat()',
        '[class.outline-2]': 'awaited()',
        '[class.outline-app-accent-text]': 'awaited()',
    },
})
export class EdenSeatComponent {
    public readonly seat = input.required<number>();
    /** Its player, null for a free seat */
    public readonly name = input.required<string | null>();
    /** Its player is ready for the next game */
    public readonly ready = input<boolean>(false);
    /** The game waits for its player */
    public readonly awaited = input<boolean>(false);
    /** Its player sealed its apple */
    public readonly sealed = input<boolean>(false);
    /** Its player let a phase close without acting */
    public readonly absent = input<boolean>(false);
    /** Its player lost paradise */
    public readonly out = input<boolean>(false);
    /** What its player won or lost on the round before */
    public readonly gain = input<Readonly<SignedAmount> | null>(null);
    /** The millions of its player, once the game started */
    public readonly balance = input<Readonly<SignedAmount> | null>(null);
    /** What parts its balance from the loss of paradise, none once out */
    public readonly margin = input<Readonly<ParadiseMargin> | null>(null);
    /** The end of the game for its player */
    public readonly standing = input<TranslatableText | null>(null);
    /** Its player won: the standing of the others shows in the neutral colors */
    public readonly winning = input<boolean>(false);
    public readonly canTake = input<boolean>(false);
    public readonly canLeave = input<boolean>(false);
    public readonly canRelease = input<boolean>(false);
    public readonly take = output<void>();
    public readonly leave = output<void>();
    public readonly release = output<void>();
}
