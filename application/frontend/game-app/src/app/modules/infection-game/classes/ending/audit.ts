import { ElGamalCipherText } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { ContactLedger, LedgerStep, MadeContact, Publication, StepKind } from '../contacts/contact-ledger';
import { areOpenings, ContactResult, openContact, readConclusion } from '../contacts/contact-openings';
import { acceptedLetter, concludedLetter } from '../contacts/contact-player';
import { Letter, recipientKey } from '../contacts/player-envelopes';
import { envelopeKey, isKeyOf, open } from '../contacts/sealed-envelope';
import { Opening } from '../contacts/veils';
import { InfectionDraw } from '../draw/infection-draw';
import { EnvelopeComplaint } from '../game-sessions/infection-messages';
import { ClosedRoom } from '../rooms/closed-room';
import { SealedMove, StayRecord } from '../rooms/stay-record';
import { InfectionEvent } from '../rules/infection-game-state';
import { DeviceState } from '../rules/device';
import { KnownContact } from '../rules/replay';
import { decodeState, healInWorlds } from '../rules/worlds';
import { KeyRing } from './key-ring';

/** What the players disclose once the meetings are over */
export interface Disclosures {
    /** The secret of the envelopes of each player who disclosed it */
    readonly journals: ReadonlyMap<number, string>;
    /** The messages they disclosed it with */
    readonly messages: ReadonlyMap<number, AppMessage>;
    /** The keys of the envelopes they received: they open the ones of a player gone */
    readonly ring: KeyRing;
    /** The envelopes of the closed rooms they were given a wrong key of, as they tell them */
    readonly complaints: ReadonlyMap<number, ReadonlyArray<Partial<EnvelopeComplaint> | null>>;
}

/** What the audit of a match tells of its players */
export interface Audit {
    /** The players who signed what the rules do not give, each one with the first of its messages */
    readonly forgers: ReadonlyMap<number, AppMessage>;
    /** The players of a contact, or of a closed room, nobody disclosed enough to check: the ones named left out */
    readonly unverified: ReadonlySet<number>;
    /** What the players did in the closed rooms, by stay */
    readonly stays: ReadonlyMap<number, ReadonlyArray<InfectionEvent>>;
    /** What the players opened of their devices at each contact, by its rank among the contacts and the healings */
    readonly known: ReadonlyMap<number, KnownContact>;
}

/** A closed room as the page of a player followed it, until the envelope it got a wrong key of */
interface Stop {
    readonly record: StayRecord;
    /** Its device then: the one its page gave out of the room */
    readonly state: ElGamalCipherText;
}

const NOBODY: ReadonlySet<number> = new Set();

/** Whether a step is one of a player */
function isStepOf(step: LedgerStep, player: number): boolean {
    return step.kind === StepKind.CONTACT ? [step.contact.from, step.contact.to].includes(player) : step.kind === StepKind.HEALING && step.player === player;
}

/** The contacts of two players, whoever asked */
function pairOf(first: number, second: number): string {
    return [Math.min(first, second), Math.max(first, second)].join('-');
}

/**
 * Plays a match again, its envelopes opened. Each contact starts from the states it says, and gives the ones of the rules, as
 * each of its players knows the contacts of the pair: an honest page never signs another one, a contact against the rules
 * names both of its players, accomplices. The healings a player told are the ones it made: else it alone is named. A device published out of a closed room is the one the room
 * gave it: else its player is named. An honest page vouches for a device it checked, in a room it read to its end: the one
 * who vouched for another device is named, or gave no key of what it checked.
 *
 * An envelope its author does not open names it, then its recipients open it: the honest ones of a contact always hold its
 * key. A player proving the author of an envelope gave it a wrong key names it too: its own page stopped there, so what the
 * other ones saw it do next is not held against it. Out of the ranking when it matters, nobody knowing its device.
 *
 * A player gone before it disclosed anything can not prove it: it is out of the ranking, and not named for what it told.
 */
export class MatchAudit {
    private readonly forgers = new Map<number, AppMessage>();
    private readonly unverified = new Set<number>();
    private readonly stays = new Map<number, ReadonlyArray<InfectionEvent>>();
    private readonly known = new Map<number, KnownContact>();

    /** No contact yet: the vaccines of a pair, in no world */
    private readonly unpaired: ReadonlyArray<boolean> = new Array<boolean>(this.hall.worlds.length).fill(false);
    /** The worlds each pair made its vaccines in, as each of its players saw it: `player>other` */
    private readonly paired = new Map<string, ReadonlyArray<boolean>>();
    /** The pairs with a contact nobody opened, or against the rules, both players out of the ranking: their next ones are not judged */
    private readonly unknown = new Set<string>();
    /** The vaccines each player used since its last contact */
    private readonly healings: number[] = new Array<number>(this.hall.players).fill(0);
    /** The players who may have used in a closed room vaccines nobody saw, until their next contact tells them */
    private readonly lost = new Set<number>();
    /** The players of these rooms, until their device published tells they did no more than what is known */
    private readonly unread = new Set<number>();
    private readonly rooms = new Map<StayRecord, ClosedRoom>();
    /** The last closed room some players stopped following, by player */
    private readonly stopped = new Map<number, Stop>();
    /** The rank of the next contact or healing of the match */
    private rank: number = 0;

    /** @param world the rank of the real world */
    public constructor(
        private readonly draw: InfectionDraw,
        private readonly hall: ContactLedger,
        private readonly disclosures: Disclosures,
        private readonly world: number,
    ) {}

    public async run(): Promise<Audit> {
        for (const step of this.hall.steps) {
            await this.apply(step);
        }
        this.unread.forEach((player: number) => this.unverified.add(player));
        const unverified = new Set([...this.unverified].filter((player: number) => !this.forgers.has(player)));
        return { forgers: this.forgers, unverified, stays: this.stays, known: this.known };
    }

    /** @param unseen the players of a closed room whose page followed it no more then, given a wrong key */
    private async apply(step: LedgerStep, unseen: ReadonlySet<number> = NOBODY): Promise<void> {
        await this.draw.options.pause();
        switch (step.kind) {
            case StepKind.CONTACT:
                await this.onContact(step.contact, unseen);
                this.rank++;
                break;
            case StepKind.HEALING:
                this.healings[step.player]++;
                this.rank++;
                break;
            case StepKind.STAY:
                await this.onStay(step.record);
                break;
            case StepKind.PUBLICATION:
                await this.onPublication(step.publication);
                break;
            default:
                // A player entering the check room changes nothing
        }
    }

    private async onContact(contact: MadeContact, unseen: ReadonlySet<number>): Promise<void> {
        const { from, to, before, after, signed }: MadeContact = contact;
        const players = [from, to] as const;
        const { veils }: ContactLedger = this.hall;
        const letters = [acceptedLetter(this.draw, contact), concludedLetter(this.draw, contact)] as const;
        const healings: ReadonlyArray<number> = players.map((player: number) => Math.min(this.healings[player], this.hall.players - 1));
        [this.healings[from], this.healings[to]] = [0, 0];
        const [acceptedKey, concludedKey] = [await this.contactKey(letters[0], contact, unseen), await this.contactKey(letters[1], contact, unseen)];
        if (acceptedKey === undefined || concludedKey === undefined) {
            this.unjudged(contact);
            return;
        }

        const second: Opening | undefined = veils.read(await open(acceptedKey, letters[0].context, letters[0].envelope));
        const conclusion = readConclusion(veils, await open(concludedKey, letters[1].context, letters[1].envelope));
        const openings = second && conclusion && [conclusion.opening, second] as const;
        if (!openings || !areOpenings(veils, before, openings)) {
            players.forEach((player: number, index: number) => this.dishonest(player, signed[index]));
            this.unjudged(contact);
            return;
        }
        players.forEach((player: number, index: number) => this.checkHealings(player, openings[index].healings, healings[index], signed[index]));
        const views: ReadonlyArray<ReadonlyArray<boolean>> = [this.pairedWith(from, to), this.pairedWith(to, from)];
        // The device each page made the contact with, whatever the player did before
        const [first, other] = openings.map((opening: Opening) => this.realState(opening));
        const results = new Map(views.map((paired: ReadonlyArray<boolean>) => [paired, openContact({ before: openings, paired, randomness: conclusion.randomness })]));
        const isRight: ReadonlyArray<boolean> = views.map((paired: ReadonlyArray<boolean>) => areOpenings(veils, after, (results.get(paired) as ContactResult).after));
        // The view the contact was made with, when the ones of its players differ: the other page would have refused it
        this.known.set(this.rank, { states: [first, other], paired: views[isRight[1] && !isRight[0] ? 1 : 0][this.world] });
        if (this.unknown.has(pairOf(from, to))) {
            this.unjudged(contact);
            return;
        }

        players.forEach((player: number, index: number) => {
            if (!isRight[index]) {
                this.dishonest(player, signed[index]);
            } else if (!unseen.has(player)) {
                this.paired.set(`${ player }>${ players[1 - index] }`, (results.get(views[index]) as ContactResult).paired);
            }
        });
        if (!isRight.includes(true)) {
            this.unjudged(contact);
        }
    }

    /** The state a player opened, in the real world, the vaccines it tells it used applied */
    private realState({ states, healings }: Opening): DeviceState {
        return decodeState(healInWorlds([states[this.world]], healings)[0]);
    }

    /** The vaccines a player tells it used before a contact are the ones the other players saw */
    private checkHealings(player: number, told: number, seen: number, message: AppMessage): void {
        // Its page may not have seen the last ones of a room it stopped following, nor a contact applying them. Gone, it may have used more of them in a room nobody opens
        const isTrue: boolean = told === seen || (this.lost.has(player) && (this.stopped.has(player) || (told > seen && !this.disclosures.journals.has(player))));
        this.lost.delete(player);
        if (!isTrue) {
            this.dishonest(player, message);
        }
    }

    /** Nobody can tell what a contact did, nor the next ones of the pair: both players are out of the ranking, named or not */
    private unjudged({ from, to }: MadeContact): void {
        this.unknown.add(pairOf(from, to));
        this.unverified.add(from).add(to);
    }

    /** The worlds a player made its vaccines in with another one, as its page saw it */
    private pairedWith(player: number, other: number): ReadonlyArray<boolean> {
        return this.paired.get(`${ player }>${ other }`) ?? this.unpaired;
    }

    /** The key of an envelope of a contact: its recipient, who read it before the contact counted, always holds it */
    private async contactKey(letter: Letter, { from, signed }: MadeContact, unseen: ReadonlySet<number>): Promise<string | undefined> {
        const { author, recipients: [recipient] }: Letter = letter;
        const signedBy = (player: number): AppMessage => signed[player === from ? 0 : 1];
        const key: string | undefined = await this.keyOf(letter, signedBy(author));
        // The page of a player who did not see the contact made may not hold the key anymore, reloaded since
        if (key === undefined && this.disclosures.journals.has(recipient) && !unseen.has(recipient)) {
            this.forged(recipient, signedBy(recipient));
        }
        return key;
    }

    private async onStay(record: StayRecord): Promise<void> {
        const room: ClosedRoom = await this.play(record);
        const { players } = record.stay;
        this.rooms.set(record, room);
        this.stays.set(record.stay.id, room.events());

        const followed = new Map<number, ClosedRoom>();
        for (const player of players) {
            const stopped: ClosedRoom | undefined = await this.stoppedRoom(record, player);
            if (stopped !== undefined) {
                followed.set(player, stopped);
            }
        }
        for (const [index, step] of room.moves.ledger.steps.entries()) {
            await this.apply(step, new Set([...followed].flatMap(([player, { moves }]: [number, ClosedRoom]) => moves.ledger.steps.length > index ? [] : [player])));
        }
        followed.forEach(({ moves: { ledger } }: ClosedRoom, player: number) => {
            // The other players saw it do more than its page did
            if (room.moves.ledger.steps.slice(ledger.steps.length).some((step: LedgerStep) => isStepOf(step, player))) {
                this.stopped.set(player, { record, state: ledger.stateOf(player) });
                this.leaveOut(player);
            }
        });

        const last: number | null = room.stoppedAt();
        if (last === null) {
            return;
        }
        await this.onUnread(record.sealed[last], record, followed);
        // The page of a player who could not open an envelope either stopped there: what it did is known. The other ones went on
        players.filter((player: number) => !this.disclosures.journals.has(player) || room.beyond.has(player)).forEach((player: number) => {
            this.lost.add(player);
            this.unread.add(player);
            if (!this.disclosures.journals.has(player)) {
                this.unverified.add(player);
            }
        });
    }

    /** An envelope of a closed room nobody opens: an honest recipient holds its key, or proves it got a wrong one there or before */
    private async onUnread(move: SealedMove, record: StayRecord, followed: ReadonlyMap<number, ClosedRoom>): Promise<void> {
        if (await this.keyOf(record.moveLetter(move), move.message) !== undefined) {
            return;
        }
        // A room its page followed further, as it proves itself, is one it read there
        record.othersThan(move.author).filter((player: number) => !followed.get(player)?.readable()).forEach((player: number) => {
            const message: AppMessage | undefined = this.disclosures.messages.get(player);
            if (message !== undefined) {
                this.forged(player, message);
            }
        });
    }

    /**
     * A player proves the author of an envelope gave it a wrong key: the room as its page followed it, until there. The ones
     * who read the envelope went on, and may have seen moves the player already sent. Undefined without such a proof
     */
    private async stoppedRoom(record: StayRecord, player: number): Promise<ClosedRoom | undefined> {
        const complaint = this.disclosures.complaints.get(player)?.find((told: Partial<EnvelopeComplaint> | null) => told?.stay === record.stay.id);
        const envelope: number | undefined = complaint?.envelope;
        const move: SealedMove | undefined = Number.isInteger(envelope) ? record.sealed[envelope as number] : undefined;
        const pairKey: bigint | undefined = move && move.author !== player
            ? await this.draw.provenPairKey(player, move.author, complaint as Partial<EnvelopeComplaint>)
            : undefined;
        if (move === undefined || pairKey === undefined || await recipientKey(record.moveLetter(move), player, pairKey) !== undefined) {
            return undefined;
        }
        this.forged(move.author, move.message);
        return this.play(record, envelope);
    }

    private async onPublication(publication: Publication): Promise<void> {
        const { player, record, state, message, vouch }: Publication = publication;
        const room: ClosedRoom = this.rooms.get(record) as ClosedRoom;
        const shift: string | undefined = await this.textOf(record.publicationLetter(publication), message);
        const isShifted = (former: ElGamalCipherText): boolean => this.hall.veils.isShifted(former, state, shift);
        const isRight: boolean = isShifted(room.moves.ledger.stateOf(player));
        const isOpen: boolean = shift !== undefined && room.readable();
        const stop: Stop | undefined = this.stopped.get(player);

        // Opened to everyone, every page found it right already
        if (vouch === null || isRight) {
            this.unread.delete(player);
        } else if (!isOpen) {
            // A contact nobody opens changed the devices of both of its players: one alone made none with the other ones
            record.othersThan(player).filter((other: number) => this.unread.has(other) && this.unverified.has(other))
                .forEach((other: number) => this.unknown.add(pairOf(player, other)));
            this.leaveOut(player);
        } else if (stop?.record !== record || !isShifted(stop.state)) {
            this.dishonest(player, message);
        }
        if (vouch !== null && !(isRight && isOpen) && (isOpen || this.disclosures.journals.has(vouch.player))) {
            this.forged(vouch.player, vouch.message);
        }
    }

    /** A player signed what its page does not: named, unless it is gone, a wrong key it can not prove being the reason */
    private dishonest(player: number, message: AppMessage): void {
        if (this.disclosures.journals.has(player)) {
            this.forged(player, message);
        } else {
            this.leaveOut(player);
        }
    }

    private play(record: StayRecord, end?: number): Promise<ClosedRoom> {
        return record.play((letter: Letter, message: AppMessage) => this.textOf(letter, message), end);
    }

    /** Nobody can tell whether a player cheated in a closed room, nor its state until its next contact */
    private leaveOut(player: number): void {
        this.unverified.add(player);
        this.lost.add(player);
    }

    /** The text of an envelope of a closed room, undefined when nobody opens it */
    private async textOf(letter: Letter, evidence: AppMessage): Promise<string | undefined> {
        const key: string | undefined = await this.keyOf(letter, evidence);
        const text: string | undefined = key === undefined ? undefined : await open(key, letter.context, letter.envelope);
        if (key !== undefined && text === undefined) {
            this.forged(letter.author, evidence);
        }
        return text;
    }

    /**
     * The key of an envelope: from its author, else from its recipients, the author gone or named for a wrong one
     *
     * @param evidence the message of the author which held the envelope
     */
    private async keyOf(letter: Letter, evidence: AppMessage): Promise<string | undefined> {
        const { journals, ring }: Disclosures = this.disclosures;
        const journal: string | undefined = journals.get(letter.author);
        if (journal !== undefined) {
            const key: string = await envelopeKey(journal, letter.context, letter.envelope.nonce);
            if (await isKeyOf(key, letter.envelope)) {
                return key;
            }
            this.forged(letter.author, evidence);
        }
        return ring.keyOf(letter);
    }

    private forged(player: number, message: AppMessage): void {
        if (!this.forgers.has(player)) {
            this.forgers.set(player, message);
        }
    }
}
