/** The two trunks of a player */
export enum Trunk {
    LEFT = 'left',
    RIGHT = 'right',
}

export const TRUNKS: ReadonlyArray<Trunk> = [Trunk.LEFT, Trunk.RIGHT];

export enum ActKind {
    OPEN = 'open',
    CLOSE = 'close',
    TAKE = 'take',
    /** A message of either player, in the chat of the room */
    SAY = 'say',
    FINISH = 'finish',
    /** The time of the attack ran out, its attacker not having finished */
    TIME_UP = 'timeUp',
}

/** Who acted, and when: the milliseconds of the attack, the wait of the split left out */
interface Acted {
    readonly player: number;
    readonly at: number;
}

/** An act of an attack, as the rules took it, in the order of the chain */
export type Act = Acted & (
    | { readonly kind: ActKind.OPEN | ActKind.CLOSE; readonly trunk: Trunk }
    | { readonly kind: ActKind.TAKE; readonly trunk: Trunk; /** In millions */ readonly amount: number }
    | { readonly kind: ActKind.SAY; readonly text: string }
    | { readonly kind: ActKind.FINISH | ActKind.TIME_UP }
);

/** What an attack did so far */
export interface AttackProgress {
    /** The trunks open */
    readonly open: ReadonlyArray<Trunk>;
    /** The trunks opened once at least */
    readonly opened: ReadonlyArray<Trunk>;
    /** The money taken from each trunk, in millions */
    readonly taken: Readonly<Record<Trunk, number>>;
    readonly takes: number;
}

export const NO_PROGRESS: AttackProgress = { open: [], opened: [], taken: { [Trunk.LEFT]: 0, [Trunk.RIGHT]: 0 }, takes: 0 };

/** The money taken from both trunks, in millions */
export function totalTaken({ taken }: AttackProgress): number {
    return taken[Trunk.LEFT] + taken[Trunk.RIGHT];
}

/** The attack once an act was done */
export function progressAfter(progress: AttackProgress, act: Act): AttackProgress {
    switch (act.kind) {
        case ActKind.OPEN:
            return {
                ...progress,
                open: [...progress.open, act.trunk],
                opened: progress.opened.includes(act.trunk) ? progress.opened : [...progress.opened, act.trunk],
            };
        case ActKind.CLOSE:
            return { ...progress, open: progress.open.filter((trunk: Trunk) => trunk !== act.trunk) };
        case ActKind.TAKE:
            return { ...progress, taken: { ...progress.taken, [act.trunk]: progress.taken[act.trunk] + act.amount }, takes: progress.takes + 1 };
        default:
            return progress;
    }
}

export function progressOf(acts: ReadonlyArray<Act>): AttackProgress {
    return acts.reduce((progress: AttackProgress, act: Act) => progressAfter(progress, act), NO_PROGRESS);
}
