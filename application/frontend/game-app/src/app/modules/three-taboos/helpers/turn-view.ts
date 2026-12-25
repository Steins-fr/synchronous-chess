import { InjectionToken } from '@angular/core';
import { otherSeat, SeatPair, withSeat } from '@app/helpers/seat-pair.helper';
import { TranslatableText } from '@app/types/translatable-text.type';
import { Act, AttackProgress, progressOf, totalTaken, Trunk, TRUNKS } from '../classes/rules/attack';
import { lootedMoney } from '../classes/rules/settlement';
import { bindsBoth, firstBreak, Taboo } from '../classes/rules/taboo';
import {
    Attack, SettledTurn, ThreeTaboosEvent, ThreeTaboosEventKind, ThreeTaboosGameState, Truth,
} from '../classes/rules/three-taboos-game-state';
import { Mask, tabooText, truthText } from './taboo-texts.helper';

/** How long each stage of a turn settled holds the table, in milliseconds */
export interface TabooReveal {
    /** The table still, the envelope sealed */
    readonly suspense: number;
    /** The envelope open, the true taboo told */
    readonly opened: number;
    /** The time to read what the turn left */
    readonly settled: number;
}

export const TABOO_REVEAL = new InjectionToken<Readonly<TabooReveal>>('TABOO_REVEAL', {
    factory: (): TabooReveal => ({ suspense: 900, opened: 1500, settled: 2600 }),
});

/** What the table tells of a turn settled, in this order */
export enum RevealStage {
    SUSPENSE = 'suspense',
    OPENED = 'opened',
    SETTLED = 'settled',
}

/** What every page knows of a taboo on the table */
export enum TabooState {
    /** Nobody broke it */
    PUBLIC = 'public',
    /** Someone broke it, and the attack goes on: the page of the defender may be away, it tells nothing more */
    BROKEN = 'broken',
    /** Revealed */
    TRUE = 'true',
    DUMMY = 'dummy',
}

export interface TabooView {
    readonly text: TranslatableText;
    /** It binds both players, not the attacker only */
    readonly both: boolean;
    readonly state: TabooState;
    /** The local player made it true, its page only knows it */
    readonly mine: boolean;
}

export interface TrunkView {
    readonly trunk: Trunk;
    readonly open: boolean;
    /** The attacker forces its lock, while the defender reveals what it holds */
    readonly forced: boolean;
    /** It held nothing before the attack, as far as the local player knows */
    readonly bare: boolean;
    /** In millions, null while the local player does not know it */
    readonly amount: number | null;
    /** The local player split its money, its page only knows it */
    readonly secret: boolean;
}

/** The slip of the envelope, once open */
export interface SlipView {
    readonly text: TranslatableText;
    /** The number of the true taboo, a dash for a bluff, a question mark for a truth nobody knows */
    readonly mark: string;
}

/** An attack as the table shows it */
export interface TurnView {
    readonly turn: number;
    readonly attacker: number;
    readonly defender: number;
    /** Its card, empty until the defender gives it */
    readonly taboos: ReadonlyArray<Readonly<TabooView>>;
    /** What the envelope tells once open, null while it is sealed */
    readonly slip: Readonly<SlipView> | null;
    readonly trunks: ReadonlyArray<Readonly<TrunkView>>;
    /** The money of both trunks before the attack, in millions */
    readonly stock: number;
    readonly money: SeatPair<number>;
    readonly outs: SeatPair<number>;
    /** What the out moved from a player to the other, null without any */
    readonly gains: SeatPair<number> | null;
    /** The player the turn puts out, once it settles */
    readonly out: number | null;
}

/** What the defender keeps for itself until its reveals */
export interface TurnSecrets {
    readonly truth: Truth;
    readonly left: number;
}

function trunkViews(money: number, left: number | null, open: ReadonlyArray<Trunk>, { taken }: AttackProgress, secret: boolean, waiting: boolean = false): ReadonlyArray<TrunkView> {
    return TRUNKS.map((trunk: Trunk): TrunkView => {
        const held: number = trunk === Trunk.LEFT ? left ?? 0 : money - (left ?? 0);
        const isOpen: boolean = open.includes(trunk);
        return { trunk, open: isOpen && !waiting, forced: isOpen && waiting, bare: left !== null && held === 0, amount: left === null ? null : held - taken[trunk], secret: secret && left !== null };
    });
}

/** The turn in progress. The secrets are the ones of the local player, when it defends */
export function liveTurn(game: ThreeTaboosGameState, secrets: Readonly<TurnSecrets> | null, mask: Mask): TurnView {
    const attack: Attack | null = game.attack();
    const progress: AttackProgress = game.progress();
    const defender: number = game.defender();
    const revealed: number | null = attack?.left ?? null;
    // The money before the attack: what was taken is left out by its progress
    const stock: number = game.money()[defender] + totalTaken(progress);
    return {
        turn: game.turn(),
        attacker: game.attacker(),
        defender,
        taboos: (attack?.taboos ?? []).map((taboo: Taboo, index: number): TabooView => ({
            text: tabooText(taboo, mask),
            both: bindsBoth(taboo),
            state: game.breaks()[index] === null ? TabooState.PUBLIC : TabooState.BROKEN,
            mine: secrets?.truth === index,
        })),
        slip: null,
        trunks: trunkViews(stock, revealed ?? secrets?.left ?? null, progress.open, progress, revealed === null, revealed === null),
        stock,
        money: game.money(),
        outs: game.outs(),
        gains: null,
        out: null,
    };
}

function markOf(truth: SettledTurn['truth']): string {
    if (truth === undefined) {
        return '?';
    }
    return truth === null ? '–' : `${ truth + 1 }`;
}

/** The outs of each player in the turns settled up to one */
function outsUntil(events: ReadonlyArray<ThreeTaboosEvent>): SeatPair<number> {
    return events.reduce((outs: SeatPair<number>, event: ThreeTaboosEvent): SeatPair<number> => {
        const player: number | undefined = event.kind === ThreeTaboosEventKind.SETTLED ? event.settlement.out?.player : undefined;
        return player === undefined ? outs : withSeat(outs, player, outs[player] + 1);
    }, [0, 0]);
}

/**
 * A turn settled, at a stage of its reveal: its acts up to the one breaking the true taboo, the ones after it void. The table
 * shows it as it was until the envelope opens, and the out is paid with the last stage
 *
 * @param me the local player, null for a spectator: the taboo it made true keeps its seal until the envelope opens
 */
export function settledTurn(event: SettledTurn, events: ReadonlyArray<ThreeTaboosEvent>, stage: RevealStage, me: number | null, mask: Mask): TurnView {
    const { turn, attacker, taboos, truth, settlement: { out, acts, done, before, after } }: SettledTurn = event;
    const defender: number = otherSeat(attacker);
    const isOpen: boolean = stage !== RevealStage.SUSPENSE;
    // The table stands still until the envelope opens, then keeps the acts up to the one breaking the true taboo
    const shown: ReadonlyArray<Act> = isOpen ? acts : done;
    // This one is done, and takes nothing
    const kept: ReadonlyArray<Act> = isOpen && (out?.act ?? null) !== null ? acts.slice(0, -1) : shown;
    const progress: AttackProgress = progressOf(kept);
    const split = events.find((told: ThreeTaboosEvent) => told.kind === ThreeTaboosEventKind.SPLIT && told.turn === turn);
    // Its split never came: the trunk forced stays shut, its lock let go once the envelope opens
    const isLocked: boolean = split === undefined;
    const isSettled: boolean = stage === RevealStage.SETTLED;
    const told: ReadonlyArray<ThreeTaboosEvent> = events.slice(0, events.indexOf(event) + (isSettled ? 1 : 0));
    const stateOf = (index: number): TabooState => {
        if (!isOpen || truth === undefined) {
            return firstBreak(taboos[index], shown) === null ? TabooState.PUBLIC : TabooState.BROKEN;
        }
        return truth === index ? TabooState.TRUE : TabooState.DUMMY;
    };
    return {
        turn,
        attacker,
        defender,
        taboos: taboos.map((taboo: Taboo, index: number): TabooView => ({ text: tabooText(taboo, mask), both: bindsBoth(taboo), state: stateOf(index), mine: !isOpen && me === defender && truth === index })),
        slip: isOpen && taboos.length > 0 ? { text: truthText(truth), mark: markOf(truth) } : null,
        trunks: trunkViews(before[defender], split?.kind === ThreeTaboosEventKind.SPLIT ? split.left : null, progressOf(shown).open, progress, false, isLocked)
            .map((view: TrunkView): TrunkView => ({ ...view, forced: view.forced && !isOpen })),
        stock: before[defender],
        money: isSettled ? after : lootedMoney(before, attacker, totalTaken(progress)),
        outs: outsUntil(told),
        gains: isSettled && out !== null && out.paid > 0 ? withSeat([out.paid, out.paid], out.player, -out.paid) : null,
        out: isSettled ? out?.player ?? null : null,
    };
}

