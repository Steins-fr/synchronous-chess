import { BestHand, bestHand, HAND_SIZE } from '@app/modules/playing-cards/helpers/hand-evaluator.helper';
import { SuitedCard } from '@app/modules/playing-cards/types/playing-card';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { TranslatableText } from '@app/types/translatable-text.type';
import { marker } from '@jsverse/transloco-keys-manager/marker';

/** What cards known by everyone are worth */
export interface HandHelp {
    /** The best hand of 5 of the cards, null under 5 */
    readonly best: Readonly<BestHand> | null;
    /** Its category, or the cards it lacks */
    readonly text: TranslatableText;
    /** The cards of the best hand, out of more: a hand of 5 cards needs no telling */
    readonly picked: ReadonlyArray<Readonly<SuitedCard>>;
}

export function handHelp(cards: ReadonlyArray<Readonly<SuitedCard>>): HandHelp {
    if (cards.length < HAND_SIZE) {
        return { best: null, text: { key: scopedKey(TranslationScope.BID, marker('table.hand.missing', undefined, 'bid')), params: { count: HAND_SIZE - cards.length } }, picked: [] };
    }

    const best: Readonly<BestHand> = bestHand(cards);
    return {
        best,
        text: { key: scopedKey(TranslationScope.CARDS, marker('category', undefined, 'cards')), params: { category: best.value.category } },
        picked: cards.length > HAND_SIZE ? best.cards : [],
    };
}
