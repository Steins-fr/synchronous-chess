import { Signal, signal } from '@angular/core';
import { Blinding } from '@app/modules/mental-poker/classes/blinded-reading';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { ProvenShare } from '@app/modules/mental-poker/classes/threshold-key';
import { DeviceReading } from '../checks/check-room';
import { DrawPlayer } from '../draw/draw-player';
import { EnvelopeComplaint, IGGameSessionType, InfectionMovePayloads, ProvenPairKey } from '../game-sessions/infection-messages';
import { writeMove } from '../rooms/closed-room';
import { StayRecord } from '../rooms/stay-record';
import { ContactInProgress } from '../rules/contact-board';
import { CheckVisit } from '../rules/infection-game-state';
import { Unsettled } from '../rules/isolated-rooms';
import { ContactMove, ContactMoves } from './contact-moves';
import { Conclusion, ContactPlayer, VeiledAgain } from './contact-player';
import { InfectionMoves, Published } from './infection-moves';
import { PlayerEnvelopes } from './player-envelopes';
import { SealedEnvelope } from './sealed-envelope';

/** A message of the match, its match left out: the session adds it */
export type MatchMove = {
    [Type in keyof InfectionMovePayloads]: { readonly type: Type; readonly payload: Omit<InfectionMovePayloads[Type], 'game' | 'attempt'> };
}[keyof InfectionMovePayloads];

/** A step the page owes the match */
interface DueStep {
    /** Unique in the match: the page makes it once */
    readonly key: string;
    make(): Promise<MatchMove | undefined>;
}

/** What the page of the local player does by itself in a match, from what the chain holds */
export class MatchPlayer {
    public readonly contacts: ContactPlayer = new ContactPlayer(this.moves.ledger, this.moves.draw, this.envelopes);
    private readonly _reading = signal<DeviceReading | null>(null);
    /** What the player read in the check room, none before: no other page knows it */
    public readonly reading: Signal<DeviceReading | null> = this._reading.asReadonly();

    private readonly player: number = this.envelopes.player;
    private readonly made = new Set<string>();

    public constructor(private readonly moves: InfectionMoves, private readonly drawPlayer: DrawPlayer, private readonly envelopes: PlayerEnvelopes) {}

    /** The next message the page owes the match, null once it owes none: a step it can not make is given up */
    public async move(): Promise<MatchMove | null> {
        await this.readDevice();
        for (let step = this.due(); step !== undefined; step = this.due()) {
            this.made.add(step.key);
            const move: MatchMove | undefined = await step.make();
            if (move !== undefined) {
                return move;
            }
        }
        return null;
    }

    /** Where the player meets the other ones: its closed room, else the hall. None in a room it can not follow anymore */
    public meeting(): ContactMoves | null {
        const record: StayRecord | null = this.moves.recordOf(this.player);
        if (record === null) {
            return this.moves.hall;
        }
        return record.room?.readable() ? record.room.moves : null;
    }

    /**
     * A move of the player where it meets the other ones, sealed for them in a closed room: undefined when its secrets are
     * lost, when the player is not where it made it anymore, or when its page follows the room no more. A move of a room is
     * never told out of it
     *
     * @param stay the closed room the move was made in, null for the hall
     */
    public async sealed(move: ContactMove, stay?: number | null): Promise<MatchMove | undefined> {
        const record: StayRecord | null = this.moves.recordOf(this.player);
        if (stay !== undefined && stay !== (record?.stay.id ?? null)) {
            return undefined;
        }
        if (record === null) {
            return move;
        }
        if (record.room?.readable() !== true) {
            return undefined;
        }
        const seal: SealedEnvelope | undefined = await this.envelopes.seal(record.moveContext, record.othersThan(this.player), writeMove(move));
        return seal && { type: IGGameSessionType.SEALED, payload: { stay: record.stay.id, seal } };
    }

    /**
     * Nobody vouched for the device of the player out of a closed room: its page gives the keys of the room to everyone.
     * Undefined when it could not open one, another player having sealed a wrong one: no page could check its device. Nor
     * does a page without its secrets
     */
    public async openStay(stay: number): Promise<MatchMove | undefined> {
        const record: StayRecord = this.moves.record(stay);
        if (record.room?.readable() !== true) {
            return undefined;
        }
        const keys: string[] = [];
        for (const letter of [...record.letters(), record.publicationLetter(this.moves.publicationOf(this.player) as Published)]) {
            const key: string | undefined = await this.envelopes.keyOf(letter);
            if (key === undefined) {
                return undefined;
            }
            keys.push(key);
        }
        return { type: IGGameSessionType.OPEN_STAY, payload: { stay, keys } };
    }

    /** Enough pages answered the stay of the player in the check room: its page alone reads its device */
    private async readDevice(): Promise<void> {
        const visit: number | undefined = this.moves.checkRoom.answeredVisits(this.player).at(-1);
        if (visit !== undefined && visit !== this._reading()?.visit) {
            this._reading.set(await this.moves.checkRoom.read(visit, this.drawPlayer, await this.contacts.healingsAt(visit)) ?? null);
        }
    }

    private due(): DueStep | undefined {
        return [...this.contactSteps(), ...this.roomSteps(), ...this.checkSteps(), ...this.endingSteps()].find(({ key }: DueStep) => !this.made.has(key));
    }

    /** Each page in turn: the one of the player asking concludes, then the other one confirms */
    private contactSteps(): ReadonlyArray<DueStep> {
        const meeting: ContactMoves | null = this.meeting();
        const contact: ContactInProgress | undefined = meeting?.place.contactOf(this.player);
        if (meeting === null || contact === undefined || contact.concluded === (contact.from === this.player)) {
            return [];
        }
        const id: string = `${ meeting.ledger.stay ?? 'hall' }:${ contact.id }`;
        return [contact.concluded
            ? { key: `confirm:${ id }`, make: () => this.confirm(contact, meeting) }
            : { key: `conclude:${ id }`, make: () => this.conclude(contact, meeting) }];
    }

    /** Out of a closed room, the page gives the device of its player, and vouches for the ones of the other players */
    private roomSteps(): ReadonlyArray<DueStep> {
        return [...this.moves.game.rooms.unsettled()].flatMap(([player, { stay, publishedAt }]: [number, Unsettled]): ReadonlyArray<DueStep> => {
            if (player === this.player) {
                return publishedAt === null ? [{ key: `publish:${ stay }`, make: () => this.publish(stay) }] : [];
            }
            return this.moves.publicationOf(player)?.checked
                ? [{ key: `vouch:${ stay }:${ player }`, make: () => Promise.resolve({ type: IGGameSessionType.VOUCH, payload: { stay, player } }) }]
                : [];
        });
    }

    /** The page of the player in the check room asks the other ones, which answer */
    private checkSteps(): ReadonlyArray<DueStep> {
        const visit: CheckVisit | null = this.moves.game.visit();
        if (visit === null) {
            return [];
        }
        if (visit.player === this.player && !visit.asked) {
            return [{ key: `blind:${ visit.id }`, make: () => this.askAnswers(visit.id) }];
        }
        return this.moves.checkRoom.awaits(visit.id, this.player) ? [{ key: `share:${ visit.id }`, make: () => this.answer(visit.id) }] : [];
    }

    private endingSteps(): ReadonlyArray<DueStep> {
        const { game } = this.moves;
        if (game.isDisclosing(this.player)) {
            return [{ key: 'disclose', make: () => this.disclose() }];
        }
        return game.isOpening(this.player) ? [{ key: 'open', make: () => this.open() }] : [];
    }

    /** The new states of the contact the player asked for */
    private async conclude(contact: ContactInProgress, meeting: ContactMoves): Promise<MatchMove | undefined> {
        const conclusion: Conclusion | undefined = await this.contacts.conclude(contact, meeting);
        return conclusion && this.sealed({
            type: IGGameSessionType.CONCLUDE,
            payload: {
                contact: contact.id,
                seal: conclusion.seal,
                states: [ExponentialElGamal.toHex(conclusion.after[0]), ExponentialElGamal.toHex(conclusion.after[1])],
            },
        }, meeting.ledger.stay);
    }

    /** The contact the player accepted counts, its new states checked */
    private async confirm(contact: ContactInProgress, meeting: ContactMoves): Promise<MatchMove | undefined> {
        const checked: boolean = await this.contacts.checks(contact, meeting);
        return checked ? this.sealed({ type: IGGameSessionType.CONFIRM, payload: { contact: contact.id } }, meeting.ledger.stay) : undefined;
    }

    private async publish(stay: number): Promise<MatchMove | undefined> {
        const veiled: VeiledAgain | undefined = await this.contacts.veilAgain(this.moves.record(stay));
        return veiled && { type: IGGameSessionType.PUBLISH, payload: { stay, seal: veiled.seal, state: ExponentialElGamal.toHex(veiled.state) } };
    }

    private async askAnswers(visit: number): Promise<MatchMove | undefined> {
        const blinding: Blinding | undefined = await this.moves.checkRoom.blindingOf(visit, this.drawPlayer);
        return blinding && { type: IGGameSessionType.BLIND, payload: { visit, blinded: blinding.blinded.toString(16), proof: blinding.proof } };
    }

    private async answer(visit: number): Promise<MatchMove | undefined> {
        const answer: ProvenShare | undefined = await this.moves.checkRoom.answerOf(visit, this.player, this.drawPlayer);
        return answer && { type: IGGameSessionType.SHARE, payload: { visit, share: answer.share.toString(16), proof: answer.proof } };
    }

    private async disclose(): Promise<MatchMove | undefined> {
        const journal: string | undefined = await this.drawPlayer.journal();
        // The envelopes of its last contacts opened too, its page reloaded meanwhile
        await this.contacts.currentOpening();
        return journal === undefined
            ? undefined
            : { type: IGGameSessionType.DISCLOSE, payload: { journal, keys: this.envelopes.receivedKeys(), complaints: await this.complaints() } };
    }

    /** The envelopes of the closed rooms whose author gave the player a wrong key: its page followed these rooms no more */
    private async complaints(): Promise<ReadonlyArray<EnvelopeComplaint>> {
        const complaints: EnvelopeComplaint[] = [];
        for (const { id: stay } of this.moves.game.rooms.stays()) {
            const record: StayRecord = this.moves.record(stay);
            const envelope: number | null = record.room?.stoppedAt() ?? null;
            if (envelope !== null && await this.envelopes.keyOf(record.moveLetter(record.sealed[envelope])) === undefined) {
                complaints.push({ stay, envelope, ...await this.envelopes.proofAgainst(record.sealed[envelope].author) as ProvenPairKey });
            }
        }
        return complaints;
    }

    private async open(): Promise<MatchMove | undefined> {
        const keyShare: bigint | undefined = await this.drawPlayer.keyShare();
        if (keyShare === undefined) {
            return undefined;
        }
        const { share, proof }: ProvenShare = await this.moves.ending.shareOf(this.player, keyShare);
        return { type: IGGameSessionType.OPEN, payload: { share: share.toString(16), proof } };
    }
}
