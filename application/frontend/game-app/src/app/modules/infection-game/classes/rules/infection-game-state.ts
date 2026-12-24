import { computed, Signal, signal } from '@angular/core';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { thresholdOf } from '@app/modules/mental-poker/classes/threshold-key';
import { ContactBoard, ContactInProgress, isOver } from './contact-board';
import { HealingCounts } from './healing-counts';
import { InfectionRules, InfectionSetup } from './infection-rules';
import { IsolatedRooms, Stay } from './isolated-rooms';
import { MeetingPlace } from './meeting-place';
import { Fact, FactKind, KnownContact, Outcome, Replay, replay } from './replay';
import { Standing, standingsOf } from './standings';
import { World } from './worlds';

export enum InfectionPhase {
    /** The players meet, heal themselves and check their devices */
    PLAYING = 'playing',
    /** The players disclose their journals, for every page to check the contacts */
    DISCLOSING = 'disclosing',
    /** The players open the draw together: the first infected are known */
    OPENING = 'opening',
    OVER = 'over',
}

/** The phases, in order: a claim of a timeout names one */
const STEPS: ReadonlyArray<InfectionPhase> = [InfectionPhase.PLAYING, InfectionPhase.DISCLOSING, InfectionPhase.OPENING, InfectionPhase.OVER];

/** A stay in the check room. The times are the ones of the chain, in milliseconds */
export interface CheckVisit {
    /** The rank of the reading in the match: a player back for its answers goes on with its former one */
    readonly id: number;
    readonly player: number;
    readonly enteredAt: number;
    /** Its page asked the other ones for their answers */
    readonly asked: boolean;
    /** Enough pages answered: the player can read its device */
    readonly readAt: number | null;
}

export enum InfectionEventKind {
    CONTACT = 'contact',
    /** A contact accepted, not made: told without its fault, a page late may answer to another one cheating */
    ABANDONED = 'abandoned',
    HEALING = 'healing',
    /** A player entered the check room */
    CHECK = 'check',
    /** A player closed an isolated room: what its players did in it is told once the match is over */
    STAY = 'stay',
    /** The meetings are over: their time is, or the players agreed */
    ENDED = 'ended',
}

/** What the match told every page, in the order of the chain: its history. `at` is in milliseconds since the start */
export type InfectionEvent =
    | { readonly kind: InfectionEventKind.CONTACT; readonly at: number; readonly first: number; readonly second: number }
    | { readonly kind: InfectionEventKind.ABANDONED; readonly at: number; readonly first: number; readonly second: number }
    | { readonly kind: InfectionEventKind.HEALING; readonly at: number; readonly player: number }
    | { readonly kind: InfectionEventKind.CHECK; readonly at: number; readonly player: number }
    | { readonly kind: InfectionEventKind.STAY; readonly at: number; readonly stay: number; readonly room: number; readonly players: ReadonlyArray<number> }
    | { readonly kind: InfectionEventKind.ENDED; readonly at: number; readonly agreed: boolean };

/** What the pages find in the end, every envelope opened */
export interface InfectionFindings {
    readonly cheaters: ReadonlyArray<number>;
    readonly unverified: ReadonlyArray<number>;
    /** What the players did in the closed rooms, by stay */
    readonly stays: ReadonlyMap<number, ReadonlyArray<InfectionEvent>>;
    /** What the players opened of their devices at each contact, by its rank among the contacts and the healings */
    readonly known: ReadonlyMap<number, KnownContact>;
}

export interface InfectionResult {
    /** The players infected first, none when too few players opened the draw: nobody wins */
    readonly world: World | null;
    /** What each contact and each healing did, in the order of the match */
    readonly outcomes: ReadonlyArray<Outcome>;
    readonly standings: ReadonlyArray<Standing>;
    /** The players out of the ranking: they signed a contact the rules do not give */
    readonly cheaters: ReadonlyArray<number>;
    /** Out of the ranking too, not cheats for sure: neither player of one of their contacts told what they did */
    readonly unverified: ReadonlyArray<number>;
}

interface GameState {
    readonly phase: InfectionPhase;
    /** The player of each stay in the check room */
    readonly visitors: ReadonlyArray<number>;
    readonly visit: CheckVisit | null;
    /** The players who used their check, a single one in a match */
    readonly checked: ReadonlyArray<number>;
    /** The players agreeing to end the match, each one with the players it sees away */
    readonly agreements: ReadonlyMap<number, ReadonlyArray<number>>;
    readonly disclosed: ReadonlyArray<number>;
    readonly opened: ReadonlyArray<number>;
    readonly events: ReadonlyArray<InfectionEvent>;
    readonly result: InfectionResult | null;
}

/**
 * What every page knows of a match: who touched who, the healings, the check room, never a state. The meetings last the
 * time picked, on the time of the chain, or until the players agree to end them; then the players disclose their
 * journals, and open the draw together.
 *
 * Every move applies in the order of the chain, once the time of its block applied (`elapse()`). One out of its phase, or
 * crossing another one on its way, is ignored.
 */
export class InfectionGameState implements MeetingPlace {
    /** The contacts of the hall */
    public readonly hall: ContactBoard = new ContactBoard(this.rules);
    public readonly rooms: IsolatedRooms = new IsolatedRooms(this.rules, this.players);
    /** The healings every page saw */
    public readonly healings: HealingCounts = new HealingCounts(Array.from({ length: this.players }, () => 0));

    private readonly _state = signal<Readonly<GameState>>({
        phase: InfectionPhase.PLAYING,
        visitors: [],
        visit: null,
        checked: [],
        agreements: new Map(),
        disclosed: [],
        opened: [],
        events: [],
        result: null,
    });

    public readonly phase: Signal<InfectionPhase> = computed(() => this._state().phase);
    /** The stay in progress in the check room, none when it is free */
    public readonly visit: Signal<CheckVisit | null> = computed(() => this._state().visit);
    public readonly checked: Signal<ReadonlyArray<number>> = computed(() => this._state().checked);
    public readonly agreeing: Signal<ReadonlyArray<number>> = computed(() => [...this._state().agreements.keys()]);
    public readonly opened: Signal<ReadonlyArray<number>> = computed(() => this._state().opened);
    public readonly events: Signal<ReadonlyArray<InfectionEvent>> = computed(() => this._state().events);
    public readonly result: Signal<InfectionResult | null> = computed(() => this._state().result);
    /** The phases only: a contact closes none */
    public readonly step: Signal<number> = computed((): number => STEPS.indexOf(this._state().phase));
    /** The players the phase waits for, none while they meet */
    public readonly awaited: Signal<ReadonlyArray<number>> = computed((): ReadonlyArray<number> => {
        const { phase, disclosed, opened }: Readonly<GameState> = this._state();
        switch (phase) {
            case InfectionPhase.DISCLOSING:
                return this.everyone().filter((player: number) => !disclosed.includes(player));
            case InfectionPhase.OPENING:
                return this.everyone().filter((player: number) => !opened.includes(player));
            default:
                return [];
        }
    });
    public readonly phaseTime: Signal<number> = computed((): number =>
        this._state().phase === InfectionPhase.PLAYING ? this.setup.length : this.rules.endingTime);

    /**
     * @param players the number of players
     * @param startedAt the time of the chain the meetings opened at, in milliseconds
     */
    public constructor(
        public readonly rules: InfectionRules,
        public readonly players: number,
        public readonly setup: Readonly<InfectionSetup>,
        public readonly startedAt: number,
    ) {}

    /** The time of the chain reached: it closes what is over, the meetings first */
    public elapse(at: number): void {
        if (this._state().phase !== InfectionPhase.PLAYING) {
            return;
        }
        const end: number = this.startedAt + this.setup.length * 1000;
        this.abandon(this.hall.elapse(Math.min(at, end)), Math.min(at, end));
        if (at >= end) {
            this.end(end, false);
            return;
        }

        this.rooms.elapse(at);
        const visit: CheckVisit | null = this._state().visit;
        if (visit !== null && (isOver(visit.enteredAt, this.rules.checkTime, at)
            || (visit.readAt !== null && isOver(visit.readAt, this.rules.readingTime, at)))) {
            // The other pages did not answer in time: the player keeps its check, but when it asked them for nothing
            this.closeVisit(visit, !visit.asked);
        }
    }

    /** A player asks another one for a contact, both in the hall */
    public ask(from: number, to: number, at: number): Applied {
        this.present(from);
        return this.isMeeting(from) && this.isMeeting(to) ? this.hall.ask(from, to, at) : Applied.IGNORED;
    }

    /** A player withdraws its request */
    public withdraw(player: number): Applied {
        this.present(player);
        return this.hall.withdraw(player);
    }

    /** The player asked refuses the contact */
    public refuse(player: number, id: number, at: number): Applied {
        this.present(player);
        return this.hall.refuse(player, id, at);
    }

    /** The player asked accepts the contact: the pages of both players make it */
    public accept(player: number, id: number, at: number): Applied {
        this.present(player);
        return this.hall.accept(player, id, at);
    }

    /** The page of the player asking gives the new states */
    public conclude(player: number, id: number): Applied {
        return this.hall.conclude(player, id);
    }

    public contactOf(player: number): ContactInProgress | undefined {
        return this.hall.contactOf(player);
    }

    /** The page of the player asked confirms the contact: it is made */
    public confirmContact(player: number, id: number, at: number): ContactInProgress | undefined {
        const contact: ContactInProgress | undefined = this.hall.confirm(player, id);

        if (contact !== undefined) {
            this.tell({ kind: InfectionEventKind.CONTACT, at: at - this.startedAt, first: contact.from, second: contact.to });
            this.healings.apply(contact.from);
            this.healings.apply(contact.to);
        }
        return contact;
    }

    /**
     * A player uses a vaccine, not while it makes a contact, nor in the check room before it read its device: no page tells
     * what it does, not even its own. In a closed room, its page tells it to the players of the room only
     */
    public heal(player: number, at: number): Applied {
        const { phase, visit }: Readonly<GameState> = this._state();

        this.present(player);
        const isReading: boolean = visit?.player === player && visit.readAt === null;
        if (phase !== InfectionPhase.PLAYING || isReading || this.hall.contactOf(player) !== undefined
            || this.rooms.stayOf(player) !== undefined || !this.healings.canHeal(player)) {
            return Applied.IGNORED;
        }

        this.tell({ kind: InfectionEventKind.HEALING, at: at - this.startedAt, player });
        this.healings.heal(player);
        return Applied.APPLIED;
    }

    /**
     * A player enters an isolated room, open with a free place, or goes back to the hall. Not while it makes a contact, nor
     * from the check room
     *
     * @param room null for the hall
     */
    public move(player: number, room: number | null, at: number): Applied {
        const { phase, visit }: Readonly<GameState> = this._state();

        this.present(player);
        if (phase !== InfectionPhase.PLAYING || visit?.player === player || this.hall.contactOf(player) !== undefined) {
            return Applied.IGNORED;
        }
        const applied: Applied = this.rooms.move(player, room, at);
        if (applied === Applied.APPLIED) {
            this.hall.leave(player);
        }
        return applied;
    }

    /**
     * A player closes its isolated room
     *
     * @param seen the players its page sees in it
     * @returns the stay, none when the room stays open
     */
    public closeRoom(player: number, seen: unknown, at: number): Stay | undefined {
        this.present(player);
        const stay: Stay | undefined = this.rooms.close(player, seen, at);

        if (stay !== undefined) {
            this.tell({ kind: InfectionEventKind.STAY, at: at - this.startedAt, stay: stay.id, room: stay.room, players: stay.players });
            stay.players.forEach((other: number) => this.healings.hide(other));
        }
        return stay;
    }

    /**
     * A player enters the check room, free, from the hall: it checks its device a single time in a match. Back after a stay
     * the other pages did not answer in time, it goes on with the same reading, the device as it was: a player who got the
     * answers before the chain would else read its device twice
     */
    public enterCheck(player: number, at: number): Applied {
        const { visit, visitors, checked }: Readonly<GameState> = this._state();

        this.present(player);
        if (!this.isMeeting(player) || visit !== null || checked.includes(player) || this.hall.contactOf(player) !== undefined) {
            return Applied.IGNORED;
        }

        // Out of the hall, it asks for no contact anymore, and nobody asks it for one: it makes none
        this.hall.leave(player);
        const former: number = visitors.indexOf(player);
        if (former !== -1) {
            this.patch({ visit: { id: former, player, enteredAt: at, asked: true, readAt: null } });
            return Applied.APPLIED;
        }
        this.tell({ kind: InfectionEventKind.CHECK, at: at - this.startedAt, player });
        this.patch({ visitors: [...visitors, player], visit: { id: visitors.length, player, enteredAt: at, asked: false, readAt: null } });
        return Applied.APPLIED;
    }

    /** The page of the player in the check room asks the other ones for their answers: once in a stay */
    public askAnswers(player: number, id: number): Applied {
        const visit: CheckVisit | null = this._state().visit;

        if (visit?.player !== player || visit.id !== id || visit.asked) {
            return Applied.IGNORED;
        }
        this.patch({ visit: { ...visit, asked: true } });
        return Applied.APPLIED;
    }

    /**
     * Enough pages answered the player of a stay in the check room: its check is used. The last answer may come once the
     * stay is over: the player reads its device all the same, and is not let in again
     *
     * @param id a stay its player asked the answers of
     */
    public readDevice(id: number, at: number): void {
        const { visit, visitors, checked }: Readonly<GameState> = this._state();
        const player: number = visitors[id];

        if (visit?.id === id && visit.readAt === null) {
            this.patch({ visit: { ...visit, readAt: at }, checked: [...checked, player] });
        } else if (visit?.id !== id && !checked.includes(player)) {
            this.patch({ checked: [...checked, player] });
        }
    }

    /** A player leaving the check room by itself uses its check, read or not */
    public leaveCheck(player: number): Applied {
        const visit: CheckVisit | null = this._state().visit;

        if (visit?.player !== player) {
            return Applied.IGNORED;
        }
        this.closeVisit(visit, true);
        return Applied.APPLIED;
    }

    /**
     * A player agrees to end the match, or changes its mind. The match ends once every one agrees, but the players every one
     * of the others sees away: enough of them agree then to open the draw. A player acting meanwhile is not away
     *
     * @param away the players its page sees away
     */
    public agree(player: number, agreed: boolean, away: ReadonlyArray<number>, at: number): Applied {
        if (this._state().phase !== InfectionPhase.PLAYING) {
            return Applied.IGNORED;
        }

        this.present(player);
        const agreements = new Map(this._state().agreements);
        agreements.delete(player);
        if (agreed) {
            agreements.set(player, away);
        }
        this.patch({ agreements });

        const seenAway = (other: number): boolean => [...agreements.values()].every((names: ReadonlyArray<number>) => names.includes(other));
        if (agreements.size >= thresholdOf(this.players) && this.everyone().every((other: number) => agreements.has(other) || seenAway(other))) {
            this.end(at, true);
        }
        return Applied.APPLIED;
    }

    /** A player acts, in a closed room too: no page sees it away anymore */
    public present(player: number): void {
        const { agreements }: Readonly<GameState> = this._state();

        if ([...agreements.values()].some((away: ReadonlyArray<number>) => away.includes(player))) {
            this.patch({ agreements: new Map([...agreements].map(([other, away]: [number, ReadonlyArray<number>]) =>
                [other, away.filter((name: number) => name !== player)])) });
        }
    }

    /** The match waits for the journal of the player */
    public isDisclosing(player: number): boolean {
        return this._state().phase === InfectionPhase.DISCLOSING && this.awaited().includes(player);
    }

    /** The match waits for the share of the draw of the player */
    public isOpening(player: number): boolean {
        return this._state().phase === InfectionPhase.OPENING && this.awaited().includes(player);
    }

    /** A player disclosed its journal: the draw opens once every one did */
    public disclose(player: number): Applied {
        const { disclosed }: Readonly<GameState> = this._state();

        if (!this.isDisclosing(player)) {
            return Applied.IGNORED;
        }
        this.patch({ disclosed: [...disclosed, player] });
        if (this.awaited().length === 0) {
            this.patch({ phase: InfectionPhase.OPENING });
        }
        return Applied.APPLIED;
    }

    /** A player gave its share of the draw */
    public open(player: number): Applied {
        const { opened }: Readonly<GameState> = this._state();

        if (!this.isOpening(player)) {
            return Applied.IGNORED;
        }
        this.patch({ opened: [...opened, player] });
        return Applied.APPLIED;
    }

    /** The draw is open: the match is played again in the real world, on every page */
    public finish(world: World, { cheaters, unverified, stays, known }: InfectionFindings): void {
        // What the players of a closed room did follows its closing: nobody else touched them meanwhile
        this.patch({
            events: this._state().events.flatMap((event: InfectionEvent): ReadonlyArray<InfectionEvent> =>
                event.kind === InfectionEventKind.STAY ? [event, ...stays.get(event.stay) as ReadonlyArray<InfectionEvent>] : [event]),
        });
        const { states, outcomes }: Replay = replay(this.players, world, this.facts(), known);
        const standings: ReadonlyArray<Standing> = standingsOf(this.setup,
            states.map((state, player: number) => cheaters.includes(player) || unverified.includes(player) ? null : state));
        this.patch({ phase: InfectionPhase.OVER, result: { world, outcomes, standings, cheaters, unverified } });
    }

    /** The time of the phase is over: the journals disclosed are enough to open the draw, too few shares leave it closed */
    public close(): void {
        if (this._state().phase === InfectionPhase.DISCLOSING) {
            this.patch({ phase: InfectionPhase.OPENING });
        } else {
            this.patch({ phase: InfectionPhase.OVER, result: { world: null, outcomes: [], standings: [], cheaters: [], unverified: [] } });
        }
    }

    /** The contacts and the healings, in the order of the chain */
    private facts(): ReadonlyArray<Fact> {
        return this._state().events.flatMap((event: InfectionEvent): ReadonlyArray<Fact> => {
            switch (event.kind) {
                case InfectionEventKind.CONTACT:
                    return [{ kind: FactKind.CONTACT, first: event.first, second: event.second }];
                case InfectionEventKind.HEALING:
                    return [{ kind: FactKind.HEALING, player: event.player }];
                default:
                    return [];
            }
        });
    }

    private everyone(): ReadonlyArray<number> {
        return Array.from({ length: this.players }, (_, player: number) => player);
    }

    /** The player is in the hall, its device known */
    private isMeeting(player: number): boolean {
        const { phase, visit }: Readonly<GameState> = this._state();
        return phase === InfectionPhase.PLAYING && this.everyone().includes(player) && visit?.player !== player
            && this.rooms.places()[player] === null && !this.rooms.unsettled().has(player);
    }

    /** @param used the player checks its device no more */
    private closeVisit({ player }: CheckVisit, used: boolean): void {
        const { checked }: Readonly<GameState> = this._state();
        this.patch({ visit: null, checked: used && !checked.includes(player) ? [...checked, player] : checked });
    }

    private end(at: number, agreed: boolean): void {
        this.everyone().forEach((player: number) => this.abandon(this.hall.leave(player), at));
        this.rooms.clear(at);
        this.tell({ kind: InfectionEventKind.ENDED, at: at - this.startedAt, agreed });
        this.patch({ phase: InfectionPhase.DISCLOSING, visit: null });
    }

    private abandon(contacts: ReadonlyArray<ContactInProgress>, at: number): void {
        contacts.forEach(({ from, to }: ContactInProgress) =>
            this.tell({ kind: InfectionEventKind.ABANDONED, at: at - this.startedAt, first: from, second: to }));
    }

    private tell(event: InfectionEvent): void {
        this.patch({ events: [...this._state().events, event] });
    }

    private patch(changes: Partial<GameState>): void {
        this._state.update((state: Readonly<GameState>) => ({ ...state, ...changes }));
    }
}
