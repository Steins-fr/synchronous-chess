import { Component, computed, input, output, Signal } from '@angular/core';
import { TrunkComponent } from '@app/modules/game-table/components/trunk/trunk.component';
import { TranslocoDirective } from '@jsverse/transloco';
import { TrunkView } from '../../helpers/turn-view';

/**
 * A trunk of the defender in its vault: the trunk drawn, what it holds as far as the local player knows it, and for the
 * attacker a button opening or closing it, the whole trunk answering to the pointer
 */
@Component({
    selector: 'app-vault-trunk',
    templateUrl: './vault-trunk.component.html',
    styleUrl: './vault-trunk.component.scss',
    imports: [TrunkComponent, TranslocoDirective],
    host: {
        class: 'relative flex min-w-0 flex-col items-center gap-1',
        '[attr.data-place]': 'view().trunk',
        '[attr.data-open]': 'view().open',
        '[class.forced]': 'view().forced',
    },
})
export class VaultTrunkComponent {
    public readonly view = input.required<Readonly<TrunkView>>();
    /** The money of a bundle, in millions */
    public readonly bundle = input<number>(10);
    /** The local player attacks: the button keeps its place while it may not act */
    public readonly attacking = input<boolean>(false);
    public readonly canAct = input<boolean>(false);
    /** The attacker turns its lock: it opens it, or closes it */
    public readonly turned = output<void>();

    /** The money it shows: a trunk shut shows none */
    protected readonly shown: Signal<number> = computed((): number => this.view().open ? this.view().amount ?? 0 : 0);

    protected turn(): void {
        if (this.canAct()) {
            this.turned.emit();
        }
    }
}
