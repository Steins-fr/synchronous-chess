import { Component, computed, input, output, Signal, signal, WritableSignal } from '@angular/core';
import { heldFor } from '@app/helpers/signal.helper';
import { TranslocoDirective } from '@jsverse/transloco';

/** The time before the end of the attack may be confirmed, in milliseconds */
const CONFIRM_DELAY: number = 500;

/** The attacker ends its attack: it confirms it, a click by mistake may cost it 100 million */
@Component({
    selector: 'app-finish-button',
    templateUrl: './finish-button.component.html',
    imports: [TranslocoDirective],
    host: { class: 'flex min-h-10 items-center justify-center gap-2' },
})
export class FinishButtonComponent {
    public readonly canAct = input<boolean>(false);
    public readonly finish = output<void>();

    /** The end of the attack waits for its confirmation, an act on its way meanwhile */
    protected readonly confirming: WritableSignal<boolean> = signal<boolean>(false);
    /** A click right after the first one, a double one, confirms nothing */
    private readonly confirmable: Signal<boolean> = heldFor(this.confirming, CONFIRM_DELAY);
    protected readonly canPress: Signal<boolean> = computed((): boolean => this.canAct() && (!this.confirming() || this.confirmable()));

    protected press(): void {
        if (!this.canPress()) {
            return;
        }
        if (this.confirming()) {
            this.finish.emit();
        }
        this.confirming.update((confirming: boolean) => !confirming);
    }
}
