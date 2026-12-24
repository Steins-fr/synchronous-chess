import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { IGGameSessionType, InfectionMovePayloads } from '../game-sessions/infection-messages';
import { ContactInProgress } from '../rules/contact-board';
import { Conclusion, ContactPlayer } from './contact-player';
import { InfectionMoves } from './infection-moves';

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
    private readonly made = new Set<string>();

    /** @param player the index of the local player */
    public constructor(private readonly moves: InfectionMoves, public readonly contacts: ContactPlayer, private readonly player: number) {}

    /** The next message the page owes the match, null once it owes none: a step it can not make is given up */
    public async move(): Promise<MatchMove | null> {
        for (let step = this.due(); step !== undefined; step = this.due()) {
            this.made.add(step.key);
            const move: MatchMove | undefined = await step.make();
            if (move !== undefined) {
                return move;
            }
        }
        return null;
    }

    private due(): DueStep | undefined {
        return this.steps().find(({ key }: DueStep) => !this.made.has(key));
    }

    private steps(): ReadonlyArray<DueStep> {
        const contact: ContactInProgress | undefined = this.moves.game.hall.contactOf(this.player);
        // Each page in turn: the one of the player asking concludes, then the other one confirms
        if (contact === undefined || contact.concluded === (contact.from === this.player)) {
            return [];
        }
        return [contact.concluded
            ? { key: `confirm:${ contact.id }`, make: () => this.confirm(contact) }
            : { key: `conclude:${ contact.id }`, make: () => this.conclude(contact) }];
    }

    /** The new states of the contact the player asked for */
    private async conclude(contact: ContactInProgress): Promise<MatchMove | undefined> {
        const conclusion: Conclusion | undefined = await this.contacts.conclude(contact, this.moves.game.healings());
        return conclusion && {
            type: IGGameSessionType.CONCLUDE,
            payload: {
                contact: contact.id,
                seal: conclusion.seal,
                states: [ExponentialElGamal.toHex(conclusion.after[0]), ExponentialElGamal.toHex(conclusion.after[1])],
            },
        };
    }

    /** The contact the player accepted counts, its new states checked */
    private async confirm(contact: ContactInProgress): Promise<MatchMove | undefined> {
        const checked: boolean = await this.contacts.checks(contact, this.moves.game.healings());
        return checked ? { type: IGGameSessionType.CONFIRM, payload: { contact: contact.id } } : undefined;
    }
}
