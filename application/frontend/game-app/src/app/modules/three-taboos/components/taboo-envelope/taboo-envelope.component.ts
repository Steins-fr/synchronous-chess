import { Component, input } from '@angular/core';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { SlipView } from '../../helpers/turn-view';

/**
 * The envelope of the defender: the commitment to its true taboo, sealed with wax beside its cards. Once revealed, the wax is
 * broken and a slip comes out of it, the number of the true taboo on it
 */
@Component({
    selector: 'app-taboo-envelope',
    templateUrl: './taboo-envelope.component.html',
    styleUrl: './taboo-envelope.component.scss',
    imports: [TranslocoDirective, TranslocoPipe],
    host: {
        class: 'relative isolate block h-20 w-30 shrink-0',
        '[class.sealed]': 'sealed()',
        '[class.open]': 'slip() !== null',
    },
})
export class TabooEnvelopeComponent {
    /** The card is given: its wax is pressed */
    public readonly sealed = input<boolean>(false);
    /** What it tells once open, null while it is sealed */
    public readonly slip = input<Readonly<SlipView> | null>(null);
}
