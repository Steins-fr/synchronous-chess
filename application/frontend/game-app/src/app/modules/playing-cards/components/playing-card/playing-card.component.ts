import { Component, computed, input, Signal } from '@angular/core';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { TranslatableText } from '@app/types/translatable-text.type';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { RED_SUITS, SUIT_PATHS } from '@app/modules/playing-cards/helpers/suits.helper';
import { CardRank, CardSuit, JOKER, PlayingCard, SuitedCard } from '@app/modules/playing-cards/types/playing-card';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';

/** The ranks drawn with their pips, the ace and the faces aside */
type NumberRank = Exclude<CardRank, CardRank.JACK | CardRank.QUEEN | CardRank.KING | CardRank.ACE>;

/** The middle of the card: the pips below it are drawn upside down */
const MIDDLE: number = 70;

/** A pip of 16 by 16 centered on a point of the card, upside down in the lower half */
function pip(x: number, y: number): string {
    const placed: string = `translate(${ x - 8 } ${ y - 8 }) scale(0.16)`;
    return y > MIDDLE ? `rotate(180 ${ x } ${ y }) ${ placed }` : placed;
}

/** The pips of the four corners, then the pips of the sides of the nine and the ten */
const CORNERS: ReadonlyArray<string> = [pip(32, 24), pip(68, 24), pip(32, 116), pip(68, 116)];
const SIDES: ReadonlyArray<string> = [...CORNERS, pip(32, 55), pip(68, 55), pip(32, 85), pip(68, 85)];
const SIX: ReadonlyArray<string> = [...CORNERS, pip(32, MIDDLE), pip(68, MIDDLE)];

/** The pips of each number card, the classic layouts in three columns */
const PIP_LAYOUTS: Readonly<Record<NumberRank, ReadonlyArray<string>>> = {
    [CardRank.TWO]: [pip(50, 24), pip(50, 116)],
    [CardRank.THREE]: [pip(50, 24), pip(50, MIDDLE), pip(50, 116)],
    [CardRank.FOUR]: CORNERS,
    [CardRank.FIVE]: [...CORNERS, pip(50, MIDDLE)],
    [CardRank.SIX]: SIX,
    [CardRank.SEVEN]: [...SIX, pip(50, 47)],
    [CardRank.EIGHT]: [...SIX, pip(50, 47), pip(50, 93)],
    [CardRank.NINE]: [...SIDES, pip(50, MIDDLE)],
    [CardRank.TEN]: [...SIDES, pip(50, 40), pip(50, 100)],
};

const isNumberRank = (rank: CardRank): rank is NumberRank => rank in PIP_LAYOUTS;

/** A star of 5 branches, the mark of the joker, in a box of 100 by 100 */
const JOKER_STAR: string = `M${ Array.from({ length: 10 }, (_: unknown, point: number): string => {
    const radius: number = point % 2 === 0 ? 50 : 21;
    const angle: number = Math.PI * (point / 5 - 0.5);
    return `${ (50 + radius * Math.cos(angle)).toFixed(1) } ${ (52 + radius * Math.sin(angle)).toFixed(1) }`;
}).join('L') }Z`;

/** The diamonds of the back, every other one of a grid inside its frame */
const BACK_PATTERN: string = Array.from({ length: 8 * 11 }, (_: unknown, cell: number): string => {
    const column: number = cell % 8;
    const row: number = Math.floor(cell / 8);
    return (column + row) % 2 === 0 ? `M${ 14 + 10 * column } ${ 9.5 + 11 * row }l4.5 5.5l-4.5 5.5l-4.5 -5.5Z` : '';
}).join('');

/**
 * A playing card, face down until its card is known: it then turns over to its face. Its name is the label of an image,
 * for the screen readers
 */
@Component({
    selector: 'app-playing-card',
    templateUrl: './playing-card.component.html',
    imports: [TranslocoDirective, TranslocoPipe],
    host: { class: 'block w-(--app-card-width) aspect-[5/7] perspective-[40rem]' },
})
export class PlayingCardComponent {
    /** The card, null while it is face down */
    public readonly card = input.required<PlayingCard | null>();
    /** A card of the hand winning the pot */
    public readonly highlighted = input<boolean>(false);

    protected readonly ace: CardRank = CardRank.ACE;
    /** Its index of two digits is narrowed to the corner */
    protected readonly ten: CardRank = CardRank.TEN;
    protected readonly suitPaths: Readonly<Record<CardSuit, string>> = SUIT_PATHS;
    protected readonly jokerStar: string = JOKER_STAR;
    protected readonly backPattern: string = BACK_PATTERN;

    protected readonly suited: Signal<SuitedCard | null> = computed((): SuitedCard | null => {
        const card: PlayingCard | null = this.card();
        return card === null || card === JOKER ? null : card;
    });

    /** The name of the card, for the screen readers */
    protected readonly label: Signal<TranslatableText> = computed((): TranslatableText => {
        const card: PlayingCard | null = this.card();

        if (card === null) {
            return { key: scopedKey(TranslationScope.CARDS, marker('hidden', undefined, 'cards')) };
        }

        return card === JOKER
            ? { key: scopedKey(TranslationScope.CARDS, marker('joker', undefined, 'cards')) }
            : { key: scopedKey(TranslationScope.CARDS, marker('name', undefined, 'cards')), params: { rank: card.rank, suit: card.suit } };
    });

    /** The pips of a number card, none for the ace and the faces */
    protected readonly pips: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => {
        const suited: SuitedCard | null = this.suited();
        return suited !== null && isNumberRank(suited.rank) ? PIP_LAYOUTS[suited.rank] : [];
    });

    protected readonly red: Signal<boolean> = computed((): boolean => {
        const suited: SuitedCard | null = this.suited();
        return suited !== null && RED_SUITS.has(suited.suit);
    });
}
