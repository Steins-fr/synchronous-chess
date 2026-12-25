import { CardContext, familyOf, isTaboo, Taboo, TabooFamily, TabooKind, TabooParam, TabooRefusal, tabooRefusal, TABOOS } from '../classes/rules/taboo';

/** The kinds of the catalogue by their family, in its order */
export const KINDS: ReadonlyMap<TabooFamily, ReadonlyArray<TabooKind>> = new Map(Object.values(TabooFamily).map((family: TabooFamily) =>
    [family, Object.values(TabooKind).filter((kind: TabooKind) => TABOOS[kind].family === family)]));

/** A kind with each thing it may be about: a word is written by its player, empty until then */
export function choicesOf(kind: TabooKind): ReadonlyArray<Taboo> {
    return (TABOOS[kind].params ?? ['']).map((param: TabooParam): Taboo => ({ kind, param }));
}

/** Why a taboo of a draft can not replace the one at an index, null when it may. A word still missing goes with any other one */
export function draftRefusal(taboo: Taboo, draft: ReadonlyArray<Taboo>, index: number, context: CardContext): TabooRefusal | null {
    return tabooRefusal(taboo, draft.filter((_: Taboo, other: number) => other !== index), context);
}

/** The first choice of a kind going with the others of a draft, else why its first one does not */
export function firstChoice(kind: TabooKind, draft: ReadonlyArray<Taboo>, index: number, context: CardContext): Taboo | TabooRefusal {
    const choices: ReadonlyArray<Taboo> = choicesOf(kind);
    return choices.find((taboo: Taboo) => draftRefusal(taboo, draft, index, context) === null)
        // The other ones may be refused for the money or the time only
        ?? draftRefusal(choices[0], draft, index, context) as TabooRefusal;
}

/**
 * A card to start from, drawn among the ones the rules accept, its taboos of different families: its player changes what it
 * wants, and a card is ready if it does nothing. No word: its player writes its own
 *
 * @param below a random number under a limit, from 0
 */
export function drawDraft(size: number, context: CardContext, below: (limit: number) => number): ReadonlyArray<Taboo> {
    const draft: Taboo[] = [];
    while (draft.length < size) {
        const choices: ReadonlyArray<Taboo> = Object.values(TabooKind)
            .filter((kind: TabooKind) => kind !== TabooKind.WORD)
            .flatMap((kind: TabooKind) => choicesOf(kind))
            .filter((taboo: Taboo) => draft.every((other: Taboo) => familyOf(other) !== familyOf(taboo)) && draftRefusal(taboo, draft, draft.length, context) === null);
        // A family then one of its taboos: the ones with many amounts are not drawn more often
        const families: ReadonlyArray<TabooFamily> = [...new Set(choices.map((taboo: Taboo) => familyOf(taboo)))];
        const family: TabooFamily = families[below(families.length)];
        const ofFamily: ReadonlyArray<Taboo> = choices.filter((taboo: Taboo) => familyOf(taboo) === family);
        draft.push(ofFamily[below(ofFamily.length)]);
    }
    return draft;
}

/** A draft whose word is not one a card may hold, replaced by the first taboo going with the others: its player ran out of time */
export function completed(draft: ReadonlyArray<Taboo>, context: CardContext): ReadonlyArray<Taboo> {
    return draft.map((taboo: Taboo, index: number): Taboo => isTaboo(taboo) ? taboo : Object.values(TabooKind)
        .filter((kind: TabooKind) => kind !== TabooKind.WORD)
        .flatMap((kind: TabooKind) => choicesOf(kind))
        .find((choice: Taboo) => draftRefusal(choice, draft, index, context) === null) as Taboo);
}
