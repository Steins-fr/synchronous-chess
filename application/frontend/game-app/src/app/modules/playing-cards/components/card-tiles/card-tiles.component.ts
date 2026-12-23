import { Component, input } from '@angular/core';
import { RED_SUITS, SUIT_PATHS } from '@app/modules/playing-cards/helpers/suits.helper';
import { CardSuit, SuitedCard } from '@app/modules/playing-cards/types/playing-card';
import { TranslocoDirective } from '@jsverse/transloco';

/** A card shown face up, by its id: a card of a hand (`HandCard`) too */
export interface TileCard {
    readonly id: string;
    readonly card: Readonly<SuitedCard>;
}

/**
 * Cards known by everyone, each one a small tile of paper with its rank and its suit, on several rows when they do not
 * hold on one: more cards read at a glance than in fans. Each one is an image named by its card, as a playing card
 */
@Component({
    selector: 'app-card-tiles',
    templateUrl: './card-tiles.component.html',
    imports: [TranslocoDirective],
    host: { class: 'block' },
})
export class CardTilesComponent {
    public readonly cards = input.required<ReadonlyArray<Readonly<TileCard>>>();
    /** The ids of the cards ringed: the ones of the best hand */
    public readonly highlighted = input<ReadonlyArray<string>>([]);

    protected readonly suitPaths: Readonly<Record<CardSuit, string>> = SUIT_PATHS;
    protected readonly redSuits: ReadonlySet<CardSuit> = RED_SUITS;
}
