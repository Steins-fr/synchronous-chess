import { Component, computed, input, output, Signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { clockText } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';

/** An isolated room, for the local player */
export interface IsolatedRoomView {
    /** The players in it */
    readonly names: ReadonlyArray<string>;
    readonly closed: boolean;
    /** The seconds left before it opens again, once closed, then the part of its time left, from 1 to 0 */
    readonly left: number;
    readonly timeLeft: number;
    /** The local player is in it */
    readonly mine: boolean;
    readonly canEnter: boolean;
    readonly canClose: boolean;
    readonly canLeave: boolean;
}

/**
 * An isolated room: its players and its door. Entered while it is open, it is closed by one of its players: they meet and
 * talk alone then, until one of them leaves. Its texts and its buttons keep their place as the players come and go
 */
@Component({
    selector: 'app-infection-room',
    templateUrl: './infection-room.component.html',
    imports: [MatButtonModule, MatIcon, TranslocoDirective, TranslocoPipe],
    host: {
        '[id]': '"isolated-room-" + room()',
        class: 'flex flex-col gap-2 rounded-2xl bg-app-felt-inset px-3 py-2',
    },
})
export class InfectionRoomComponent {
    /** Its rank among the rooms of the match, from 0 */
    public readonly room = input.required<number>();
    public readonly view = input.required<Readonly<IsolatedRoomView>>();
    /** The players it holds */
    public readonly places = input.required<number>();
    /** The local player plays the match: a spectator has no button */
    public readonly playing = input<boolean>(false);
    public readonly enter = output<void>();
    public readonly closeDoor = output<void>();
    public readonly leave = output<void>();
    /** Shows the private conversation of the room */
    public readonly talk = output<void>();

    protected readonly names: Signal<string> = computed((): string => this.view().names.join(', '));
    protected readonly clock: Signal<TranslatableText> = computed((): TranslatableText => clockText(this.view().left));
}
