import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';

/** Who is in the check room, for the local player */
export enum CheckRoomState {
    FREE = 'free',
    /** Another player is in */
    HELD = 'held',
    /** The local player is in, its page waiting for the answers of the other ones */
    READING = 'reading',
    /** The local player is in, its device read */
    READ = 'read',
}

/**
 * The check room: a single place, where a player reads its own device once in a match. Its text and its button keep their
 * place as the players come and go
 */
@Component({
    selector: 'app-infection-check-room',
    templateUrl: './infection-check-room.component.html',
    imports: [MatButtonModule, MatIcon, TranslocoDirective],
    host: {
        id: 'check-room',
        class: 'flex min-h-20 items-center gap-3 rounded-2xl bg-app-felt-inset px-3 py-2',
    },
})
export class InfectionCheckRoomComponent {
    public readonly state = input.required<CheckRoomState>();
    /** The player in the room */
    public readonly name = input<string>('');
    /** The seconds left to the player in the room */
    public readonly left = input<number>(0);
    /** The part of its time left, from 1 to 0 */
    public readonly timeLeft = input<number>(1);
    /** The local player plays the match: a spectator has no button */
    public readonly playing = input<boolean>(false);
    /** The local player used its check */
    public readonly used = input<boolean>(false);
    public readonly canEnter = input<boolean>(false);
    public readonly canLeave = input<boolean>(false);
    public readonly enter = output<void>();
    public readonly leave = output<void>();

    protected readonly states = CheckRoomState;
}
