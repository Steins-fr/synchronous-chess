import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';

/** What the local player may do with the player of a seat */
export enum ContactSlot {
    /** Nothing: its own seat, a spectator, or no match */
    NONE = 'none',
    /** Ask it for a contact */
    FREE = 'free',
    /** The local player asked it: it may withdraw */
    ASKED = 'asked',
    /** It asks the local player: accept or refuse */
    ASKING = 'asking',
    /** The pages make the contact of the two players */
    MAKING = 'making',
    /** It refused a moment ago */
    REFUSED = 'refused',
    /** No contact with it for now */
    CLOSED = 'closed',
}

/**
 * A seat of the table, a row: its player, what the hall knows of it, and the contact between it and the local player. The
 * place of its buttons is kept, whatever they are: a request coming moves nothing. Once the match is over, it tells the
 * state of the device
 */
@Component({
    selector: 'app-infection-seat',
    templateUrl: './infection-seat.component.html',
    imports: [MatButtonModule, MatIcon, TranslocoDirective, TranslocoPipe],
    host: {
        class: 'hall-seat',
        '[id]': '"seat-" + seat()',
        '[class.outline-2]': 'contact() === slots.ASKING',
        '[class.outline-app-accent-text]': 'contact() === slots.ASKING',
    },
})
export class InfectionSeatComponent {
    public readonly seat = input.required<number>();
    /** Its player, null for a free seat */
    public readonly name = input.required<string | null>();
    /** Its player is ready for the next match */
    public readonly ready = input<boolean>(false);
    /** Its player is not connected */
    public readonly away = input<boolean>(false);
    /** Its player is in the check room */
    public readonly checking = input<boolean>(false);
    /** The isolated room its player is in, from 0, null out of them */
    public readonly isolated = input<number | null>(null);
    public readonly contact = input<ContactSlot>(ContactSlot.NONE);
    /** The local player may act now: the buttons of the contact wait for it */
    public readonly canMove = input<boolean>(false);
    /** The contacts its player made, null out of a match */
    public readonly contacts = input<number | null>(null);
    /** The ones it made with the local player, null for its own seat or a spectator */
    public readonly withMe = input<number | null>(null);
    /** What became of its device, told at the end of the match */
    public readonly state = input<TranslatableText | null>(null);
    public readonly infected = input<boolean>(false);
    /** It was infected first, told at the end */
    public readonly first = input<boolean>(false);
    public readonly winning = input<boolean>(false);
    public readonly canTake = input<boolean>(false);
    public readonly canLeave = input<boolean>(false);
    public readonly canRelease = input<boolean>(false);
    public readonly ask = output<void>();
    public readonly withdraw = output<void>();
    public readonly accept = output<void>();
    public readonly refuse = output<void>();
    public readonly take = output<void>();
    public readonly leave = output<void>();
    public readonly release = output<void>();

    protected readonly slots = ContactSlot;
}
