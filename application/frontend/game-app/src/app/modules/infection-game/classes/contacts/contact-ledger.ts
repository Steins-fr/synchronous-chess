import { ElGamalCipherText } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { ContactInProgress } from '../rules/contact-board';
import { initialStates, World } from '../rules/worlds';
import type { StayRecord } from '../rooms/stay-record';
import { SealedEnvelope } from './sealed-envelope';
import { Veils } from './veils';

/** The veiled states of two players: the one asking for the contact, then the other one */
export type VeiledPair = readonly [ElGamalCipherText, ElGamalCipherText];

/** A contact accepted, as its messages told it so far */
interface PendingContact {
    /** The opening of the player asked, for the one asking */
    readonly accepted: SealedEnvelope;
    /** The opening of the player asking and the randomness of the new states, for the other one, then the new states */
    readonly concluded?: SealedEnvelope;
    readonly after?: VeiledPair;
    readonly signed?: AppMessage;
}

/** A contact made, whose every step is on the chain: its players read it, and every page once the journals are disclosed */
export interface MadeContact {
    /** The stay it was made in, none in the hall, and its rank among the contacts asked there */
    readonly stay: number | null;
    readonly id: number;
    readonly from: number;
    readonly to: number;
    readonly before: VeiledPair;
    readonly accepted: SealedEnvelope;
    readonly concluded: SealedEnvelope;
    readonly after: VeiledPair;
    /** The messages its players signed it with, the one of the player asking first */
    readonly signed: readonly [AppMessage, AppMessage];
}

/** The device of a player out of a closed room, veiled again: what it did in the room shows no more */
export interface Publication {
    readonly player: number;
    readonly record: StayRecord;
    readonly state: ElGamalCipherText;
    /** What veils it again, for the other players of the room */
    readonly seal: SealedEnvelope;
    readonly message: AppMessage;
    /** The player who vouched for it, none when its page opened the stay to everyone */
    readonly vouch: { readonly player: number; readonly message: AppMessage } | null;
}

export enum StepKind {
    CONTACT = 'contact',
    HEALING = 'healing',
    /** A player entered the check room, to read its device as it is then */
    CHECK = 'check',
    /** A room closed: what its players do in it follows */
    STAY = 'stay',
    PUBLICATION = 'publication',
}

/** What changes a device, or reads it */
export type LedgerStep =
    | { readonly kind: StepKind.CONTACT; readonly contact: MadeContact }
    | { readonly kind: StepKind.HEALING; readonly player: number }
    | { readonly kind: StepKind.CHECK; readonly player: number; readonly visit: number }
    | { readonly kind: StepKind.STAY; readonly record: StayRecord }
    | { readonly kind: StepKind.PUBLICATION; readonly publication: Publication };

/**
 * The veiled states of the players in a place, the hall or a closed room, and the steps which made them, in the order of
 * the chain: no page reads them. The ones of the hall are alike on every page, the ones of a room for its players only
 */
export class ContactLedger {
    private readonly pending = new Map<number, PendingContact>();
    private readonly _steps: LedgerStep[] = [];

    private constructor(
        public readonly veils: Veils,
        public readonly worlds: ReadonlyArray<World>,
        private readonly states: ElGamalCipherText[],
        /** The stay in a closed room, none for the hall */
        public readonly stay: number | null,
    ) {}

    public static hall(veils: Veils, worlds: ReadonlyArray<World>, players: number): ContactLedger {
        return new ContactLedger(veils, worlds,
            Array.from({ length: players }, (_, player: number) => veils.veil({ states: initialStates(worlds, player), randomness: 0n })), null);
    }

    /** The ledger of a room closing now, from the states of its players then */
    public closing(stay: number): () => ContactLedger {
        const states: ReadonlyArray<ElGamalCipherText> = [...this.states];
        return () => new ContactLedger(this.veils, this.worlds, [...states], stay);
    }

    public get players(): number {
        return this.states.length;
    }

    public get steps(): ReadonlyArray<LedgerStep> {
        return this._steps;
    }

    /** The veiled state of a player, its healings since its last contact not applied */
    public stateOf(player: number): ElGamalCipherText {
        return this.states[player];
    }

    /** The messages of a contact accepted, not made yet */
    public contact(id: number): PendingContact | undefined {
        return this.pending.get(id);
    }

    public accept(id: number, accepted: SealedEnvelope): void {
        this.pending.set(id, { accepted });
    }

    public conclude(id: number, concluded: SealedEnvelope, after: VeiledPair, signed: AppMessage): void {
        this.pending.set(id, { ...this.pending.get(id) as PendingContact, concluded, after, signed });
    }

    /** A contact concluded, as its confirmation makes it: undefined before */
    public concludedContact({ id, from, to }: ContactInProgress): Omit<MadeContact, 'signed'> | undefined {
        const { accepted, concluded, after }: Partial<PendingContact> = this.pending.get(id) ?? {};
        return accepted && concluded && after && { stay: this.stay, id, from, to, before: [this.states[from], this.states[to]], accepted, concluded, after };
    }

    /** The contact is confirmed: the states of its players are the new ones */
    public confirm(contact: ContactInProgress, message: AppMessage): void {
        const signed = [this.pending.get(contact.id)?.signed as AppMessage, message] as const;
        const made: MadeContact = { ...this.concludedContact(contact) as MadeContact, signed };
        this.pending.delete(made.id);
        this._steps.push({ kind: StepKind.CONTACT, contact: made });
        [this.states[made.from], this.states[made.to]] = made.after;
    }

    /** Every page knows the device of a player out of a closed room */
    public publish(publication: Publication): void {
        this._steps.push({ kind: StepKind.PUBLICATION, publication });
        this.states[publication.player] = publication.state;
    }

    /** What changes no veiled state */
    public tell(step: Exclude<LedgerStep, { kind: StepKind.CONTACT | StepKind.PUBLICATION }>): void {
        this._steps.push(step);
    }
}
