import { Act, ActKind, AttackProgress, NO_PROGRESS, progressAfter, totalTaken, Trunk } from './attack';
import { holdsDigit, holdsQuestionMark, isSameWord, isTabooWord, placeOfWord } from './words';

/** The acts a taboo forbids */
export enum TabooKind {
    /** To open a trunk */
    OPEN = 'open',
    /** To take more than an amount at once */
    TAKE_OVER = 'takeOver',
    /** To take more than an amount in all */
    TOTAL_OVER = 'totalOver',
    /** To take more than a number of times */
    TAKES = 'takes',
    /** To end the attack without having opened a trunk */
    SKIP = 'skip',
    /** To end the attack with less than an amount taken */
    EMPTY_HANDED = 'emptyHanded',
    /** To close a trunk */
    CLOSE = 'close',
    /** To end the attack with a trunk open */
    LEAVE_OPEN = 'leaveOpen',
    /** To finish the attack */
    FINISH = 'finish',
    /** To let the time of the attack run out */
    TIME_OUT = 'timeOut',
    /** To finish before a time */
    EARLY = 'early',
    /** To write a word, the one of the defender */
    WORD = 'word',
    /** To write a question mark */
    QUESTION = 'question',
    /** To write a digit */
    NUMBER = 'number',
}

/** The meaning of a taboo: once one was true, its player makes no other of the family true until a player is out */
export enum TabooFamily {
    /** It keeps the money */
    GUARD = 'guard',
    /** It forces to act */
    DUTY = 'duty',
    /** The manner of the attack */
    WAY = 'way',
    /** The end of the attack */
    END = 'end',
    /** What the players write: it binds both of them, the other families the attacker only */
    TALK = 'talk',
}

/** The trunk a taboo is about */
export enum TrunkChoice {
    LEFT = 'left',
    RIGHT = 'right',
    /** Either of them */
    ANY = 'any',
}

/** What a taboo is about: a trunk, millions, a number of takes, seconds, a word; null for a kind needing nothing */
export type TabooParam = TrunkChoice | number | string | null;

export interface Taboo {
    readonly kind: TabooKind;
    readonly param: TabooParam;
}

/** An act of the attack, and what the attack did once it was done */
interface JudgedAct {
    readonly act: Act;
    readonly after: AttackProgress;
}

interface TabooRule {
    readonly family: TabooFamily;
    /** The parameters offered, null for a word: the ones of the defender */
    readonly params: ReadonlyArray<TabooParam> | null;
    /** Whether an act breaks it */
    readonly breaks: (judged: JudgedAct, param: never) => boolean;
}

const TRUNK_CHOICES: ReadonlyArray<TrunkChoice> = [TrunkChoice.LEFT, TrunkChoice.RIGHT, TrunkChoice.ANY];
/** A kind needing no parameter */
const NOTHING: ReadonlyArray<null> = [null];

/** The act ends the attack: what it left undone is judged */
const isEnd = ({ kind }: Act): boolean => kind === ActKind.FINISH || kind === ActKind.TIME_UP;
const isAbout = (choice: TrunkChoice, trunk: Trunk): boolean => choice === TrunkChoice.ANY || String(choice) === String(trunk);
const isSaid = (act: Act, holds: (text: string) => boolean): boolean => act.kind === ActKind.SAY && holds(act.text);

/** The catalogue of the taboos: acts every page checks from the chain alone */
export const TABOOS: Readonly<Record<TabooKind, TabooRule>> = {
    [TabooKind.OPEN]: {
        family: TabooFamily.GUARD, params: TRUNK_CHOICES,
        breaks: ({ act }: JudgedAct, choice: TrunkChoice) => act.kind === ActKind.OPEN && isAbout(choice, act.trunk),
    },
    [TabooKind.TAKE_OVER]: {
        family: TabooFamily.GUARD, params: [5, 10, 20, 50],
        breaks: ({ act }: JudgedAct, amount: number) => act.kind === ActKind.TAKE && act.amount > amount,
    },
    [TabooKind.TOTAL_OVER]: {
        family: TabooFamily.GUARD, params: [10, 20, 50],
        breaks: ({ act, after }: JudgedAct, amount: number) => act.kind === ActKind.TAKE && totalTaken(after) > amount,
    },
    [TabooKind.TAKES]: {
        family: TabooFamily.GUARD, params: [1, 2, 3, 5],
        breaks: ({ act, after }: JudgedAct, takes: number) => act.kind === ActKind.TAKE && after.takes > takes,
    },
    [TabooKind.SKIP]: {
        family: TabooFamily.DUTY, params: TRUNK_CHOICES,
        breaks: ({ act, after }: JudgedAct, choice: TrunkChoice) => isEnd(act) && !after.opened.some((trunk: Trunk) => isAbout(choice, trunk)),
    },
    [TabooKind.EMPTY_HANDED]: {
        family: TabooFamily.DUTY, params: [1, 10, 30],
        breaks: ({ act, after }: JudgedAct, amount: number) => isEnd(act) && totalTaken(after) < amount,
    },
    [TabooKind.CLOSE]: { family: TabooFamily.WAY, params: NOTHING, breaks: ({ act }: JudgedAct) => act.kind === ActKind.CLOSE },
    [TabooKind.LEAVE_OPEN]: { family: TabooFamily.WAY, params: NOTHING, breaks: ({ act, after }: JudgedAct) => isEnd(act) && after.open.length > 0 },
    [TabooKind.FINISH]: { family: TabooFamily.END, params: NOTHING, breaks: ({ act }: JudgedAct) => act.kind === ActKind.FINISH },
    [TabooKind.TIME_OUT]: { family: TabooFamily.END, params: NOTHING, breaks: ({ act }: JudgedAct) => act.kind === ActKind.TIME_UP },
    [TabooKind.EARLY]: {
        family: TabooFamily.END, params: [30, 60, 120],
        breaks: ({ act }: JudgedAct, seconds: number) => act.kind === ActKind.FINISH && act.at < seconds * 1000,
    },
    [TabooKind.WORD]: {
        family: TabooFamily.TALK, params: null,
        breaks: ({ act }: JudgedAct, word: string) => isSaid(act, (text: string) => placeOfWord(text, word) !== null),
    },
    [TabooKind.QUESTION]: { family: TabooFamily.TALK, params: NOTHING, breaks: ({ act }: JudgedAct) => isSaid(act, holdsQuestionMark) },
    [TabooKind.NUMBER]: { family: TabooFamily.TALK, params: NOTHING, breaks: ({ act }: JudgedAct) => isSaid(act, holdsDigit) },
};

export function familyOf({ kind }: Taboo): TabooFamily {
    return TABOOS[kind].family;
}

/** Whether a taboo binds both players: the others bind the attacker only */
export function bindsBoth(taboo: Taboo): boolean {
    return familyOf(taboo) === TabooFamily.TALK;
}

/** The index of the first act breaking a taboo, in the order of the chain: null when none does */
export function firstBreak({ kind, param }: Taboo, acts: ReadonlyArray<Act>): number | null {
    const { breaks }: TabooRule = TABOOS[kind];
    let after: AttackProgress = NO_PROGRESS;
    for (const [index, act] of acts.entries()) {
        after = progressAfter(after, act);
        if (breaks({ act, after }, param as never)) {
            return index;
        }
    }
    return null;
}

/** Whether a value received from the network is a taboo of the catalogue, with a parameter it offers */
export function isTaboo(value: unknown): value is Taboo {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const { kind, param }: Partial<Record<keyof Taboo, unknown>> = value;
    if (!Object.values(TabooKind).includes(kind as TabooKind)) {
        return false;
    }
    const { params }: TabooRule = TABOOS[kind as TabooKind];
    return params === null ? isTabooWord(param) : params.includes(param as TabooParam);
}

/** Why a taboo can not join a card */
export enum TabooRefusal {
    /** The card holds it already, or one including it */
    TWICE = 'twice',
    /** To finish and to let the time run out, both forbidden: the attacker would have no safe end */
    BOTH_ENDS = 'bothEnds',
    /** The money of the defender, or the time of the attack, makes it impossible to break */
    UNBREAKABLE = 'unbreakable',
    /** The money of the defender makes it impossible to avoid */
    UNAVOIDABLE = 'unavoidable',
    /** A guard and a duty on a card reduced to 2 taboos: as strong as a whole one */
    REDUCED = 'reduced',
}

/** What a card is composed for */
export interface CardContext {
    /** The money of the defender, in millions */
    readonly money: number;
    /** The seconds of the attack */
    readonly attackTime: number;
    /** The card holds one taboo less: its player let the time of its attack run out */
    readonly reduced: boolean;
}

const isOneOfEach = <T>(values: readonly [T, T], one: T, other: T): boolean => values.includes(one) && values.includes(other);

/** Whether two taboos of a kind are one, or one includes the other: 20 million at once are 10 at once too */
function overlaps(taboo: Taboo, other: Taboo): boolean {
    if (taboo.kind !== other.kind) {
        return false;
    }
    if (taboo.kind === TabooKind.WORD) {
        return isSameWord(taboo.param as string, other.param as string);
    }
    // The left trunk and the right one are the only two apart
    return !isOneOfEach([taboo.param, other.param], TrunkChoice.LEFT, TrunkChoice.RIGHT);
}

/** Why two taboos do not go together on a card */
function refusalOfPair(taboo: Taboo, other: Taboo, reduced: boolean): TabooRefusal | null {
    const kinds: readonly [TabooKind, TabooKind] = [taboo.kind, other.kind];
    // An attack finished early is finished
    if (overlaps(taboo, other) || isOneOfEach(kinds, TabooKind.FINISH, TabooKind.EARLY)) {
        return TabooRefusal.TWICE;
    }
    if (isOneOfEach(kinds, TabooKind.FINISH, TabooKind.TIME_OUT)) {
        return TabooRefusal.BOTH_ENDS;
    }
    return reduced && isOneOfEach([familyOf(taboo), familyOf(other)], TabooFamily.GUARD, TabooFamily.DUTY) ? TabooRefusal.REDUCED : null;
}

function refusalAlone({ kind, param }: Taboo, { money, attackTime }: CardContext): TabooRefusal | null {
    switch (kind) {
        case TabooKind.TAKE_OVER:
        case TabooKind.TOTAL_OVER:
        case TabooKind.TAKES:
            // Each take moves 1 million at least
            return (param as number) >= money ? TabooRefusal.UNBREAKABLE : null;
        case TabooKind.EMPTY_HANDED:
            return (param as number) > money ? TabooRefusal.UNAVOIDABLE : null;
        case TabooKind.EARLY:
            return (param as number) >= attackTime ? TabooRefusal.UNBREAKABLE : null;
        default:
            return null;
    }
}

/** Why a taboo can not join the other ones of a card, null when it may: the one check of the composer and of every page */
export function tabooRefusal(taboo: Taboo, others: ReadonlyArray<Taboo>, context: CardContext): TabooRefusal | null {
    const alone: TabooRefusal | null = refusalAlone(taboo, context);
    if (alone !== null) {
        return alone;
    }
    for (const other of others) {
        const refusal: TabooRefusal | null = refusalOfPair(taboo, other, context.reduced);
        if (refusal !== null) {
            return refusal;
        }
    }
    return null;
}
