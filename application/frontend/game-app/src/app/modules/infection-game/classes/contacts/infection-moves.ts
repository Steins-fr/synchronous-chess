import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ElGamalCipherText } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { CheckRoom } from '../checks/check-room';
import { InfectionDraw } from '../draw/infection-draw';
import { Audit } from '../ending/audit';
import { MatchEnding } from '../ending/match-ending';
import {
    IGGameSessionType, InfectionAcceptMessage, InfectionBlindMessage, InfectionConcludeMessage, InfectionDiscloseMessage, InfectionFinishMessage,
    InfectionMoveMessage, InfectionOpenMessage, InfectionShareMessage,
} from '../game-sessions/infection-messages';
import { ContactInProgress } from '../rules/contact-board';
import { CheckVisit, InfectionGameState } from '../rules/infection-game-state';
import { World } from '../rules/worlds';
import { ContactLedger, MadeContact } from './contact-ledger';
import { isEnvelope } from './sealed-envelope';

/** A message against the rules, or the protocol: every page reports its player */
export interface MoveFault {
    readonly message: AppMessage;
    readonly reason: CheatReason;
}

/** A move no page of the app sends: it changes nothing */
type Outcome = Applied | CheatReason;

/** The moves of a match, applied alike on every page, in the order of the chain: to the match, then to what it hides */
export class InfectionMoves {
    public readonly checkRoom: CheckRoom = new CheckRoom(this.draw);
    public readonly ending: MatchEnding = new MatchEnding(this.draw, this.ledger);
    /** The messages which made each contact, signed by their players: the one asking, then the other one */
    private readonly signatures = new Map<number, AppMessage[]>();

    public constructor(public readonly game: InfectionGameState, public readonly ledger: ContactLedger, public readonly draw: InfectionDraw) {}

    /** @returns the messages to report: this one, or the ones of a contact once the match is over */
    public async apply(player: number, message: InfectionMoveMessage, at: number): Promise<ReadonlyArray<MoveFault>> {
        const outcome: Outcome = await this.onMove(player, message, at);
        if (outcome !== Applied.APPLIED && outcome !== Applied.IGNORED) {
            return [{ message, reason: outcome as CheatReason }];
        }
        return message.type === IGGameSessionType.OPEN && outcome === Applied.APPLIED ? this.finish() : [];
    }

    private async onMove(player: number, message: InfectionMoveMessage, at: number): Promise<Outcome> {
        const { game } = this;

        switch (message.type) {
            case IGGameSessionType.ASK:
                return message.payload.to === null ? game.withdraw(player) : game.ask(player, message.payload.to, at);
            case IGGameSessionType.REFUSE:
                return game.refuse(player, message.payload.contact, at);
            case IGGameSessionType.ACCEPT:
                return this.onAccept(player, message.payload, at);
            case IGGameSessionType.CONCLUDE:
                return this.onConclude(player, message);
            case IGGameSessionType.CONFIRM:
                return this.onConfirm(player, message, at);
            case IGGameSessionType.HEAL:
                return game.heal(player, at);
            case IGGameSessionType.ENTER:
                return this.onEnter(player, at);
            case IGGameSessionType.BLIND:
                return this.onBlind(player, message.payload);
            case IGGameSessionType.SHARE:
                return this.onShare(player, message.payload, at);
            case IGGameSessionType.LEAVE:
                return game.leaveCheck(player);
            case IGGameSessionType.FINISH:
                return this.onFinish(player, message.payload, at);
            case IGGameSessionType.DISCLOSE:
                return this.onDisclose(player, message.payload);
            case IGGameSessionType.OPEN:
                return this.onOpen(player, message.payload);
        }
    }

    private onAccept(player: number, { contact, seal }: InfectionAcceptMessage, at: number): Outcome {
        if (!isEnvelope(seal, 1)) {
            return CheatReason.INVALID_MESSAGE;
        }
        const applied: Applied = this.game.accept(player, contact, at);
        if (applied === Applied.APPLIED) {
            this.ledger.accept(contact, seal);
        }
        return applied;
    }

    private onConclude(player: number, message: AppMessage<IGGameSessionType.CONCLUDE, InfectionConcludeMessage>): Outcome {
        const { contact, seal, states }: InfectionConcludeMessage = message.payload;
        const [first, second]: ReadonlyArray<ElGamalCipherText | undefined> = Array.isArray(states)
            ? states.map((state: unknown) => this.draw.options.cipher.parseCipherText(state))
            : [];
        if (!isEnvelope(seal, 1) || first === undefined || second === undefined) {
            return CheatReason.INVALID_MESSAGE;
        }
        const applied: Applied = this.game.hall.conclude(player, contact);
        if (applied === Applied.APPLIED) {
            this.ledger.conclude(contact, seal, [first, second]);
            this.signatures.set(contact, [message]);
        }
        return applied;
    }

    private onConfirm(player: number, message: AppMessage<IGGameSessionType.CONFIRM, { readonly contact: number }>, at: number): Outcome {
        // The contact applies the healings of its players, then counts them no more
        const healings: ReadonlyArray<number> = this.game.healings();
        const contact: ContactInProgress | undefined = this.game.confirmContact(player, message.payload.contact, at);
        if (contact === undefined) {
            return Applied.IGNORED;
        }
        this.ledger.confirm(contact, healings);
        this.signatures.get(contact.id)?.push(message);
        return Applied.APPLIED;
    }

    private onEnter(player: number, at: number): Outcome {
        const applied: Applied = this.game.enterCheck(player, at);
        if (applied !== Applied.APPLIED) {
            return applied;
        }
        const { id }: CheckVisit = this.game.visit() as CheckVisit;
        // Back for its answers, the player reads its device as it was
        if (this.checkRoom.reading(id) === undefined) {
            this.checkRoom.enter(id, player, this.ledger.stateOf(player), this.game.healings()[player]);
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

    private async onDisclose(player: number, { journal, keys }: InfectionDiscloseMessage): Promise<Outcome> {
        if (!this.game.isDisclosing(player)) {
            return Applied.IGNORED;
        }
        return await this.ending.disclose(player, journal, keys) ? this.game.disclose(player) : CheatReason.INVALID_REVEAL;
    }

    private async onOpen(player: number, { share, proof }: InfectionOpenMessage): Promise<Outcome> {
        if (!this.game.isOpening(player)) {
            return Applied.IGNORED;
        }
        return await this.ending.open(player, share, proof) ? this.game.open(player) : CheatReason.INVALID_SHARE;
    }

    /** Enough players opened the draw: the contacts are checked, then the match is over */
    private async finish(): Promise<ReadonlyArray<MoveFault>> {
        const world: World | undefined = this.ending.world();
        if (world === undefined) {
            return [];
        }
        const { forgers, unverified }: Audit = await this.ending.audit();
        this.game.finish(world, [...forgers.keys()], [...unverified].filter((player: number) => !forgers.has(player)));
        return [...forgers].map(([player, { id, from }]: [number, MadeContact]): MoveFault => ({
            message: (this.signatures.get(id) as AppMessage[])[player === from ? 0 : 1], reason: CheatReason.INVALID_REVEAL,
        }));
    }
}
