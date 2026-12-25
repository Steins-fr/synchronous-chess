import { Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * The beacons of the vault, beside its name: they doubt for a second each time a taboo is broken, the same whichever it is,
 * and hold their breath while the envelope opens. The true one broken, they turn, a single flash lights the vault and its
 * player is stamped out. Decorative, over the vault: the page writes all it tells
 */
@Component({
    selector: 'app-vault-alarm',
    templateUrl: './vault-alarm.component.html',
    styleUrl: './vault-alarm.component.scss',
    imports: [TranslocoPipe],
    host: {
        'class': 'pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-3xl',
        'aria-hidden': 'true',
        '[class.tense]': 'tense()',
        '[class.alarm]': 'out() !== null',
    },
})
export class VaultAlarmComponent {
    /** The taboos broken without alarm so far: each one makes the beacons doubt */
    public readonly doubts = input<number>(0);
    /** The envelope is about to open */
    public readonly tense = input<boolean>(false);
    /** The player out, null without any */
    public readonly out = input<string | null>(null);
}
