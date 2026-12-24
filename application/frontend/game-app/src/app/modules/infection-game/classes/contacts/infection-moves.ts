import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { IGGameSessionType, InfectionAcceptMessage, InfectionConcludeMessage, InfectionFinishMessage, InfectionMoveMessage } from '../game-sessions/infection-messages';
import { ContactInProgress } from '../rules/contact-board';
import { InfectionGameState } from '../rules/infection-game-state';
import { ContactLedger } from './contact-ledger';
import { isEnvelope } from './sealed-envelope';

/** The moves of a match, applied alike on every page, in the order of the chain: to the match, then to the veiled states */
export class InfectionMoves {
    public constructor(
        public readonly game: InfectionGameState,
        public readonly ledger: ContactLedger,
        private readonly cipher: ExponentialElGamal,
    ) {}

    /** @returns illegal for a message no page of the app sends: its player is reported, and it changes nothing */
    public apply(player: number, message: InfectionMoveMessage, at: number): Applied {
        const { game } = this;

        switch (message.type) {
            case IGGameSessionType.ASK:
                return message.payload.to === null ? game.withdraw(player) : game.ask(player, message.payload.to, at);
            case IGGameSessionType.REFUSE:
                return game.refuse(player, message.payload.contact, at);
            case IGGameSessionType.ACCEPT:
                return this.onAccept(player, message.payload, at);
            case IGGameSessionType.CONCLUDE:
                return this.onConclude(player, message.payload);
            case IGGameSessionType.CONFIRM:
                return this.onConfirm(player, message.payload.contact, at);
            case IGGameSessionType.HEAL:
                return game.heal(player, at);
            case IGGameSessionType.FINISH:
                return this.onFinish(player, message.payload, at);
        }
    }

    private onAccept(player: number, { contact, seal }: InfectionAcceptMessage, at: number): Applied {
        if (!isEnvelope(seal, 1)) {
            return Applied.ILLEGAL;
        }
        const applied: Applied = this.game.accept(player, contact, at);
        if (applied === Applied.APPLIED) {
            this.ledger.accept(contact, seal);
        }
        return applied;
    }

    private onConclude(player: number, { contact, seal, states }: InfectionConcludeMessage): Applied {
        const [first, second]: ReadonlyArray<ElGamalCipherText | undefined> = Array.isArray(states)
            ? states.map((state: unknown) => this.cipher.parseCipherText(state))
            : [];
        if (!isEnvelope(seal, 1) || first === undefined || second === undefined) {
            return Applied.ILLEGAL;
        }
        const applied: Applied = this.game.hall.conclude(player, contact);
        if (applied === Applied.APPLIED) {
            this.ledger.conclude(contact, seal, [first, second]);
        }
        return applied;
    }

    private onConfirm(player: number, id: number, at: number): Applied {
        // The contact applies the healings of its players, then counts them no more
        const healings: ReadonlyArray<number> = this.game.healings();
        const contact: ContactInProgress | undefined = this.game.confirmContact(player, id, at);
        if (contact === undefined) {
            return Applied.IGNORED;
        }
        this.ledger.confirm(contact, healings);
        return Applied.APPLIED;
    }

    private onFinish(player: number, { agreed, away }: InfectionFinishMessage, at: number): Applied {
        const isAgreement: boolean = typeof agreed === 'boolean' && Array.isArray(away) && away.every((other: unknown) => Number.isInteger(other));
        return isAgreement ? this.game.agree(player, agreed, away, at) : Applied.ILLEGAL;
    }
}
