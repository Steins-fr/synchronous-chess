import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { CardTilesComponent, TileCard } from '@app/modules/playing-cards/components/card-tiles/card-tiles.component';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { CoinStackComponent } from '../coin-stack/coin-stack.component';

/** How the game ended for a player: a prize won, a pig, neither */
export type EndTone = 'win' | 'loss' | 'draw';

/**
 * A seat of the table: its player, its coins, its cards and the best hand they make, every player seeing the cards of the
 * others; the local player reads its own on the cloth. The seat the game waits for is outlined; a sealed value of its
 * player is told, never its amount
 */
@Component({
    selector: 'app-bid-seat',
    templateUrl: './bid-seat.component.html',
    imports: [CardTilesComponent, CoinStackComponent, MatButtonModule, TranslocoDirective, TranslocoPipe],
    host: {
        'class': 'table-seat min-w-0 content-start',
        '[id]': '"seat-" + seat()',
        '[class.outline-2]': 'awaited()',
        '[class.outline-app-accent-text]': 'awaited()',
    },
})
export class BidSeatComponent {
    public readonly seat = input.required<number>();
    /** Its player, null for a free seat */
    public readonly name = input.required<string | null>();
    /** Its player is ready for the next game */
    public readonly ready = input<boolean>(false);
    /** The coins of its player, none before the game */
    public readonly coins = input<number | null>(null);
    public readonly cards = input<ReadonlyArray<Readonly<TileCard>>>([]);
    /** The best hand of the cards, or how many they lack */
    public readonly hand = input<TranslatableText | null>(null);
    /** The ids of the cards of the best hand, out of more */
    public readonly highlighted = input<ReadonlyArray<string>>([]);
    /** Its player holds no card once the dealing session is over: it may still buy the discards of the others */
    public readonly noCard = input<boolean>(false);
    /** The game waits for its player */
    public readonly awaited = input<boolean>(false);
    /** Its player sealed its value of the phase */
    public readonly sealed = input<boolean>(false);
    /** Its player let a phase close without acting: the game goes on without waiting for it */
    public readonly absent = input<boolean>(false);
    /** The end of the game for its player */
    public readonly standing = input<TranslatableText | null>(null);
    public readonly tone = input<EndTone>('draw');
    public readonly canTake = input<boolean>(false);
    public readonly canLeave = input<boolean>(false);
    public readonly canRelease = input<boolean>(false);
    public readonly take = output<void>();
    public readonly leave = output<void>();
    public readonly release = output<void>();
}
