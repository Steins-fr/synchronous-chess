import { Component, input } from '@angular/core';
import { SignedAmount } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { TranslocoDirective } from '@jsverse/transloco';
import { Apple } from '../../classes/rules/eden-rules';
import { EdenAppleComponent } from '../eden-apple/eden-apple.component';

/** An apple fallen in its basket, by the index of its player */
export interface FallenApple {
    readonly player: number;
    readonly name: string;
    /** The only one of its kind, winning or losing the most */
    readonly lone: boolean;
}

/**
 * A basket of the garden: the apples of a color, their players named, and what each one won or lost, once counted. As high
 * as every apple of the table in one basket: it never grows
 */
@Component({
    selector: 'app-eden-basket',
    templateUrl: './eden-basket.component.html',
    styleUrl: './eden-basket.component.scss',
    imports: [EdenAppleComponent, TranslocoDirective],
    host: {
        'class': 'flex min-w-0 flex-col rounded-t-lg rounded-b-2xl bg-app-card-face text-app-card-ink shadow-md transition-opacity duration-(--app-motion-medium)',
        '[id]': '"basket-" + apple()',
        '[class.opacity-85]': 'past()',
    },
})
export class EdenBasketComponent {
    public readonly apple = input.required<Apple>();
    public readonly fallen = input<ReadonlyArray<Readonly<FallenApple>>>([]);
    /** What each of its apples won or lost, null until they are counted */
    public readonly gain = input<Readonly<SignedAmount> | null>(null);
    /** The players of the game: its height holds the apple of each one */
    public readonly players = input.required<number>();
    /** Its apples are the ones of the round before */
    public readonly past = input<boolean>(false);
}
