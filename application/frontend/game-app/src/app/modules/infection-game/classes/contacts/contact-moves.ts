import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import {
    IGGameSessionType, InfectionAcceptMessage, InfectionConcludeMessage, InfectionMovePayloads,
} from '../game-sessions/infection-messages';
import { ContactInProgress } from '../rules/contact-board';
import { MeetingPlace } from '../rules/meeting-place';
import { ContactLedger, StepKind } from './contact-ledger';
import { isEnvelope } from './sealed-envelope';

/** What a move did: one no page of the app sends changes nothing, and is reported */
export type Outcome = Applied | CheatReason;

/** The moves of the players who meet: in clear in the hall, sealed in a closed room */
export const CONTACT_TYPES = [
    IGGameSessionType.ASK, IGGameSessionType.REFUSE, IGGameSessionType.ACCEPT, IGGameSessionType.CONCLUDE, IGGameSessionType.CONFIRM, IGGameSessionType.HEAL,
] as const satisfies ReadonlyArray<keyof InfectionMovePayloads>;

/** A move of players who meet, its match left out */
export type ContactMove = {
    [Type in typeof CONTACT_TYPES[number]]: { readonly type: Type; readonly payload: Omit<InfectionMovePayloads[Type], 'game' | 'attempt'> };
}[typeof CONTACT_TYPES[number]];

/** The contacts and the healings of a place, the hall or a closed room: to its rules first, then to the veiled states */
export class ContactMoves {
    public constructor(public readonly place: MeetingPlace, public readonly ledger: ContactLedger, private readonly cipher: ExponentialElGamal) {}

    /** @param message the message of the chain the move came in, signed by its player */
    public apply(player: number, move: ContactMove, message: AppMessage, at: number): Outcome {
        const { place, ledger } = this;

        switch (move.type) {
            case IGGameSessionType.ASK:
                return move.payload.to === null ? place.withdraw(player) : place.ask(player, move.payload.to, at);
            case IGGameSessionType.REFUSE:
                return place.refuse(player, move.payload.contact, at);
            case IGGameSessionType.ACCEPT:
                return this.onAccept(player, move.payload, at);
            case IGGameSessionType.CONCLUDE:
                return this.onConclude(player, move.payload, message);
            case IGGameSessionType.CONFIRM: {
                const contact: ContactInProgress | undefined = place.confirmContact(player, move.payload.contact, at);
                if (contact === undefined) {
                    return Applied.IGNORED;
                }
                ledger.confirm(contact, message);
                return Applied.APPLIED;
            }
            case IGGameSessionType.HEAL: {
                const applied: Applied = place.heal(player, at);
                if (applied === Applied.APPLIED) {
                    ledger.tell({ kind: StepKind.HEALING, player });
                }
                return applied;
            }
        }
    }

    private onAccept(player: number, { contact, seal }: Pick<InfectionAcceptMessage, 'contact' | 'seal'>, at: number): Outcome {
        if (!isEnvelope(seal, 1)) {
            return CheatReason.INVALID_MESSAGE;
        }
        const applied: Applied = this.place.accept(player, contact, at);
        if (applied === Applied.APPLIED) {
            this.ledger.accept(contact, seal);
        }
        return applied;
    }

    private onConclude(player: number, { contact, seal, states }: Pick<InfectionConcludeMessage, 'contact' | 'seal' | 'states'>, message: AppMessage): Outcome {
        const [first, second]: ReadonlyArray<ElGamalCipherText | undefined> = Array.isArray(states)
            ? states.map((state: unknown) => this.cipher.parseCipherText(state))
            : [];
        if (!isEnvelope(seal, 1) || first === undefined || second === undefined) {
            return CheatReason.INVALID_MESSAGE;
        }
        const applied: Applied = this.place.conclude(player, contact);
        if (applied === Applied.APPLIED) {
            this.ledger.conclude(contact, seal, [first, second], message);
        }
        return applied;
    }
}
