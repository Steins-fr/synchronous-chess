import { Component, input, linkedSignal, output, Signal, WritableSignal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { heldFor } from '@app/helpers/signal.helper';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';

/** The time before a vaccine may be confirmed, in milliseconds */
const CONFIRM_DELAY: number = 500;

/** What the local player knows of its device */
export interface DeviceView {
    /** The state it read, null when it read none */
    readonly state: TranslatableText | null;
    readonly infected: boolean;
    /** When it was read and what happened since, or why it was not */
    readonly note: TranslatableText;
}

/**
 * The device of the local player: what it read in the check room, on its page only, a vaccine to use, and its agreement to
 * end the match. A vaccine may always be used: a button waiting for one would tell the state of the player to whoever
 * looks at its page. It is confirmed, a tap by mistake losing it
 */
@Component({
    selector: 'app-infection-device',
    templateUrl: './infection-device.component.html',
    imports: [MatButtonModule, TranslocoDirective, TranslocoPipe],
    host: {
        id: 'device',
        class: 'flex flex-col gap-2 rounded-2xl bg-app-felt-inset px-3 py-2',
    },
})
export class InfectionDeviceComponent {
    public readonly device = input.required<Readonly<DeviceView>>();
    public readonly canMove = input<boolean>(false);
    /** A vaccine may be used now: not while a contact is made, nor before the device is read in the check room */
    public readonly canHeal = input<boolean>(false);
    /** The local player agrees to end the match */
    public readonly agreeing = input<boolean>(false);
    /** The players who agree, and all of them */
    public readonly agreements = input<number>(0);
    public readonly players = input<number>(0);
    public readonly heal = output<void>();
    public readonly agree = output<boolean>();

    /** The use of a vaccine waits for its confirmation */
    protected readonly confirming: WritableSignal<boolean> = linkedSignal({ source: this.canHeal, computation: () => false });

    /** A click right after the first one, a double one, confirms nothing: it would lose the vaccine by mistake */
    protected readonly canConfirm: Signal<boolean> = heldFor(this.confirming, CONFIRM_DELAY);

    protected confirm(): void {
        this.confirming.set(false);
        this.heal.emit();
    }
}
