import { Signal, signal } from '@angular/core';
import { Blinding } from '@app/modules/mental-poker/classes/blinded-reading';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { ProvenShare } from '@app/modules/mental-poker/classes/threshold-key';
import { DeviceReading } from '../checks/check-room';
import { DrawPlayer } from '../draw/draw-player';
import { IGGameSessionType, InfectionMovePayloads } from '../game-sessions/infection-messages';
import { ContactInProgress } from '../rules/contact-board';
import { CheckVisit } from '../rules/infection-game-state';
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
    public readonly contacts: ContactPlayer = new ContactPlayer(this.moves.ledger, this.moves.draw, this.drawPlayer, this.player);
    private readonly _reading = signal<DeviceReading | null>(null);
    /** What the player read in the check room, none before: no other page knows it */
    public readonly reading: Signal<DeviceReading | null> = this._reading.asReadonly();

    private readonly made = new Set<string>();

    /** @param player the index of the local player */
    public constructor(private readonly moves: InfectionMoves, private readonly drawPlayer: DrawPlayer, private readonly player: number) {}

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

    /** Enough pages answered the stay of the player in the check room: its page alone reads its device */
    private async readDevice(): Promise<void> {
        const visit: number | undefined = this.moves.checkRoom.answeredVisits(this.player).at(-1);
        if (visit !== undefined && visit !== this._reading()?.visit) {
            this._reading.set(await this.moves.checkRoom.read(visit, this.drawPlayer) ?? null);
        }
    }

    private due(): DueStep | undefined {
        return [...this.contactSteps(), ...this.checkSteps(), ...this.endingSteps()].find(({ key }: DueStep) => !this.made.has(key));
    }

    /** Each page in turn: the one of the player asking concludes, then the other one confirms */
    private contactSteps(): ReadonlyArray<DueStep> {
        const contact: ContactInProgress | undefined = this.moves.game.hall.contactOf(this.player);
        if (contact === undefined || contact.concluded === (contact.from === this.player)) {
            return [];
        }
        return [contact.concluded
            ? { key: `confirm:${ contact.id }`, make: () => this.confirm(contact) }
            : { key: `conclude:${ contact.id }`, make: () => this.conclude(contact) }];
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
        return journal === undefined ? undefined : { type: IGGameSessionType.DISCLOSE, payload: { journal, keys: await this.contacts.receivedKeys() } };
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
