import { computed, Signal, signal } from '@angular/core';
import { otherSeat, SeatPair, withSeat } from '@app/helpers/seat-pair.helper';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { Act, ActKind, AttackProgress, progressOf, totalTaken, Trunk } from './attack';
import { Fault, lootedMoney, OutCause, settle, Settlement } from './settlement';
import { CardContext, familyOf, firstBreak, Taboo, TabooFamily } from './taboo';
import { isCard, isMoney, ThreeTaboosRules, ThreeTaboosSetup } from './three-taboos-rules';

export enum ThreeTaboosPhase {
    /** The defender composes its card, seals the true taboo and splits its money */
    COMPOSING = 'composing',
    /** The attacker acts, both players talk */
    ATTACK = 'attack',
    /** A first trunk opens: the defender reveals the split of its money, the clock of the attack held */
    SPLITTING = 'splitting',
    /** The attack is over: the defender reveals its true taboo */
    REVEALING = 'revealing',
    OVER = 'over',
}

/** Why the match is over */
export enum MatchEnd {
    /** Its attacks were played */
    ATTACKS = 'attacks',
    /** A player was out once too often */
    OUTS = 'outs',
}

export interface ThreeTaboosResult {
    /** The player with the more money */
    readonly winner: number;
    readonly end: MatchEnd;
    /** The money and the outs of each player, in the order of their seats */
    readonly money: SeatPair<number>;
    readonly outs: SeatPair<number>;
}

/** The index of the true taboo of a card, null when none is */
export type Truth = number | null;

/** An attack in progress */
export interface Attack {
    readonly taboos: ReadonlyArray<Taboo>;
    /** When it started, on the chain: later for each wait of the split. Nothing counts before */
    readonly startedAt: number;
    /** Since when it waits for the split, null when it goes on */
    readonly pausedAt: number | null;
    /** The money of the left trunk before the attack, null until the split is revealed */
    readonly left: number | null;
    /** What was done, in the order of the chain */
    readonly acts: ReadonlyArray<Act>;
}

export enum ThreeTaboosEventKind {
    /** The defender gave its card */
    CARD = 'card',
    /** The attacker acted, or let the time run out: the messages of the chat are left out */
    ACT = 'act',
    /** The split of the money was revealed */
    SPLIT = 'split',
    /** The turn is over */
    SETTLED = 'settled',
}

/** What the match told, in the order of the chain: the history of the match */
export type ThreeTaboosEvent =
    | { readonly kind: ThreeTaboosEventKind.CARD; readonly turn: number; readonly defender: number; readonly taboos: ReadonlyArray<Taboo> }
    | { readonly kind: ThreeTaboosEventKind.ACT; readonly turn: number; readonly act: Act }
    | { readonly kind: ThreeTaboosEventKind.SPLIT; readonly turn: number; readonly defender: number; readonly left: number; readonly right: number }
    | { readonly kind: ThreeTaboosEventKind.SETTLED; readonly turn: number; readonly attacker: number;
        /** The card of the turn, empty when missed */
        readonly taboos: ReadonlyArray<Taboo>;
        /** The true taboo, undefined when it was never revealed */
        readonly truth: Truth | undefined;
        readonly settlement: Settlement;
        /** The attacker let the time run out: its next card holds a taboo less */
        readonly reduced: boolean };

export type SettledTurn = Extract<ThreeTaboosEvent, { readonly kind: ThreeTaboosEventKind.SETTLED }>;

interface ThreeTaboosState {
    readonly phase: ThreeTaboosPhase;
    /** The index of the attack in the match */
    readonly turn: number;
    /** The money of each player before the attack, in the order of their seats */
    readonly money: SeatPair<number>;
    readonly outs: SeatPair<number>;
    /** The families which gave a true taboo to each player since the last out: they give it no other one */
    readonly spent: SeatPair<ReadonlyArray<TabooFamily>>;
    /** The card of the turn holds a taboo less: its defender let the time of its own attack run out */
    readonly reduced: boolean;
    readonly attack: Attack | null;
    readonly events: ReadonlyArray<Readonly<ThreeTaboosEvent>>;
    /** Counts the phases of the match, not its acts: a claim of a timeout names the step it waited at */
    readonly step: number;
    readonly result: ThreeTaboosResult | null;
}

const SECOND: number = 1000;
const NO_FAMILY: SeatPair<ReadonlyArray<TabooFamily>> = [[], []];

/**
 * The match, in signals, the same on every page. In each turn, the defender gives a card of taboos, one of them true in
 * secret or none, and splits its money in secret between two trunks; the attacker opens them and takes from them, until it
 * finishes or its time runs out; then the true taboo is revealed. The first act breaking it, in the order of the chain,
 * puts its player out, whatever was done after it: a page revealing late, or never, gains nothing. The players swap their
 * roles each turn; the more money wins, after as many attacks each, a tie giving one more to both.
 *
 * Every message applies in the order of the chain, once the time of its block applied (`elapse()`): the session checks the
 * commitments and which messages of the chat count, the game the rules.
 */
export class ThreeTaboosGameState {
    private readonly _state = signal<Readonly<ThreeTaboosState>>(this.initial());

    public readonly phase: Signal<ThreeTaboosPhase> = computed(() => this._state().phase);
    public readonly turn: Signal<number> = computed(() => this._state().turn);
    public readonly attacker: Signal<number> = computed((): number => this.attackerOf(this._state()));
    public readonly defender: Signal<number> = computed((): number => otherSeat(this.attacker()));
    /** The money of each player, what the attack in progress took included */
    public readonly money: Signal<SeatPair<number>> = computed((): SeatPair<number> =>
        lootedMoney(this._state().money, this.attacker(), totalTaken(this.progress())));
    public readonly outs: Signal<SeatPair<number>> = computed(() => this._state().outs);
    /** The families which can not give a true taboo to each player, until a player is out */
    public readonly spent: Signal<SeatPair<ReadonlyArray<TabooFamily>>> = computed(() => this._state().spent);
    public readonly reduced: Signal<boolean> = computed(() => this._state().reduced);
    /** What the card of the turn is composed for */
    public readonly cardContext: Signal<Readonly<CardContext>> = computed((): Readonly<CardContext> => this.contextOf(this._state()));
    public readonly attack: Signal<Readonly<Attack> | null> = computed(() => this._state().attack);
    /** What the attack in progress did so far */
    public readonly progress: Signal<Readonly<AttackProgress>> = computed((): Readonly<AttackProgress> =>
        progressOf(this._state().attack?.acts ?? []));
    /** The money in each trunk, null while the split is secret */
    public readonly trunks: Signal<Readonly<Record<Trunk, number>> | null> = computed(() => this.trunksOf(this._state()));
    /** The first act breaking each taboo of the card, null for one unbroken: every page knows it, not which one is true */
    public readonly breaks: Signal<ReadonlyArray<number | null>> = computed((): ReadonlyArray<number | null> => {
        const attack: Attack | null = this._state().attack;
        return attack?.taboos.map((taboo: Taboo) => firstBreak(taboo, attack.acts)) ?? [];
    });
    /** The attacks of the match are played, the players tied: one more each, until their money differs */
    public readonly suddenDeath: Signal<boolean> = computed((): boolean => this._state().turn >= this.setup.attacks * this.rules.seats);
    public readonly events: Signal<ReadonlyArray<Readonly<ThreeTaboosEvent>>> = computed(() => this._state().events);
    public readonly step: Signal<number> = computed(() => this._state().step);
    public readonly result: Signal<ThreeTaboosResult | null> = computed(() => this._state().result);
    /** The player the phase waits for: none during an attack, its clock ending it */
    public readonly awaited: Signal<ReadonlyArray<number>> = computed((): ReadonlyArray<number> =>
        [ThreeTaboosPhase.ATTACK, ThreeTaboosPhase.OVER].includes(this.phase()) ? [] : [this.defender()]);
    public readonly phaseTime: Signal<number> = computed((): number => {
        switch (this.phase()) {
            case ThreeTaboosPhase.COMPOSING:
                return this.rules.composeTime;
            case ThreeTaboosPhase.ATTACK:
                return this.setup.attackTime;
            default:
                return this.rules.revealTime;
        }
    });

    /**
     * @param setup the attacks of each player and their time, picked by the first player seated
     * @param first the attacker of the first turn, drawn from the seed of the match
     */
    public constructor(
        public readonly rules: ThreeTaboosRules,
        public readonly setup: Readonly<ThreeTaboosSetup>,
        public readonly first: number,
    ) {}

    /** The time of the attack ran out, at the time of a block: its attacker did not finish */
    public elapse(now: number): void {
        const state: Readonly<ThreeTaboosState> = this._state();
        const { attack }: Readonly<ThreeTaboosState> = state;

        if (state.phase === ThreeTaboosPhase.ATTACK && attack !== null
            && now >= attack.startedAt + (this.setup.attackTime + this.rules.graceTime) * SECOND) {
            this.end(state, attack, { kind: ActKind.TIME_UP, player: this.attackerOf(state), at: this.setup.attackTime * SECOND });
        }
    }

    /** The defender gives its card, its secrets sealed: refused, it still has to give one. Its attack starts once it is read */
    public card(player: number, taboos: unknown, now: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();

        if (state.phase !== ThreeTaboosPhase.COMPOSING) {
            return Applied.IGNORED;
        }
        if (player !== this.defenderOf(state) || !isCard(this.rules, taboos, this.contextOf(state))) {
            return Applied.ILLEGAL;
        }

        this._state.set({
            ...state,
            phase: ThreeTaboosPhase.ATTACK,
            attack: { taboos, startedAt: now + this.rules.readTime * SECOND, pausedAt: null, left: null, acts: [] },
            events: [...state.events, { kind: ThreeTaboosEventKind.CARD, turn: state.turn, defender: player, taboos }],
            step: state.step + 1,
        });
        return Applied.APPLIED;
    }

    /** The attacker opens a trunk. The first one waits for the split of the money */
    public openTrunk(player: number, trunk: Trunk, now: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();
        const attack: Attack | Applied = this.attackedBy(state, player, now);

        if (typeof attack === 'string') {
            return attack;
        }
        if (this.progress().open.includes(trunk)) {
            return Applied.IGNORED;
        }

        const opened: ThreeTaboosState = this.acted(state, attack, { kind: ActKind.OPEN, player, at: this.timeOf(attack, now), trunk });
        this._state.set(attack.left !== null ? opened : {
            ...opened,
            phase: ThreeTaboosPhase.SPLITTING,
            attack: { ...(opened.attack as Attack), pausedAt: now },
            step: state.step + 1,
        });
        return Applied.APPLIED;
    }

    public closeTrunk(player: number, trunk: Trunk, now: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();
        const attack: Attack | Applied = this.attackedBy(state, player, now);

        if (typeof attack === 'string') {
            return attack;
        }
        if (!this.progress().open.includes(trunk)) {
            return Applied.IGNORED;
        }

        this._state.set(this.acted(state, attack, { kind: ActKind.CLOSE, player, at: this.timeOf(attack, now), trunk }));
        return Applied.APPLIED;
    }

    /** The attacker takes some money of an open trunk. More than it holds is ignored: a click sent twice, its first one served */
    public takeFrom(player: number, trunk: Trunk, amount: number, now: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();
        const attack: Attack | Applied = this.attackedBy(state, player, now);

        if (typeof attack === 'string') {
            return attack;
        }
        if (!this.progress().open.includes(trunk) || !isMoney(amount, 1, (this.trunks() as Record<Trunk, number>)[trunk])) {
            return Applied.IGNORED;
        }

        this._state.set(this.acted(state, attack, { kind: ActKind.TAKE, player, at: this.timeOf(attack, now), trunk, amount }));
        return Applied.APPLIED;
    }

    public finish(player: number, now: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();
        const attack: Attack | Applied = this.attackedBy(state, player, now);

        if (typeof attack === 'string') {
            return attack;
        }

        this.end(state, attack, { kind: ActKind.FINISH, player, at: this.timeOf(attack, now) });
        return Applied.APPLIED;
    }

    /**
     * A player wrote in the chat, its message shown to every page: it counts while the attack waits for the split too, not
     * in the grace of its end. Every page shows the time over then, and a message only harms its author
     */
    public say(player: number, text: string, now: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();
        const { attack }: Readonly<ThreeTaboosState> = state;

        if (![ThreeTaboosPhase.ATTACK, ThreeTaboosPhase.SPLITTING].includes(state.phase) || attack === null || now < attack.startedAt
            || (attack.pausedAt ?? now) >= attack.startedAt + this.setup.attackTime * SECOND) {
            return Applied.IGNORED;
        }

        this._state.set({ ...state, attack: withAct(attack, { kind: ActKind.SAY, player, at: this.timeOf(attack, now), text }) });
        return Applied.APPLIED;
    }

    /** The defender reveals the money of its left trunk, matching its commitment: the attack goes on, its wait given back */
    public split(player: number, left: unknown, now: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();
        const { attack }: Readonly<ThreeTaboosState> = state;
        const total: number = state.money[this.defenderOf(state)];

        if (state.phase !== ThreeTaboosPhase.SPLITTING || attack === null || player !== this.defenderOf(state)) {
            return Applied.IGNORED;
        }
        if (!isMoney(left, 0, total)) {
            this.settleTurn(state, undefined, this.faultOf(state, OutCause.CHEATED));
            return Applied.ILLEGAL;
        }

        this._state.set({
            ...state,
            phase: ThreeTaboosPhase.ATTACK,
            attack: { ...attack, left, pausedAt: null, startedAt: attack.startedAt + now - (attack.pausedAt as number) },
            events: [...state.events, { kind: ThreeTaboosEventKind.SPLIT, turn: state.turn, defender: player, left, right: total - left }],
            step: state.step + 1,
        });
        return Applied.APPLIED;
    }

    /**
     * The defender reveals its true taboo, matching its commitment: the turn settles. Revealed during the attack, it was
     * broken: a page telling an unbroken one would stop the attack
     */
    public reveal(player: number, truth: unknown): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();
        const { attack }: Readonly<ThreeTaboosState> = state;

        if (attack === null || player !== this.defenderOf(state)) {
            return Applied.IGNORED;
        }

        const isLegal: boolean = this.isTruth(state, attack, truth);
        const broken: number | null = isLegal && truth !== null ? firstBreak(attack.taboos[truth as number], attack.acts) : null;
        if (!isLegal || (broken === null && state.phase !== ThreeTaboosPhase.REVEALING)) {
            this.settleTurn(state, isLegal ? truth as Truth : undefined, this.faultOf(state, OutCause.CHEATED));
            return Applied.ILLEGAL;
        }

        this.settleTurn(state, truth as Truth, broken === null ? null : { player: attack.acts[broken].player, cause: OutCause.BROKE, act: broken });
        return Applied.APPLIED;
    }

    /** What the defender revealed did not match its commitment: it is out */
    public refuse(player: number): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();

        if (state.attack === null || player !== this.defenderOf(state)) {
            return Applied.IGNORED;
        }

        this.settleTurn(state, undefined, this.faultOf(state, OutCause.CHEATED));
        return Applied.APPLIED;
    }

    /** The time of the phase is over, and the defender it waits for is absent: it is out */
    public close(): Applied {
        const state: Readonly<ThreeTaboosState> = this._state();

        switch (state.phase) {
            case ThreeTaboosPhase.COMPOSING:
                this.settleTurn(state, undefined, this.faultOf(state, OutCause.MISSED));
                return Applied.APPLIED;
            case ThreeTaboosPhase.SPLITTING:
                this.settleTurn(state, undefined, this.faultOf(state, OutCause.SPLIT));
                return Applied.APPLIED;
            case ThreeTaboosPhase.REVEALING:
                this.settleTurn(state, undefined, this.faultOf(state, OutCause.WITHHELD));
                return Applied.APPLIED;
            default:
                return Applied.IGNORED;
        }
    }

    private initial(): ThreeTaboosState {
        return {
            phase: ThreeTaboosPhase.COMPOSING,
            turn: 0,
            money: [this.rules.startMoney, this.rules.startMoney],
            outs: [0, 0],
            spent: NO_FAMILY,
            reduced: false,
            attack: null,
            events: [],
            step: 0,
            result: null,
        };
    }

    private attackerOf({ turn }: Readonly<ThreeTaboosState>): number {
        return (this.first + turn) % this.rules.seats;
    }

    private defenderOf(state: Readonly<ThreeTaboosState>): number {
        return otherSeat(this.attackerOf(state));
    }

    private contextOf(state: Readonly<ThreeTaboosState>): CardContext {
        return { money: state.money[this.defenderOf(state)], attackTime: this.setup.attackTime, reduced: state.reduced };
    }

    /** The attack a player may act on: else what its act did, against the rules for the defender, ignored out of the attack */
    private attackedBy(state: Readonly<ThreeTaboosState>, player: number, now: number): Attack | Applied {
        if (state.phase !== ThreeTaboosPhase.ATTACK || state.attack === null) {
            return Applied.IGNORED;
        }
        if (player !== this.attackerOf(state)) {
            return Applied.ILLEGAL;
        }
        return now < state.attack.startedAt ? Applied.IGNORED : state.attack;
    }

    /** The time of an act in its attack, the wait of the split and the grace of the end left out */
    private timeOf({ startedAt, pausedAt }: Attack, now: number): number {
        return Math.min((pausedAt ?? now) - startedAt, this.setup.attackTime * SECOND);
    }

    private trunksOf(state: Readonly<ThreeTaboosState>): Record<Trunk, number> | null {
        const left: number | null = state.attack?.left ?? null;
        if (left === null) {
            return null;
        }
        const { taken }: AttackProgress = this.progress();
        return {
            [Trunk.LEFT]: left - taken[Trunk.LEFT],
            [Trunk.RIGHT]: state.money[this.defenderOf(state)] - left - taken[Trunk.RIGHT],
        };
    }

    /** The true taboo is one of the card, of a family which gave none since the last out, or none */
    private isTruth(state: Readonly<ThreeTaboosState>, { taboos }: Attack, truth: unknown): truth is Truth {
        if (truth === null) {
            return true;
        }
        const taboo: Taboo | undefined = Number.isInteger(truth) ? taboos[truth as number] : undefined;
        return taboo !== undefined && !state.spent[this.defenderOf(state)].includes(familyOf(taboo));
    }

    /** An out of the defender, for another cause than a taboo */
    private faultOf(state: Readonly<ThreeTaboosState>, cause: OutCause): Fault {
        return { player: this.defenderOf(state), cause, act: null };
    }

    /** The match once the attacker acted, or its time ran out */
    private acted(state: Readonly<ThreeTaboosState>, attack: Attack, act: Act): ThreeTaboosState {
        return {
            ...state,
            attack: withAct(attack, act),
            events: [...state.events, { kind: ThreeTaboosEventKind.ACT, turn: state.turn, act }],
        };
    }

    /** The attack is over: the defender reveals its true taboo */
    private end(state: Readonly<ThreeTaboosState>, attack: Attack, act: Act): void {
        this._state.set({ ...this.acted(state, attack, act), phase: ThreeTaboosPhase.REVEALING, step: state.step + 1 });
    }

    /** The turn is over: the money settles, then the next turn, or the end of the match */
    private settleTurn(state: Readonly<ThreeTaboosState>, truth: Truth | undefined, fault: Fault | null): void {
        const attacker: number = this.attackerOf(state);
        const defender: number = otherSeat(attacker);
        const { taboos, acts }: Pick<Attack, 'taboos' | 'acts'> = state.attack ?? { taboos: [], acts: [] };
        const settlement: Settlement = settle(this.rules, { attacker, acts, money: state.money, outs: state.outs }, fault);
        const reduced: boolean = fault?.player !== attacker && settlement.acts.some(({ kind }: Act) => kind === ActKind.TIME_UP);

        this._state.set(this.next({
            ...state,
            money: settlement.after,
            outs: fault === null ? state.outs : withSeat(state.outs, fault.player, state.outs[fault.player] + 1),
            spent: fault === null ? this.spentWith(state, defender, truth) : NO_FAMILY,
            reduced,
            attack: null,
            events: [...state.events, { kind: ThreeTaboosEventKind.SETTLED, turn: state.turn, attacker, taboos, truth, settlement, reduced }],
            step: state.step + 1,
        }));
    }

    /** The families a player may not use anymore, the one of the true taboo it just revealed included */
    private spentWith({ spent, attack }: Readonly<ThreeTaboosState>, player: number, truth: Truth | undefined): SeatPair<ReadonlyArray<TabooFamily>> {
        const taboo: Taboo | undefined = attack?.taboos[truth ?? -1];
        return taboo === undefined ? spent : withSeat(spent, player, [...spent[player], familyOf(taboo)]);
    }

    /**
     * The next turn, or the end of the match: at once when a player was out once too often, else after as many attacks for
     * both players, their money apart
     */
    private next(state: Readonly<ThreeTaboosState>): ThreeTaboosState {
        const { money, outs }: Readonly<ThreeTaboosState> = state;
        const isOut: boolean = outs.some((count: number) => count >= this.rules.maxOuts);
        const played: number = state.turn + 1;
        const isPlayed: boolean = played >= this.setup.attacks * this.rules.seats && played % this.rules.seats === 0 && money[0] !== money[1];

        if (!isOut && !isPlayed) {
            return { ...state, phase: ThreeTaboosPhase.COMPOSING, turn: played };
        }
        return {
            ...state,
            phase: ThreeTaboosPhase.OVER,
            // The last out paid all its player had: the other one holds every million
            result: { winner: money[0] > money[1] ? 0 : 1, end: isOut ? MatchEnd.OUTS : MatchEnd.ATTACKS, money, outs },
        };
    }
}

/** The attack once one more act was done */
function withAct(attack: Attack, act: Act): Attack {
    return { ...attack, acts: [...attack.acts, act] };
}
