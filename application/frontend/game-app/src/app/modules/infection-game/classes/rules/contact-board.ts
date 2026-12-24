import { computed, Signal, signal } from '@angular/core';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { InfectionRules } from './infection-rules';

/** A contact a player asked another one for. The times are the ones of the chain, in milliseconds */
export interface ContactRequest {
    /** The rank of the contact among the ones asked on the board, alike on every page */
    readonly id: number;
    readonly from: number;
    readonly to: number;
    readonly askedAt: number;
}

/** A contact accepted: the pages of its two players make it, without them */
export interface ContactInProgress extends ContactRequest {
    readonly acceptedAt: number;
    /** The page of the player asking gave the new states: the one of the other player checks them */
    readonly concluded: boolean;
}

/** A contact accepted which was not made: neither device changed */
export interface AbandonedContact extends ContactInProgress {
    /** The player whose page did not answer, none when one of them left meanwhile */
    readonly late: number | null;
}

interface Refusal {
    readonly from: number;
    readonly to: number;
    readonly at: number;
}

interface BoardState {
    readonly asked: number;
    readonly requests: ReadonlyArray<ContactRequest>;
    readonly inProgress: ReadonlyArray<ContactInProgress>;
    readonly refusals: ReadonlyArray<Refusal>;
}

/** Whether the time is over, on the time of the chain: a block right at the end is late */
export function isOver(since: number, seconds: number, at: number): boolean {
    return at - since >= seconds * 1000;
}

/**
 * The contacts asked, accepted and made in a place: the hall, for every page. A player asks for a single contact at a
 * time, and makes a single one. Once accepted, the pages make the contact by themselves: the one of the player asking
 * gives the new states, the one of the other player confirms them. It counts from its confirmation, else it is void.
 *
 * Every move applies in the order of the chain. One against these rules crossed another one on its way: it is ignored,
 * never reported.
 */
export class ContactBoard {
    private readonly _state = signal<Readonly<BoardState>>({ asked: 0, requests: [], inProgress: [], refusals: [] });
    /** The contacts waiting for their answer */
    public readonly requests: Signal<ReadonlyArray<ContactRequest>> = computed(() => this._state().requests);
    /** The contacts accepted, which the pages make */
    public readonly inProgress: Signal<ReadonlyArray<ContactInProgress>> = computed(() => this._state().inProgress);

    public constructor(private readonly rules: InfectionRules) {}

    /** The contact a player makes, none most of the time */
    public contactOf(player: number): ContactInProgress | undefined {
        return this._state().inProgress.find(({ from, to }: ContactInProgress) => from === player || to === player);
    }

    /**
     * A player asks for a contact, its former request withdrawn. Refused by the same player, it waits before asking again.
     * A request sent again changes nothing: an answer on its way still names it
     */
    public ask(from: number, to: number, at: number): Applied {
        const state: Readonly<BoardState> = this._state();
        const refused: boolean = state.refusals.some((refusal: Refusal) =>
            refusal.from === from && refusal.to === to && !isOver(refusal.at, this.rules.refusalTime, at));
        const asking: boolean = state.requests.some((request: ContactRequest) => request.from === from && request.to === to);

        if (from === to || refused || asking || this.contactOf(from) !== undefined) {
            return Applied.IGNORED;
        }
        this._state.set({
            ...state,
            asked: state.asked + 1,
            requests: [...withoutRequestOf(state.requests, from), { id: state.asked, from, to, askedAt: at }],
        });
        return Applied.APPLIED;
    }

    /** A player withdraws its request */
    public withdraw(from: number): Applied {
        const state: Readonly<BoardState> = this._state();
        const requests: ReadonlyArray<ContactRequest> = withoutRequestOf(state.requests, from);

        if (requests.length === state.requests.length) {
            return Applied.IGNORED;
        }
        this._state.set({ ...state, requests });
        return Applied.APPLIED;
    }

    /** The player asked refuses */
    public refuse(player: number, id: number, at: number): Applied {
        const request: ContactRequest | undefined = this.requestTo(player, id);

        if (request === undefined) {
            return Applied.IGNORED;
        }
        this._state.update((state: Readonly<BoardState>) => ({
            ...state,
            requests: withoutRequestOf(state.requests, request.from),
            refusals: [...state.refusals, { from: request.from, to: player, at }],
        }));
        return Applied.APPLIED;
    }

    /** The player asked accepts, its own request withdrawn: neither player makes another contact meanwhile */
    public accept(player: number, id: number, at: number): Applied {
        const request: ContactRequest | undefined = this.requestTo(player, id);

        if (request === undefined || this.contactOf(player) !== undefined || this.contactOf(request.from) !== undefined) {
            return Applied.IGNORED;
        }
        this._state.update((state: Readonly<BoardState>) => ({
            ...state,
            requests: withoutRequestOf(withoutRequestOf(state.requests, request.from), player),
            inProgress: [...state.inProgress, { ...request, acceptedAt: at, concluded: false }],
        }));
        return Applied.APPLIED;
    }

    /** The page of the player asking gives the new states: the first ones count */
    public conclude(player: number, id: number): Applied {
        const contact: ContactInProgress | undefined = this._state().inProgress
            .find((other: ContactInProgress) => other.id === id && other.from === player && !other.concluded);

        if (contact === undefined) {
            return Applied.IGNORED;
        }
        this._state.update((state: Readonly<BoardState>) => ({
            ...state,
            inProgress: state.inProgress.map((other: ContactInProgress) => other.id === id ? { ...other, concluded: true } : other),
        }));
        return Applied.APPLIED;
    }

    /**
     * The page of the player asked checked the new states: the contact is made
     *
     * @returns the contact, none when there was none to confirm
     */
    public confirm(player: number, id: number): ContactInProgress | undefined {
        const contact: ContactInProgress | undefined = this._state().inProgress
            .find((other: ContactInProgress) => other.id === id && other.to === player && other.concluded);

        if (contact !== undefined) {
            this.drop([contact]);
        }
        return contact;
    }

    /**
     * A player leaves the place: its requests, and the ones made to it, are void
     *
     * @returns the contact it was making
     */
    public leave(player: number): ReadonlyArray<AbandonedContact> {
        const abandoned: ReadonlyArray<ContactInProgress> = this._state().inProgress
            .filter(({ from, to }: ContactInProgress) => from === player || to === player);

        this.drop(abandoned);
        this._state.update((state: Readonly<BoardState>) => ({
            ...state,
            requests: state.requests.filter(({ from, to }: ContactRequest) => from !== player && to !== player),
        }));
        return abandoned.map((contact: ContactInProgress) => ({ ...contact, late: null }));
    }

    /**
     * The time goes on: the requests without an answer are void, and the contacts not made in time
     *
     * @returns the contacts abandoned
     */
    public elapse(at: number): ReadonlyArray<AbandonedContact> {
        const abandoned: ReadonlyArray<ContactInProgress> = this._state().inProgress
            .filter(({ acceptedAt }: ContactInProgress) => isOver(acceptedAt, this.rules.contactTime, at));

        this.drop(abandoned);
        if (this._state().requests.some(({ askedAt }: ContactRequest) => isOver(askedAt, this.rules.askTime, at))) {
            this._state.update((state: Readonly<BoardState>) => ({
                ...state,
                requests: state.requests.filter(({ askedAt }: ContactRequest) => !isOver(askedAt, this.rules.askTime, at)),
            }));
        }
        return abandoned.map((contact: ContactInProgress) => ({ ...contact, late: contact.concluded ? contact.to : contact.from }));
    }

    private requestTo(player: number, id: number): ContactRequest | undefined {
        return this._state().requests.find((request: ContactRequest) => request.id === id && request.to === player);
    }

    private drop(contacts: ReadonlyArray<ContactInProgress>): void {
        if (contacts.length > 0) {
            this._state.update((state: Readonly<BoardState>) => ({
                ...state,
                inProgress: state.inProgress.filter((contact: ContactInProgress) => !contacts.includes(contact)),
            }));
        }
    }
}

function withoutRequestOf(requests: ReadonlyArray<ContactRequest>, player: number): ReadonlyArray<ContactRequest> {
    return requests.filter(({ from }: ContactRequest) => from !== player);
}
