import { ContactLedger, MadeContact } from '../contacts/contact-ledger';
import { areOpenings, ContactResult, openContact, readConclusion } from '../contacts/contact-openings';
import { contactContext, ContactSeal } from '../contacts/contact-player';
import { envelopeKey, isKeyOf, open, SealedEnvelope } from '../contacts/sealed-envelope';
import { InfectionDraw } from '../draw/infection-draw';

/** What a player discloses once the meetings are over */
export interface Disclosure {
    /** The secret of its envelopes */
    readonly journal: string;
    /** The keys of the envelopes it received, by contact: they open the ones of a player gone */
    readonly keys: ReadonlyMap<number, string>;
}

/** What the audit of the contacts tells of the players */
export interface Audit {
    /** The players who signed a contact the rules do not give, each one with the first of its contacts */
    readonly forgers: ReadonlyMap<number, MadeContact>;
    /** The players of a contact neither of them disclosed: nobody can tell whether it is right */
    readonly unverified: ReadonlySet<number>;
}

/** An envelope of a contact, its author and its recipient */
interface ContactEnvelope {
    readonly kind: ContactSeal;
    readonly author: number;
    readonly recipient: number;
    readonly envelope: SealedEnvelope;
}

/** The contacts of two players, whoever asked */
function pairOf({ from, to }: MadeContact): string {
    return [Math.min(from, to), Math.max(from, to)].join('-');
}

/**
 * Checks every contact of a match, its envelopes opened: each one starts from the states it says, and gives the ones of the
 * rules. An honest page never signs another one: a contact against the rules names both of its players, accomplices.
 * An envelope its author does not open names it, then its recipient opens it: an honest one always holds the key.
 */
export class ContactAudit {
    private readonly forgers = new Map<number, MadeContact>();
    private readonly unverified = new Set<number>();
    /** The worlds each pair made its vaccines in */
    private readonly paired = new Map<string, ReadonlyArray<boolean>>();
    /** The pairs with a contact nobody opened: their next ones can not be judged */
    private readonly unknown = new Set<string>();

    public constructor(
        private readonly draw: InfectionDraw,
        private readonly ledger: ContactLedger,
        private readonly disclosures: ReadonlyMap<number, Disclosure>,
    ) {}

    public async run(): Promise<Audit> {
        for (const contact of this.ledger.made.filter((made: MadeContact) => !this.unknown.has(pairOf(made)))) {
            await this.check(contact);
            await this.draw.options.pause();
        }
        return { forgers: this.forgers, unverified: this.unverified };
    }

    private async check(contact: MadeContact): Promise<void> {
        const { from, to, healings, before, accepted, concluded, after }: MadeContact = contact;
        const pair: string = pairOf(contact);
        const { veils, worlds } = this.ledger;
        const acceptedKey: string | undefined = await this.keyOf(contact, { kind: ContactSeal.ACCEPT, author: to, recipient: from, envelope: accepted });
        const concludedKey: string | undefined = await this.keyOf(contact, { kind: ContactSeal.CONCLUDE, author: from, recipient: to, envelope: concluded });
        if (acceptedKey === undefined || concludedKey === undefined) {
            this.unknown.add(pair);
            return;
        }

        const second = veils.read(await open(acceptedKey, contactContext(this.draw, contact.id, ContactSeal.ACCEPT), accepted));
        const conclusion = readConclusion(veils, await open(concludedKey, contactContext(this.draw, contact.id, ContactSeal.CONCLUDE), concluded));
        const openings = second && conclusion && [conclusion.opening, second] as const;
        const result: ContactResult | undefined = openings && openContact({
            before: openings, healings, paired: this.paired.get(pair) ?? worlds.map(() => false), randomness: conclusion.randomness,
        });
        if (openings && result && areOpenings(veils, before, openings) && areOpenings(veils, after, result.after)) {
            this.paired.set(pair, result.paired);
            return;
        }
        this.unknown.add(pair);
        this.forged(from, contact);
        this.forged(to, contact);
    }

    /** The key of an envelope: from its author, else from its recipient, the author gone or named for a wrong one */
    private async keyOf(contact: MadeContact, { kind, author, recipient, envelope }: ContactEnvelope): Promise<string | undefined> {
        const [own, other]: ReadonlyArray<Disclosure | undefined> = [this.disclosures.get(author), this.disclosures.get(recipient)];
        if (own !== undefined) {
            const key: string = await envelopeKey(own.journal, contactContext(this.draw, contact.id, kind), envelope.nonce);
            if (await isKeyOf(key, envelope)) {
                return key;
            }
            this.forged(author, contact);
        } else if (other === undefined) {
            this.unverified.add(author).add(recipient);
        }

        const received: string | undefined = other?.keys.get(contact.id);
        if (received !== undefined && await isKeyOf(received, envelope)) {
            return received;
        }
        if (other !== undefined) {
            this.forged(recipient, contact);
        }
        return undefined;
    }

    private forged(player: number, contact: MadeContact): void {
        if (!this.forgers.has(player)) {
            this.forgers.set(player, contact);
        }
    }
}
