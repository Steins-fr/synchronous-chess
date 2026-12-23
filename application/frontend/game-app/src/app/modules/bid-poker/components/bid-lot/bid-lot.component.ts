import { Component, input } from '@angular/core';
import { CardTilesComponent, TileCard } from '@app/modules/playing-cards/components/card-tiles/card-tiles.component';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoPipe } from '@jsverse/transloco';
import { CoinStackComponent } from '../coin-stack/coin-stack.component';

/** Who bought a lot, and for how much */
export interface LotSale {
    readonly buyer: string;
    readonly price: number;
}

/** A lot of the catalogue: its cards, who sells it, and what became of it */
@Component({
    selector: 'app-bid-lot',
    templateUrl: './bid-lot.component.html',
    imports: [CardTilesComponent, CoinStackComponent, TranslocoPipe],
    host: {
        'class': 'flex min-w-0 flex-col gap-1 px-1.5 py-2 rounded-xl border border-app-border bg-app-surface-raised',
        '[class.outline-2]': 'current()',
        '[class.outline-app-accent-text]': 'current()',
    },
})
export class BidLotComponent {
    public readonly name = input.required<TranslatableText>();
    public readonly cards = input.required<ReadonlyArray<Readonly<TileCard>>>();
    /** The bank, or the player who discarded it */
    public readonly seller = input.required<TranslatableText>();
    /** What became of it, once auctioned */
    public readonly outcome = input<TranslatableText | null>(null);
    /** Its sale, once sold */
    public readonly sale = input<Readonly<LotSale> | null>(null);
    /** The lot auctioned */
    public readonly current = input<boolean>(false);
}
