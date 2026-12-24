import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { CheckRoom } from '../checks/check-room';
import { InfectionDraw } from '../draw/infection-draw';
import { Audit } from '../ending/audit';
import { KeyRing } from '../ending/key-ring';
import { MatchEnding } from '../ending/match-ending';
import {
    IGGameSessionType, InfectionBlindMessage, InfectionCloseMessage, InfectionDiscloseMessage, InfectionFinishMessage, InfectionMoveMessage,
    InfectionOpenMessage, InfectionOpenStayMessage, InfectionPublishMessage, InfectionSealedMessage, InfectionShareMessage, InfectionVouchMessage,
} from '../game-sessions/infection-messages';
import { ClosedRoom } from '../rooms/closed-room';
import { SealedMove, StayRecord } from '../rooms/stay-record';
import { HealingCounts } from '../rules/healing-counts';
import { CheckVisit, InfectionGameState } from '../rules/infection-game-state';
import { Stay } from '../rules/isolated-rooms';
import { ContactLedger, Publication, StepKind } from './contact-ledger';
import { ContactMoves, Outcome } from './contact-moves';
import { Letter, PlayerEnvelopes } from './player-envelopes';
import { isEnvelope } from './sealed-envelope';

/** The envelopes a player seals in a match: more than anyone does, each page keeping all of them and telling their keys at the end */
const MAX_SEALED: number = 300;

/** A message against the rules, or the protocol: every page reports its player, or the players of the room it was sealed for */
export interface MoveFault {
    readonly message: AppMessage;
    readonly reason: CheatReason;
}

/** The device a player gave out of a closed room, waiting for another one to vouch for it */
export interface Published extends Omit<Publication, 'vouch'> {
    /** The page of another player of the room found it right */
    readonly checked: boolean;
}

/** The moves of a match, applied alike on every page, in the order of the chain: to the match, then to what it hides */
export class InfectionMoves {
    public readonly checkRoom: CheckRoom = new CheckRoom(this.draw);
    public readonly ending: MatchEnding = new MatchEnding(this.draw, this.ledger);
    public readonly hall: ContactMoves = new ContactMoves(this.game, this.ledger, this.cipher);
    /** The stays in the closed rooms, by their rank in the match */
    private readonly records: StayRecord[] = [];
    private readonly published = new Map<number, Published>();

    /** @param envelopes the ones of the local player, null for a spectator: it reads no closed room */
    public constructor(
        public readonly game: InfectionGameState,
        public readonly ledger: ContactLedger,
        public readonly draw: InfectionDraw,
        private readonly envelopes: PlayerEnvelopes | null,
    ) {}

    /** @returns the messages to report: this one, or the ones of the players who cheated once the match is over */
    public async apply(player: number, message: InfectionMoveMessage, at: number): Promise<ReadonlyArray<MoveFault>> {
        const outcome: Outcome = await this.onMove(player, message, at);
        if (outcome !== Applied.APPLIED && outcome !== Applied.IGNORED) {
            return [{ message, reason: outcome as CheatReason }];
        }
        return message.type === IGGameSessionType.OPEN && outcome === Applied.APPLIED ? this.finish() : [];
    }

    /** The stay of a player in a closed room, null out of one */
    public recordOf(player: number): StayRecord | null {
        const stay: Stay | undefined = this.game.rooms.stayOf(player);
        return stay === undefined ? null : this.records[stay.id];
    }

    public record(stay: number): StayRecord {
        return this.records[stay];
    }

    /** The device a player gave out of a closed room, while no other one vouched for it */
    public publicationOf(player: number): Published | undefined {
        return this.published.get(player);
    }

    private get cipher(): ExponentialElGamal {
        return this.draw.options.cipher;
    }

    private async onMove(player: number, message: InfectionMoveMessage, at: number): Promise<Outcome> {
        const { game } = this;

        switch (message.type) {
            case IGGameSessionType.ENTER:
                return this.onEnter(player, at);
            case IGGameSessionType.BLIND:
                return this.onBlind(player, message.payload);
            case IGGameSessionType.SHARE:
                return this.onShare(player, message.payload, at);
            case IGGameSessionType.LEAVE:
                return game.leaveCheck(player);
            case IGGameSessionType.MOVE:
                return game.move(player, message.payload.room, at);
            case IGGameSessionType.CLOSE:
                return this.onClose(player, message.payload, at);
            case IGGameSessionType.SEALED:
                return this.onSealed(player, message, at);
            case IGGameSessionType.PUBLISH:
                return this.onPublish(player, message, at);
            case IGGameSessionType.VOUCH:
                return this.onVouch(player, message);
            case IGGameSessionType.OPEN_STAY:
                return this.onOpenStay(player, message.payload);
            case IGGameSessionType.FINISH:
                return this.onFinish(player, message.payload, at);
            case IGGameSessionType.DISCLOSE:
                return this.onDisclose(player, message);
            case IGGameSessionType.OPEN:
                return this.onOpen(player, message.payload);
            default:
                return this.hall.apply(player, message, message, at);
        }
    }

    /** A room closes: every page keeps its envelopes, the ones of its players open them */
    private onClose(player: number, { players }: InfectionCloseMessage, at: number): Outcome {
        const { game, ledger, cipher } = this;
        // What every page knows of the players as they get in
        const healings: HealingCounts = game.healings.copy();
        const stay: Stay | undefined = game.closeRoom(player, players, at);
        if (stay === undefined) {
            return Applied.IGNORED;
        }
        const open: () => ContactLedger = ledger.closing(stay.id);
        const record = new StayRecord(stay, this.draw, () =>
            new ClosedRoom({ stay, rules: game.rules, startedAt: game.startedAt, cipher, ledger: open(), healings }));
        if (this.isIn(stay)) {
            record.room = record.close();
        }
        this.records.push(record);
        ledger.tell({ kind: StepKind.STAY, record });
        return Applied.APPLIED;
    }

    private async onSealed(player: number, message: AppMessage<IGGameSessionType.SEALED, InfectionSealedMessage>, at: number): Promise<Outcome> {
        const { stay: id, seal }: InfectionSealedMessage = message.payload;
        const stay: Stay | undefined = this.game.rooms.stayOf(player);
        if (stay?.id !== id) {
            return Applied.IGNORED;
        }
        const record: StayRecord = this.records[id];
        if (!isEnvelope(seal, stay.players.length - 1)) {
            return CheatReason.INVALID_MESSAGE;
        }
        if (this.records.flatMap(({ sealed }: StayRecord) => sealed).filter(({ author }: SealedMove) => author === player).length >= MAX_SEALED) {
            return Applied.IGNORED;
        }
        this.game.present(player);
        const move: SealedMove = { author: player, seal, message, at };
        record.sealed.push(move);
        if (record.room === null) {
            return Applied.APPLIED;
        }
        const text: string | undefined = await (this.envelopes as PlayerEnvelopes).open(record.moveLetter(move));
        const outcome: Outcome = record.room.play(player, text, message, at);
        // A page without its secrets opens nothing: the author is not at fault
        return text === undefined && this.envelopes?.lost ? Applied.IGNORED : outcome;
    }

    private async onPublish(player: number, message: AppMessage<IGGameSessionType.PUBLISH, InfectionPublishMessage>, at: number): Promise<Outcome> {
        const { stay: id, seal, state: received }: InfectionPublishMessage = message.payload;
        const { stay }: Partial<StayRecord> = this.records[id] ?? {};
        const state: ElGamalCipherText | undefined = this.cipher.parseCipherText(received);
        if (stay === undefined) {
            return Applied.IGNORED;
        }
        if (state === undefined || !isEnvelope(seal, stay.players.length - 1)) {
            return CheatReason.INVALID_MESSAGE;
        }
        const applied: Applied = this.game.rooms.publish(player, id, at);
        if (applied === Applied.APPLIED) {
            const publication = { player, record: this.records[id], state, seal, message };
            this.published.set(player, { ...publication, checked: await this.checks(publication) });
        }
        return applied;
    }

    /** Whether the page of another player of the room finds a device right */
    private async checks(publication: Omit<Publication, 'vouch'>): Promise<boolean> {
        const { player, record, state }: Omit<Publication, 'vouch'> = publication;
        if (record.room === null || this.envelopes === null || this.envelopes.player === player) {
            return false;
        }
        // Opened even in a room it did not follow to its end: it holds the key for the end of the match
        const shift: string | undefined = await this.envelopes.open(record.publicationLetter(publication));
        return record.room.readable() && this.ledger.veils.isShifted(record.room.moves.ledger.stateOf(player), state, shift);
    }

    private onVouch(player: number, message: AppMessage<IGGameSessionType.VOUCH, InfectionVouchMessage>): Outcome {
        const { stay: id, player: other }: InfectionVouchMessage = message.payload;
        if (other === player || !this.game.rooms.awaitsVouch(other, id) || !this.records[id].stay.players.includes(player)) {
            return Applied.IGNORED;
        }
        this.settle(other, { player, message });
        return Applied.APPLIED;
    }

    /** A player opens its stay to everyone: every page plays the room, and vouches for its device itself */
    private async onOpenStay(player: number, { stay: id, keys }: InfectionOpenStayMessage): Promise<Outcome> {
        if (!this.game.rooms.awaitsVouch(player, id)) {
            return Applied.IGNORED;
        }
        if (!KeyRing.areKeys(keys)) {
            return CheatReason.INVALID_MESSAGE;
        }
        const publication: Published = this.published.get(player) as Published;
        const ring = new KeyRing();
        await ring.add(keys);
        const room: ClosedRoom = await publication.record.play((letter: Letter) => ring.open(letter));
        const shift: string | undefined = await ring.open(publication.record.publicationLetter(publication));
        if (!room.readable() || !this.ledger.veils.isShifted(room.moves.ledger.stateOf(player), publication.state, shift)) {
            return CheatReason.INVALID_REVEAL;
        }
        // Its envelopes stay open to every page at the end of the match
        await this.ending.ring.add(keys);
        this.settle(player, null);
        return Applied.APPLIED;
    }

    private settle(player: number, vouch: Publication['vouch']): void {
        const { record, state, seal, message }: Published = this.published.get(player) as Published;
        this.published.delete(player);
        this.game.rooms.settle(player);
        this.ledger.publish({ player, record, state, seal, message, vouch });
    }

    private isIn({ players }: Stay): boolean {
        return this.envelopes !== null && players.includes(this.envelopes.player);
    }

    private onEnter(player: number, at: number): Outcome {
        const applied: Applied = this.game.enterCheck(player, at);
        if (applied !== Applied.APPLIED) {
            return applied;
        }
        const { id }: CheckVisit = this.game.visit() as CheckVisit;
        // Back for its answers, the player reads its device as it was
        if (this.checkRoom.reading(id) === undefined) {
            this.checkRoom.enter(id, player, this.ledger.stateOf(player));
            this.ledger.tell({ kind: StepKind.CHECK, player, visit: id });
        }
        return applied;
    }

    private async onBlind(player: number, { visit: id, blinded, proof }: InfectionBlindMessage): Promise<Outcome> {
        const visit: CheckVisit | null = this.game.visit();
        if (visit?.player !== player || visit.id !== id || visit.asked) {
            return Applied.IGNORED;
        }
        return await this.checkRoom.ask(id, blinded, proof) ? this.game.askAnswers(player, id) : CheatReason.INVALID_SHARE;
    }

    private async onShare(player: number, { visit, share, proof }: InfectionShareMessage, at: number): Promise<Outcome> {
        if (!this.checkRoom.awaits(visit, player)) {
            return Applied.IGNORED;
        }
        if (!await this.checkRoom.answer(visit, player, share, proof)) {
            return CheatReason.INVALID_SHARE;
        }
        if (this.checkRoom.isAnswered(visit)) {
            this.game.readDevice(visit, at);
        }
        return Applied.APPLIED;
    }

    private onFinish(player: number, { agreed, away }: InfectionFinishMessage, at: number): Outcome {
        const isAgreement: boolean = typeof agreed === 'boolean' && Array.isArray(away) && away.every((other: unknown) => Number.isInteger(other));
        return isAgreement ? this.game.agree(player, agreed, away, at) : CheatReason.INVALID_MESSAGE;
    }

    private async onDisclose(player: number, message: AppMessage<IGGameSessionType.DISCLOSE, InfectionDiscloseMessage>): Promise<Outcome> {
        if (!this.game.isDisclosing(player)) {
            return Applied.IGNORED;
        }
        return await this.ending.disclose(player, message) ? this.game.disclose(player) : CheatReason.INVALID_REVEAL;
    }

    private async onOpen(player: number, { share, proof }: InfectionOpenMessage): Promise<Outcome> {
        if (!this.game.isOpening(player)) {
            return Applied.IGNORED;
        }
        return await this.ending.open(player, share, proof) ? this.game.open(player) : CheatReason.INVALID_SHARE;
    }

    /** Enough players opened the draw: the match is checked, then over */
    private async finish(): Promise<ReadonlyArray<MoveFault>> {
        const world: number | undefined = this.ending.world();
        if (world === undefined) {
            return [];
        }
        const audit: Audit | null = await this.ending.audit(world).catch((error: unknown) => {
            TimedLogger.error('The audit of a match failed', error);
            return null;
        });
        if (audit === null) {
            // Without a winner, rather than never over
            this.game.close();
            return [];
        }
        const { forgers, unverified, stays, known }: Audit = audit;
        this.game.finish(this.ledger.worlds[world], {
            cheaters: [...forgers.keys()], unverified: [...unverified], stays, known,
        });
        return [...forgers.values()].map((message: AppMessage): MoveFault => ({ message, reason: CheatReason.INVALID_REVEAL }));
    }
}
