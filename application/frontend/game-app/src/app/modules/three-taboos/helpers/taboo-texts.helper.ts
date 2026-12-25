import { otherSeat } from '@app/helpers/seat-pair.helper';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { TranslatableText } from '@app/types/translatable-text.type';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { Act, ActKind } from '../classes/rules/attack';
import { Out, OutCause } from '../classes/rules/settlement';
import { Taboo, TabooFamily, TabooKind, TabooParam, TabooRefusal } from '../classes/rules/taboo';
import { SettledTurn, ThreeTaboosEvent, ThreeTaboosEventKind, ThreeTaboosResult } from '../classes/rules/three-taboos-game-state';

/** A text written by a player, as the local player reads it: its offensive words masked, when it asks for it */
export type Mask = (text: string) => string;

const key = (text: string): string => scopedKey(TranslationScope.TABOO, text);

/** The sentence of each taboo, what it is about as its value */
const TABOO_TEXTS: Readonly<Record<TabooKind, string>> = {
    [TabooKind.OPEN]: marker('sentence.open', undefined, 'taboo'),
    [TabooKind.TAKE_OVER]: marker('sentence.takeOver', undefined, 'taboo'),
    [TabooKind.TOTAL_OVER]: marker('sentence.totalOver', undefined, 'taboo'),
    [TabooKind.TAKES]: marker('sentence.takes', undefined, 'taboo'),
    [TabooKind.SKIP]: marker('sentence.skip', undefined, 'taboo'),
    [TabooKind.EMPTY_HANDED]: marker('sentence.emptyHanded', undefined, 'taboo'),
    [TabooKind.CLOSE]: marker('sentence.close', undefined, 'taboo'),
    [TabooKind.LEAVE_OPEN]: marker('sentence.leaveOpen', undefined, 'taboo'),
    [TabooKind.FINISH]: marker('sentence.finish', undefined, 'taboo'),
    [TabooKind.TIME_OUT]: marker('sentence.timeOut', undefined, 'taboo'),
    [TabooKind.EARLY]: marker('sentence.early', undefined, 'taboo'),
    [TabooKind.WORD]: marker('sentence.word', undefined, 'taboo'),
    [TabooKind.QUESTION]: marker('sentence.question', undefined, 'taboo'),
    [TabooKind.NUMBER]: marker('sentence.number', undefined, 'taboo'),
};

/** The names of the kinds and of the families, on the buttons of the composer */
const KIND_TEXTS: Readonly<Record<TabooKind, string>> = {
    [TabooKind.OPEN]: marker('kind.open', undefined, 'taboo'),
    [TabooKind.TAKE_OVER]: marker('kind.takeOver', undefined, 'taboo'),
    [TabooKind.TOTAL_OVER]: marker('kind.totalOver', undefined, 'taboo'),
    [TabooKind.TAKES]: marker('kind.takes', undefined, 'taboo'),
    [TabooKind.SKIP]: marker('kind.skip', undefined, 'taboo'),
    [TabooKind.EMPTY_HANDED]: marker('kind.emptyHanded', undefined, 'taboo'),
    [TabooKind.CLOSE]: marker('kind.close', undefined, 'taboo'),
    [TabooKind.LEAVE_OPEN]: marker('kind.leaveOpen', undefined, 'taboo'),
    [TabooKind.FINISH]: marker('kind.finish', undefined, 'taboo'),
    [TabooKind.TIME_OUT]: marker('kind.timeOut', undefined, 'taboo'),
    [TabooKind.EARLY]: marker('kind.early', undefined, 'taboo'),
    [TabooKind.WORD]: marker('kind.word', undefined, 'taboo'),
    [TabooKind.QUESTION]: marker('kind.question', undefined, 'taboo'),
    [TabooKind.NUMBER]: marker('kind.number', undefined, 'taboo'),
};

const FAMILY_TEXTS: Readonly<Record<TabooFamily, string>> = {
    [TabooFamily.GUARD]: marker('family.guard', undefined, 'taboo'),
    [TabooFamily.DUTY]: marker('family.duty', undefined, 'taboo'),
    [TabooFamily.WAY]: marker('family.way', undefined, 'taboo'),
    [TabooFamily.END]: marker('family.end', undefined, 'taboo'),
    [TabooFamily.TALK]: marker('family.talk', undefined, 'taboo'),
};

const REFUSAL_TEXTS: Readonly<Record<TabooRefusal, string>> = {
    [TabooRefusal.TWICE]: marker('refusal.twice', undefined, 'taboo'),
    [TabooRefusal.BOTH_ENDS]: marker('refusal.bothEnds', undefined, 'taboo'),
    [TabooRefusal.UNBREAKABLE]: marker('refusal.unbreakable', undefined, 'taboo'),
    [TabooRefusal.UNAVOIDABLE]: marker('refusal.unavoidable', undefined, 'taboo'),
    [TabooRefusal.REDUCED]: marker('refusal.reduced', undefined, 'taboo'),
};

const OUT_TEXTS: Readonly<Record<OutCause, string>> = {
    [OutCause.BROKE]: marker('out.broke', undefined, 'taboo'),
    [OutCause.MISSED]: marker('out.missed', undefined, 'taboo'),
    [OutCause.SPLIT]: marker('out.split', undefined, 'taboo'),
    [OutCause.WITHHELD]: marker('out.withheld', undefined, 'taboo'),
    [OutCause.CHEATED]: marker('out.cheated', undefined, 'taboo'),
};

/** What a taboo forbids: the word of the defender is read by the other pages, masked as a message of the chat */
export function tabooText({ kind, param }: Taboo, mask: Mask): TranslatableText {
    return { key: key(TABOO_TEXTS[kind]), params: { value: kind === TabooKind.WORD ? mask(param as string) : param } };
}

export function kindText(kind: TabooKind): TranslatableText {
    return { key: key(KIND_TEXTS[kind]) };
}

export function familyText(family: TabooFamily): TranslatableText {
    return { key: key(FAMILY_TEXTS[family]) };
}

export function refusalText(refusal: TabooRefusal): TranslatableText {
    return { key: key(REFUSAL_TEXTS[refusal]) };
}

/** What a kind of taboo is about, on a button of the composer */
export function paramText(kind: TabooKind, param: TabooParam): TranslatableText {
    switch (kind) {
        case TabooKind.OPEN:
        case TabooKind.SKIP:
            return { key: key(marker('param.trunk', undefined, 'taboo')), params: { value: param } };
        case TabooKind.TAKES:
            return { key: key(marker('param.takes', undefined, 'taboo')), params: { value: param } };
        case TabooKind.EARLY:
            return { key: marker('rooms.table.seconds'), params: { count: param } };
        default:
            return moneyText(param as number);
    }
}

/** An amount, in millions */
function moneyText(amount: number): TranslatableText {
    return { key: key(marker('table.amount', undefined, 'taboo')), params: { amount } };
}

/** What a player did, a message of the chat left out: the chat shows it */
export function actText(act: Exclude<Act, { readonly kind: ActKind.SAY }>, names: ReadonlyArray<string>): TranslatableText {
    const name: string = names[act.player];
    switch (act.kind) {
        case ActKind.OPEN:
            return { key: key(marker('move.open', undefined, 'taboo')), params: { name, trunk: act.trunk } };
        case ActKind.CLOSE:
            return { key: key(marker('move.close', undefined, 'taboo')), params: { name, trunk: act.trunk } };
        case ActKind.TAKE:
            return { key: key(marker('move.take', undefined, 'taboo')), params: { name, trunk: act.trunk, amount: act.amount } };
        case ActKind.FINISH:
            return { key: key(marker('move.finish', undefined, 'taboo')), params: { name } };
        case ActKind.TIME_UP:
            return { key: key(marker('move.timeUp', undefined, 'taboo')), params: { name } };
    }
}

/** Why a player is out, and what it pays the other one */
export function outText({ player, cause, paid }: Out, names: ReadonlyArray<string>): TranslatableText {
    return { key: key(OUT_TEXTS[cause]), params: { name: names[player], other: names[otherSeat(player)], amount: paid } };
}

/** Which taboo was true, once the turn is over */
export function truthText(truth: SettledTurn['truth']): TranslatableText {
    if (truth === undefined) {
        return { key: key(marker('truth.unknown', undefined, 'taboo')) };
    }
    return truth === null
        ? { key: key(marker('truth.none', undefined, 'taboo')) }
        : { key: key(marker('truth.number', undefined, 'taboo')), params: { number: truth + 1 } };
}

/** How a turn ended: the out, else what the attacker takes away */
export function outcomeText({ attacker, settlement: { out, before, after } }: SettledTurn, names: ReadonlyArray<string>): TranslatableText {
    return out === null
        ? { key: key(marker('out.none', undefined, 'taboo')), params: { name: names[attacker], amount: after[attacker] - before[attacker] } }
        : outText(out, names);
}

/** The lines of an event in the history of the match, in the order they read */
export function eventTexts(event: Readonly<ThreeTaboosEvent>, names: ReadonlyArray<string>, mask: Mask): ReadonlyArray<TranslatableText> {
    switch (event.kind) {
        case ThreeTaboosEventKind.CARD:
            return [
                { key: key(marker('move.card', undefined, 'taboo')), params: { number: event.turn + 1, name: names[event.defender] } },
                ...event.taboos.map((taboo: Taboo) => tabooText(taboo, mask)),
            ];
        case ThreeTaboosEventKind.ACT:
            return event.act.kind === ActKind.SAY ? [] : [actText(event.act, names)];
        case ThreeTaboosEventKind.SPLIT:
            return [{ key: key(marker('move.split', undefined, 'taboo')), params: { name: names[event.defender], left: event.left, right: event.right } }];
        case ThreeTaboosEventKind.SETTLED: {
            const { returned } = event.settlement;
            return [
                outcomeText(event, names),
                ...returned === 0 ? [] : [{ key: key(marker('move.returned', undefined, 'taboo')), params: { name: names[otherSeat(event.attacker)], amount: returned } }],
                // No card, no taboo to tell
                ...event.taboos.length === 0 ? [] : [truthText(event.truth)],
            ];
        }
    }
}

/** The result of a match: its winner, and why it ended */
export function resultText({ winner, end, money }: ThreeTaboosResult, names: ReadonlyArray<string>): TranslatableText {
    const loser: number = otherSeat(winner);
    return {
        key: key(marker('table.result', undefined, 'taboo')),
        params: { end, winner: names[winner], loser: names[loser], won: money[winner], kept: money[loser] },
    };
}
