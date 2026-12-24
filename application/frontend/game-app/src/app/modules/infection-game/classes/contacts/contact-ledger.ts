import { ElGamalCipherText } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { ContactInProgress } from '../rules/contact-board';
import { initialStates, World } from '../rules/worlds';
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
}

/** A contact made, whose every step is on the chain: its players read it, and every page once the journals are disclosed */
export interface MadeContact {
    readonly id: number;
    readonly from: number;
    readonly to: number;
    /** The healings of both players since their last contacts, applied before this one */
    readonly healings: readonly [number, number];
    readonly before: VeiledPair;
    readonly accepted: SealedEnvelope;
    readonly concluded: SealedEnvelope;
    readonly after: VeiledPair;
}

/** The veiled states of the players and the contacts which made them, alike on every page: no page reads them */
export class ContactLedger {
    private readonly pending = new Map<number, PendingContact>();
    private readonly _made: MadeContact[] = [];
    private readonly states: ElGamalCipherText[];

    public constructor(public readonly veils: Veils, public readonly worlds: ReadonlyArray<World>, public readonly players: number) {
        this.states = Array.from({ length: players }, (_, player: number) => veils.veil({ states: initialStates(worlds, player), randomness: 0n }));
    }

    /** The contacts made, in the order of the chain */
    public get made(): ReadonlyArray<MadeContact> {
        return this._made;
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

    public conclude(id: number, concluded: SealedEnvelope, after: VeiledPair): void {
        this.pending.set(id, { ...this.pending.get(id) as PendingContact, concluded, after });
    }

    /** A contact concluded, as it is made once confirmed: undefined before */
    public concludedContact({ id, from, to }: ContactInProgress, healings: ReadonlyArray<number>): MadeContact | undefined {
        const { accepted, concluded, after }: Partial<PendingContact> = this.pending.get(id) ?? {};
        return accepted && concluded && after
            && { id, from, to, healings: [healings[from], healings[to]], before: [this.states[from], this.states[to]], accepted, concluded, after };
    }

    /** The contact is confirmed: the states of its players are the new ones */
    public confirm(contact: ContactInProgress, healings: ReadonlyArray<number>): void {
        const made: MadeContact = this.concludedContact(contact, healings) as MadeContact;
        this.pending.delete(made.id);
        this._made.push(made);
        [this.states[made.from], this.states[made.to]] = made.after;
    }
}
