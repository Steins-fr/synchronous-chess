import { Component, computed, input, Signal } from '@angular/core';
import { EdenAppleComponent } from '../eden-apple/eden-apple.component';

/** The place of an apple in the tree, in em */
interface Branch {
    readonly left: number;
    readonly top: number;
}

/** The places of the apples of a full table, 8 players: the first ones spread over the tree */
const BRANCHES: ReadonlyArray<Readonly<Branch>> = [
    { left: 5.6, top: 2.6 }, { left: 2.3, top: 3 }, { left: 8.9, top: 3.1 }, { left: 4, top: 0.9 },
    { left: 7.4, top: 0.8 }, { left: 3.9, top: 4.5 }, { left: 7.3, top: 4.6 }, { left: 0.7, top: 4.3 },
];

/**
 * The tree of the garden: an apple grows on it for each one sealed, the same for every color, telling nothing of it. Ripe,
 * it shivers, and its apples leave it. Sized by its text. Decorative: the page writes the count of the apples
 */
@Component({
    selector: 'app-eden-tree',
    templateUrl: './eden-tree.component.html',
    styleUrl: './eden-tree.component.scss',
    imports: [EdenAppleComponent],
    host: {
        'class': 'relative block h-[9em] w-[12em]',
        'aria-hidden': 'true',
        '[class.ripe]': 'ripe()',
    },
})
export class EdenTreeComponent {
    /** The apples it bears */
    public readonly apples = input<number>(0);
    /** Its apples are about to fall */
    public readonly ripe = input<boolean>(false);

    protected readonly branches: Signal<ReadonlyArray<Readonly<Branch>>> = computed((): ReadonlyArray<Readonly<Branch>> => BRANCHES.slice(0, this.apples()));
}
