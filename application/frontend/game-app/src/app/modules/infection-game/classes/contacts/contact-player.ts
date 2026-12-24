import { ElGamalCipherText } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { InfectionDraw } from '../draw/infection-draw';
import { ContactInProgress } from '../rules/contact-board';
import { initialStates } from '../rules/worlds';
import type { StayRecord } from '../rooms/stay-record';
import { ContactLedger, LedgerStep, MadeContact, Publication, StepKind, VeiledPair } from './contact-ledger';
import { ContactMoves } from './contact-moves';
import { areOpenings, ContactResult, openContact, readConclusion, writeConclusion } from './contact-openings';
import { Letter, PlayerEnvelopes } from './player-envelopes';
import { SealedEnvelope } from './sealed-envelope';
import { Opening, Veils } from './veils';

/** What the page of the player asking gives to conclude a contact */
export interface Conclusion {
    readonly seal: SealedEnvelope;
    readonly after: VeiledPair;
}

/** The device of the local player, veiled again */
export interface VeiledAgain {
    readonly state: ElGamalCipherText;
    readonly seal: SealedEnvelope;
}

/** A contact as its players sealed it, made or about to be */
type SealedContact = Pick<MadeContact, 'stay' | 'id' | 'from' | 'to' | 'accepted' | 'concluded'>;

/** What a contact did, with the openings of its players before it */
interface FollowedContact extends ContactResult {
    readonly before: readonly [Opening, Opening];
}

function contactContext(draw: InfectionDraw, stay: number | null, id: number, step: 'accept' | 'conclude'): string {
    return draw.context('contact', stay ?? 'hall', id, step);
}

/** The envelope of the player asked, in a contact: its opening, for the player asking */
export function acceptedLetter(draw: InfectionDraw, { stay, id, from, to, accepted }: Omit<SealedContact, 'concluded'>): Letter {
    return { context: contactContext(draw, stay, id, 'accept'), author: to, recipients: [from], envelope: accepted };
}

/** The one of the player asking: its opening and the randomness of the new states, for the other player */
export function concludedLetter(draw: InfectionDraw, { stay, id, from, to, concluded }: SealedContact): Letter {
    return { context: contactContext(draw, stay, id, 'conclude'), author: from, recipients: [to], envelope: concluded };
}

/**
 * The part of the local player in the contacts: it knows the opening of its veiled state, the state it is in for each
 * world, never which world is the real one. It follows what it did on the chain, in the hall and in the closed rooms, so
 * a page reloaded finds its opening again.
 *
 * A contact tells each player the opening of the other one: each page computes both new states, and checks what the other
 * one gives before the contact counts.
 */
export class ContactPlayer {
    private opening: Opening;
    /** The worlds the player made vaccines in, by partner */
    private readonly paired = new Map<number, ReadonlyArray<boolean>>();
    /** The vaccines used since the last contact as the player entered the check room, by stay in it */
    private readonly checkedWith = new Map<number, number>();
    /** The steps of the player followed so far */
    private followed: number = 0;
    private following: Promise<Opening | undefined> = Promise.resolve(undefined);

    /** @param hall the ledger of the hall, which leads to the ones of the closed rooms */
    public constructor(private readonly hall: ContactLedger, private readonly draw: InfectionDraw, private readonly envelopes: PlayerEnvelopes) {
        this.opening = { states: initialStates(hall.worlds, envelopes.player), randomness: 0n, healings: 0 };
    }

    /** The opening of the veiled state of the player, undefined when its secrets are lost */
    public currentOpening(): Promise<Opening | undefined> {
        // Asked by a click while the page makes a step by itself: the steps are followed once each
        const advance = (): Promise<Opening | undefined> => this.advance();
        this.following = this.following.then(advance, advance);
        return this.following;
    }

    /** The player accepts a contact: its opening, for the player asking */
    public async accept(id: number, from: number, { ledger }: ContactMoves): Promise<SealedEnvelope | undefined> {
        const opening: Opening | undefined = await this.currentOpening();
        return opening && this.envelopes.seal(contactContext(this.draw, ledger.stay, id, 'accept'), [from], this.veils.write(opening));
    }

    /**
     * The contact the player asked for is accepted: the new states, undefined when the other player gave a wrong opening,
     * or healings it can not have
     */
    public async conclude({ id, from, to }: ContactInProgress, { ledger, place }: ContactMoves): Promise<Conclusion | undefined> {
        const accepted: SealedEnvelope | undefined = ledger.contact(id)?.accepted;
        const [mine, theirs] = [await this.currentOpening(), accepted && await this.acceptedOpening({ stay: ledger.stay, id, from, to, accepted })];
        if (mine === undefined || theirs === undefined || !this.veils.isOpening(ledger.stateOf(to), theirs) || !place.healings.mayBe(to, theirs.healings)) {
            return undefined;
        }

        const randomness = [Veils.randomness(), Veils.randomness()] as const;
        const { after }: ContactResult = openContact({ before: [mine, theirs], paired: this.pairedWith(to), randomness });
        const sealed: SealedEnvelope | undefined = await this.envelopes.seal(contactContext(this.draw, ledger.stay, id, 'conclude'), [to],
            writeConclusion(this.veils, mine, randomness));
        return sealed && { seal: sealed, after: [this.veils.veil(after[0]), this.veils.veil(after[1])] };
    }

    /**
     * Whether the new states given by the player asking are the ones the rules give: the contact may count. Not from the
     * opening the player gave before a vaccine it used, the chain having ordered it first
     */
    public async checks(contact: ContactInProgress, { ledger, place }: ContactMoves): Promise<boolean> {
        const concluded: Omit<MadeContact, 'signed'> | undefined = ledger.concludedContact(contact);
        const mine: Opening | undefined = await this.currentOpening();
        const followed: FollowedContact | undefined = concluded && mine && await this.follow(concluded);
        return followed !== undefined && place.healings.mayBe(contact.from, followed.before[0].healings) && followed.before[1].healings === mine?.healings;
    }

    /** The device of the player out of a closed room, veiled again for the players it touches next */
    public async veilAgain(record: StayRecord): Promise<VeiledAgain | undefined> {
        const opening: Opening | undefined = await this.currentOpening();
        const randomness: bigint = Veils.randomness();
        const sealed: SealedEnvelope | undefined = opening && await this.envelopes.seal(record.publicationContext, record.othersThan(this.envelopes.player),
            Veils.shift(opening.randomness, randomness));
        return opening && sealed && { seal: sealed, state: this.veils.veil({ states: opening.states, randomness }) };
    }

    /** The vaccines the player used since its last contact, as it entered the check room */
    public async healingsAt(visit: number): Promise<number> {
        await this.currentOpening();
        return this.checkedWith.get(visit) as number;
    }

    private async advance(): Promise<Opening | undefined> {
        const steps: ReadonlyArray<LedgerStep> = this.steps();
        for (; this.followed < steps.length; this.followed++) {
            const opening: Opening | undefined = await this.apply(steps[this.followed]);
            if (opening === undefined) {
                return undefined;
            }
            this.opening = opening;
        }
        return this.opening;
    }

    /** The steps of the player, the ones in the closed rooms included: it does nothing out of a room meanwhile */
    private steps(): ReadonlyArray<LedgerStep> {
        return this.hall.steps
            .flatMap((step: LedgerStep) => step.kind === StepKind.STAY ? step.record.room?.moves.ledger.steps ?? [] : [step])
            .filter((step: LedgerStep) => {
                switch (step.kind) {
                    case StepKind.CONTACT:
                        return this.isMine(step.contact);
                    case StepKind.PUBLICATION:
                        return step.publication.player === this.envelopes.player;
                    default:
                        return (step as { readonly player: number }).player === this.envelopes.player;
                }
            });
    }

    /** The opening of the player after one of its steps */
    private async apply(step: LedgerStep): Promise<Opening | undefined> {
        switch (step.kind) {
            case StepKind.CONTACT: {
                const isFirst: boolean = step.contact.from === this.envelopes.player;
                const followed: FollowedContact | undefined = await this.follow(step.contact);
                if (followed !== undefined) {
                    this.paired.set(isFirst ? step.contact.to : step.contact.from, followed.paired);
                }
                return followed?.after[isFirst ? 0 : 1];
            }
            case StepKind.HEALING:
                return { ...this.opening, healings: Math.min(this.opening.healings + 1, this.hall.players - 1) };
            case StepKind.PUBLICATION: {
                const { record }: Publication = step.publication;
                const shift: string | undefined = await this.envelopes.open(record.publicationLetter(step.publication));
                return shift === undefined ? undefined : { ...this.opening, randomness: Veils.shifted(this.opening.randomness, shift) };
            }
            default:
                this.checkedWith.set((step as { readonly visit: number }).visit, this.opening.healings);
                return this.opening;
        }
    }

    private get veils(): Veils {
        return this.hall.veils;
    }

    private isMine({ from, to }: MadeContact): boolean {
        return from === this.envelopes.player || to === this.envelopes.player;
    }

    private pairedWith(player: number): ReadonlyArray<boolean> {
        return this.paired.get(player) ?? this.hall.worlds.map(() => false);
    }

    /** What a contact of the player did, from the envelopes of both players: undefined when one is wrong, or can not be read */
    private async follow(contact: Omit<MadeContact, 'signed'>): Promise<FollowedContact | undefined> {
        const { from, to, before, after }: Omit<MadeContact, 'signed'> = contact;
        const conclusion = readConclusion(this.veils, await this.envelopes.open(concludedLetter(this.draw, contact)));
        const second: Opening | undefined = await this.acceptedOpening(contact);
        if (conclusion === undefined || second === undefined) {
            return undefined;
        }

        const openings = [conclusion.opening, second] as const;
        const paired: ReadonlyArray<boolean> = this.pairedWith(from === this.envelopes.player ? to : from);
        const result: ContactResult = openContact({ before: openings, paired, randomness: conclusion.randomness });
        return areOpenings(this.veils, before, openings) && areOpenings(this.veils, after, result.after) ? { ...result, before: openings } : undefined;
    }

    /** The opening of the player asked, given as it accepted */
    private async acceptedOpening(contact: Omit<SealedContact, 'concluded'>): Promise<Opening | undefined> {
        return this.veils.read(await this.envelopes.open(acceptedLetter(this.draw, contact)));
    }
}
