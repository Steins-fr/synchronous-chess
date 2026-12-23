import { Component, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';

/** The envelope of a player: its bid on the lot, or its discards */
export enum EnvelopeState {
    /** Not sealed yet, or never */
    MISSING = 'missing',
    SEALED = 'sealed',
    /** Opened on no bid */
    NONE = 'none',
    /** Opened on a bid */
    BID = 'bid',
    /** Sealed, its value never revealed or against the rules: it counts as none */
    VOID = 'void',
}

/** The envelope of a player on the cloth, its name under it: sealed, then opened on its bid, the one of the winner ringed */
@Component({
    selector: 'app-bid-envelope',
    templateUrl: './bid-envelope.component.html',
    styleUrl: './bid-envelope.component.scss',
    imports: [TranslocoDirective],
    host: { class: 'flex w-16 flex-col items-center' },
})
export class BidEnvelopeComponent {
    public readonly name = input.required<string>();
    public readonly state = input.required<EnvelopeState>();
    /** The bid of an envelope opened on one */
    public readonly amount = input<number>(0);
    /** The envelope of the highest bid */
    public readonly winning = input<boolean>(false);

    protected readonly states = EnvelopeState;
}
