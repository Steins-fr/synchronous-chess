import { Component, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { AppleOutcome } from '../../classes/rules/apple-count';

/** The table of gains: what each apple wins or loses, by the apples of the round. The line a round fell on is marked */
@Component({
    selector: 'app-eden-gains',
    templateUrl: './eden-gains.component.html',
    imports: [TranslocoDirective],
    host: { class: 'block' },
})
export class EdenGainsComponent {
    /** The line of the last round: none in the rules, nor without any apple counted */
    public readonly outcome = input<AppleOutcome | null>(null);

    protected readonly outcomes = AppleOutcome;
}
