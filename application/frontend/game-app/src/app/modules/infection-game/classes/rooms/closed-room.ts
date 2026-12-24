import { computed, Signal, signal } from '@angular/core';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { ContactLedger } from '../contacts/contact-ledger';
import { CONTACT_TYPES, ContactMove, ContactMoves, Outcome } from '../contacts/contact-moves';
import { ContactBoard, ContactInProgress } from '../rules/contact-board';
import { HealingCounts } from '../rules/healing-counts';
import { InfectionEvent, InfectionEventKind } from '../rules/infection-game-state';
import { InfectionRules } from '../rules/infection-rules';
import { Stay } from '../rules/isolated-rooms';
import { MeetingPlace } from '../rules/meeting-place';

/** What a room starts from as it closes */
export interface ClosingRoom {
    readonly stay: Stay;
    readonly rules: InfectionRules;
    /** The time of the chain the match started at */
    readonly startedAt: number;
    readonly cipher: ExponentialElGamal;
    readonly ledger: ContactLedger;
    readonly healings: HealingCounts;
}

/** A move as it is sealed: every envelope of a room as long as the other ones, which tells nothing of what it holds */
const MOVE_LENGTH: number = 2900;

/** The text of a move, for the players of the room */
export function writeMove({ type, payload }: ContactMove): string {
    return JSON.stringify({ type, payload }).padEnd(MOVE_LENGTH);
}

function readMove(text: string): ContactMove | undefined {
    try {
        const { type, payload } = JSON.parse(text) as Partial<ContactMove>;
        return (CONTACT_TYPES as ReadonlyArray<unknown>).includes(type) && typeof payload === 'object' && payload !== null ? { type, payload } as ContactMove : undefined;
    } catch {
        return undefined;
    }
}

/**
 * A closed room, as the pages opening its envelopes play it: the contacts and the healings of its players, by the rules of
 * the hall. Alike on every page opening the same envelopes, whenever it does: the times are the ones of the chain. An
 * envelope a page can not open stops it there: what comes after may depend on it
 */
export class ClosedRoom implements MeetingPlace {
    public readonly stay: Stay = this.start.stay;
    public readonly board: ContactBoard = new ContactBoard(this.start.rules);
    public readonly healings: HealingCounts = this.start.healings.copy();
    public readonly moves: ContactMoves = new ContactMoves(this, this.start.ledger, this.start.cipher);

    private readonly _events = signal<ReadonlyArray<InfectionEvent>>([]);
    public readonly events: Signal<ReadonlyArray<InfectionEvent>> = this._events.asReadonly();
    private readonly _stoppedAt = signal<number | null>(null);
    /** The rank of the envelope the page can not open, none so far */
    public readonly stoppedAt: Signal<number | null> = this._stoppedAt.asReadonly();
    /** Every envelope opened so far */
    public readonly readable: Signal<boolean> = computed((): boolean => this._stoppedAt() === null);
    private played: number = 0;
    /** The players who sealed something after an envelope the page can not open: they may have opened it */
    public readonly beyond = new Set<number>();

    public constructor(private readonly start: ClosingRoom) {}

    /**
     * An envelope of the room, in the order of the chain
     *
     * @param text what it holds, undefined when the page can not open it
     */
    public play(player: number, text: string | undefined, message: AppMessage, at: number): Outcome {
        if (!this.readable()) {
            this.beyond.add(player);
            return Applied.IGNORED;
        }
        if (text === undefined) {
            this._stoppedAt.set(this.played);
            return CheatReason.INVALID_MESSAGE;
        }
        this.played++;
        this.elapse(at);
        const move: ContactMove | undefined = readMove(text);
        return move === undefined ? CheatReason.INVALID_MESSAGE : this.moves.apply(player, move, message, at);
    }

    /** The time of the chain goes on: the requests without answer are void, and the contacts not made */
    public elapse(at: number): void {
        this.abandon(this.board.elapse(at), at);
    }

    public contactOf(player: number): ContactInProgress | undefined {
        return this.board.contactOf(player);
    }

    public ask(from: number, to: number, at: number): Applied {
        return this.stay.players.includes(to) ? this.board.ask(from, to, at) : Applied.IGNORED;
    }

    public withdraw(player: number): Applied {
        return this.board.withdraw(player);
    }

    public refuse(player: number, id: number, at: number): Applied {
        return this.board.refuse(player, id, at);
    }

    public accept(player: number, id: number, at: number): Applied {
        return this.board.accept(player, id, at);
    }

    public conclude(player: number, id: number): Applied {
        return this.board.conclude(player, id);
    }

    public confirmContact(player: number, id: number, at: number): ContactInProgress | undefined {
        const contact: ContactInProgress | undefined = this.board.confirm(player, id);

        if (contact !== undefined) {
            this.tell({ kind: InfectionEventKind.CONTACT, at: at - this.start.startedAt, first: contact.from, second: contact.to });
            this.healings.apply(contact.from);
            this.healings.apply(contact.to);
        }
        return contact;
    }

    public heal(player: number, at: number): Applied {
        if (this.board.contactOf(player) !== undefined || !this.healings.canHeal(player)) {
            return Applied.IGNORED;
        }
        this.tell({ kind: InfectionEventKind.HEALING, at: at - this.start.startedAt, player });
        this.healings.heal(player);
        return Applied.APPLIED;
    }

    private abandon(contacts: ReadonlyArray<ContactInProgress>, at: number): void {
        contacts.forEach(({ from, to }: ContactInProgress) =>
            this.tell({ kind: InfectionEventKind.ABANDONED, at: at - this.start.startedAt, first: from, second: to }));
    }

    private tell(event: InfectionEvent): void {
        this._events.update((events: ReadonlyArray<InfectionEvent>) => [...events, event]);
    }
}
