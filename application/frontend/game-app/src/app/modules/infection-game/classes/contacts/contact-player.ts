import { InfectionDraw } from '../draw/infection-draw';
import { DrawPlayer, SealingKeys } from '../draw/draw-player';
import { ContactInProgress } from '../rules/contact-board';
import { initialStates } from '../rules/worlds';
import { ContactLedger, MadeContact, VeiledPair } from './contact-ledger';
import { areOpenings, ContactResult, openContact, readConclusion, writeConclusion } from './contact-openings';
import { envelopeKey, open, receivedKey, seal, SealedEnvelope } from './sealed-envelope';
import { Opening, Veils } from './veils';

/** The messages of a contact its players seal for each other */
export enum ContactSeal {
    ACCEPT = 'accept',
    CONCLUDE = 'conclude',
}

/** What the page of the player asking gives to conclude a contact */
export interface Conclusion {
    readonly seal: SealedEnvelope;
    readonly after: VeiledPair;
}

/** What the envelopes of a contact are made for */
export function contactContext(draw: InfectionDraw, id: number, kind: ContactSeal): string {
    return draw.context('contact', id, kind);
}

/**
 * The part of the local player in the contacts: it knows the opening of its veiled state, the state it is in for each
 * world, never which world is the real one. It follows the contacts it made on the chain, so a page reloaded finds its
 * opening again.
 *
 * A contact tells each player the opening of the other one: each page computes both new states, and checks what the other
 * one gives before the contact counts.
 */
export class ContactPlayer {
    private opening: Opening;
    /** The worlds the player made vaccines in, by partner */
    private readonly paired = new Map<number, ReadonlyArray<boolean>>();
    /** The contacts of the ledger followed so far */
    private followed: number = 0;
    private following: Promise<Opening | undefined> = Promise.resolve(undefined);

    public constructor(
        private readonly ledger: ContactLedger,
        private readonly draw: InfectionDraw,
        private readonly drawPlayer: DrawPlayer,
        private readonly player: number,
    ) {
        this.opening = { states: initialStates(ledger.worlds, player), randomness: 0n };
    }

    /** The opening of the veiled state of the player, undefined when its secrets are lost */
    public currentOpening(): Promise<Opening | undefined> {
        // Asked by a click while the page makes a step by itself: the contacts are followed once each
        const advance = (): Promise<Opening | undefined> => this.advance();
        this.following = this.following.then(advance, advance);
        return this.following;
    }

    /** The player accepts a contact: its opening, for the player asking */
    public async accept(id: number, from: number): Promise<SealedEnvelope | undefined> {
        const opening: Opening | undefined = await this.currentOpening();
        return opening && this.sealFor(from, contactContext(this.draw, id, ContactSeal.ACCEPT), this.veils.write(opening));
    }

    /** The contact the player asked for is accepted: the new states, undefined when the other player gave a wrong opening */
    public async conclude({ id, from, to }: ContactInProgress, healings: ReadonlyArray<number>): Promise<Conclusion | undefined> {
        const accepted: SealedEnvelope | undefined = this.ledger.contact(id)?.accepted;
        const [mine, theirs] = [await this.currentOpening(), accepted && await this.acceptedOpening(id, from, to, accepted)];
        if (mine === undefined || theirs === undefined || !this.veils.isOpening(this.ledger.stateOf(to), theirs)) {
            return undefined;
        }

        const randomness = [Veils.randomness(), Veils.randomness()] as const;
        const { after }: ContactResult = openContact({
            before: [mine, theirs], healings: [healings[from], healings[to]], paired: this.pairedWith(to), randomness,
        });
        const sealed: SealedEnvelope | undefined = await this.sealFor(to, contactContext(this.draw, id, ContactSeal.CONCLUDE),
            writeConclusion(this.veils, mine, randomness));
        return sealed && { seal: sealed, after: [this.veils.veil(after[0]), this.veils.veil(after[1])] };
    }

    /** Whether the new states given by the player asking are the ones the rules give: the contact may count */
    public async checks(contact: ContactInProgress, healings: ReadonlyArray<number>): Promise<boolean> {
        const made: MadeContact | undefined = this.ledger.concludedContact(contact, healings);
        return made !== undefined && await this.currentOpening() !== undefined && await this.follow(made) !== undefined;
    }

    /** The keys of the envelopes the player received, by contact: disclosed in the end, they open the ones of a player gone. Its secrets are not lost */
    public async receivedKeys(): Promise<ReadonlyArray<readonly [number, string]>> {
        const keys: Array<readonly [number, string]> = [];
        for (const { id, from, to, accepted, concluded } of this.ledger.made.filter((contact: MadeContact) => contact.from === this.player || contact.to === this.player)) {
            const [author, envelope, kind] = from === this.player ? [to, accepted, ContactSeal.ACCEPT] as const : [from, concluded, ContactSeal.CONCLUDE] as const;
            keys.push([id, await this.keyFrom(author, contactContext(this.draw, id, kind), envelope) as string]);
        }
        return keys;
    }

    private async advance(): Promise<Opening | undefined> {
        for (; this.followed < this.ledger.made.length; this.followed++) {
            const contact: MadeContact = this.ledger.made[this.followed];
            if (contact.from === this.player || contact.to === this.player) {
                const result: ContactResult | undefined = await this.follow(contact);
                if (result === undefined) {
                    return undefined;
                }
                const isFirst: boolean = contact.from === this.player;
                this.opening = result.after[isFirst ? 0 : 1];
                this.paired.set(isFirst ? contact.to : contact.from, result.paired);
            }
        }
        return this.opening;
    }

    private get veils(): Veils {
        return this.ledger.veils;
    }

    private pairedWith(player: number): ReadonlyArray<boolean> {
        return this.paired.get(player) ?? this.ledger.worlds.map(() => false);
    }

    /** What a contact of the player did, from the envelopes of both players: undefined when one is wrong, or can not be read */
    private async follow(contact: MadeContact): Promise<ContactResult | undefined> {
        const { id, from, to, healings, before, accepted, concluded, after }: MadeContact = contact;
        const conclusion = readConclusion(this.veils, await this.read(from, to, contactContext(this.draw, id, ContactSeal.CONCLUDE), concluded));
        const second: Opening | undefined = await this.acceptedOpening(id, from, to, accepted);
        if (conclusion === undefined || second === undefined) {
            return undefined;
        }

        const openings = [conclusion.opening, second] as const;
        const paired: ReadonlyArray<boolean> = this.pairedWith(from === this.player ? to : from);
        const result: ContactResult = openContact({ before: openings, healings, paired, randomness: conclusion.randomness });
        return areOpenings(this.veils, before, openings) && areOpenings(this.veils, after, result.after) ? result : undefined;
    }

    /** The opening of the player asked, given as it accepted */
    private async acceptedOpening(id: number, from: number, to: number, accepted: SealedEnvelope): Promise<Opening | undefined> {
        return this.veils.read(await this.read(to, from, contactContext(this.draw, id, ContactSeal.ACCEPT), accepted));
    }

    private async sealFor(player: number, context: string, text: string): Promise<SealedEnvelope | undefined> {
        const keys: SealingKeys | undefined = await this.drawPlayer.sealingKeys(player);
        return keys && await seal(keys.journal, context, this.player, [{ player, pairKey: keys.pairKey }], text);
    }

    /** The text a player sealed for another one, the local player being one of them */
    private async read(author: number, recipient: number, context: string, envelope: SealedEnvelope): Promise<string | undefined> {
        if (author !== this.player) {
            const received: string | undefined = await this.keyFrom(author, context, envelope);
            return received === undefined ? undefined : open(received, context, envelope);
        }
        const keys: SealingKeys | undefined = await this.drawPlayer.sealingKeys(recipient);
        return keys && open(await envelopeKey(keys.journal, context, envelope.nonce), context, envelope);
    }

    /** The key of an envelope another player sealed for the local one */
    private async keyFrom(author: number, context: string, envelope: SealedEnvelope): Promise<string | undefined> {
        const keys: SealingKeys | undefined = await this.drawPlayer.sealingKeys(author);
        return keys && receivedKey(context, author, { player: this.player, pairKey: keys.pairKey }, 0, envelope);
    }
}
