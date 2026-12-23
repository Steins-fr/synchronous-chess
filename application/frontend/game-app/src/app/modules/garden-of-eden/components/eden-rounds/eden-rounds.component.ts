import { Component, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { Apple } from '../../classes/rules/eden-rules';
import { EdenAppleComponent } from '../eden-apple/eden-apple.component';

/** The apples of a round counted, by color */
export type RoundApples = Readonly<Record<Apple, number>>;

/** The rounds of the game, a column each: how many gold, silver and red apples they counted, a row for each color */
@Component({
    selector: 'app-eden-rounds',
    templateUrl: './eden-rounds.component.html',
    imports: [EdenAppleComponent, TranslocoDirective],
    host: { class: 'block' },
})
export class EdenRoundsComponent {
    /** Every round of the game, null until it is counted */
    public readonly rounds = input.required<ReadonlyArray<RoundApples | null>>();
    /** The round played, null once the game is over */
    public readonly current = input<number | null>(null);

    protected readonly apples: ReadonlyArray<Apple> = [Apple.GOLD, Apple.SILVER, Apple.RED];
    protected readonly colors = Apple;
}
