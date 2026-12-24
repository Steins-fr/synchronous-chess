import { ContactLedger, StepKind } from '@app/modules/infection-game/classes/contacts/contact-ledger';
import { ContactMoves } from '@app/modules/infection-game/classes/contacts/contact-moves';
import { Conclusion, ContactPlayer } from '@app/modules/infection-game/classes/contacts/contact-player';
import { PlayerEnvelopes } from '@app/modules/infection-game/classes/contacts/player-envelopes';
import { SealedEnvelope } from '@app/modules/infection-game/classes/contacts/sealed-envelope';
import { Veils } from '@app/modules/infection-game/classes/contacts/veils';
import { ContactInProgress } from '@app/modules/infection-game/classes/rules/contact-board';
import { InfectionGameState } from '@app/modules/infection-game/classes/rules/infection-game-state';
import { INFECTION_RULES, VictoryRule } from '@app/modules/infection-game/classes/rules/infection-rules';
import { World, worldsOf } from '@app/modules/infection-game/classes/rules/worlds';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { MadeDraw, makeDraw } from './infection-draw';

/** The contacts of the hall in a match, made by the pages of its players without a session */
export class InfectionContacts {
    public readonly game: InfectionGameState;
    public readonly hall: ContactMoves;
    public readonly envelopes: ReadonlyArray<PlayerEnvelopes>;
    /** The page of each player */
    public readonly pages: ReadonlyArray<ContactPlayer>;
    /** The rank of the next contact */
    public next: number = 0;

    private constructor(cipher: ExponentialElGamal, public readonly made: MadeDraw, public readonly ledger: ContactLedger) {
        this.game = new InfectionGameState(INFECTION_RULES, made.players.length, { length: 600, victory: VictoryRule.RANKING, threshold: 2 }, 0);
        this.hall = new ContactMoves(this.game, ledger, cipher);
        this.envelopes = made.players.map((_, player: number) => new PlayerEnvelopes(made.players[player], player));
        this.pages = made.players.map((_, player: number) => this.pageOf(player));
    }

    public static async start(cipher: ExponentialElGamal, players: number): Promise<InfectionContacts> {
        const worlds: ReadonlyArray<World> = worldsOf(INFECTION_RULES, players);
        const made: MadeDraw = await makeDraw(cipher, players, worlds.length);
        return new InfectionContacts(cipher, made, ContactLedger.hall(new Veils(cipher, made.draw.list, made.draw.thresholdKey.key, players), worlds, players));
    }

    /** The page of a player, reloaded: it follows the contacts from the first one */
    public pageOf(player: number): ContactPlayer {
        return new ContactPlayer(this.ledger, this.made.draw, this.envelopes[player]);
    }

    /** The message a player signs its part of the next contact with */
    public messageOf(player: number): AppMessage {
        return { from: `player-${ player }`, type: 'contact', payload: this.next };
    }

    /** The next contact, of two players */
    public contactOf(from: number, to: number): ContactInProgress {
        return { id: this.next, from, to, askedAt: 0, acceptedAt: 0, concluded: true };
    }

    public heal(player: number): void {
        this.game.healings.heal(player);
        this.ledger.tell({ kind: StepKind.HEALING, player });
    }

    /** The contact accepted, then concluded by the page of the player asking */
    public async conclude(from: number, to: number): Promise<Conclusion> {
        this.ledger.accept(this.next, await this.pages[to].accept(this.next, from, this.hall) as SealedEnvelope);
        const conclusion: Conclusion = await this.pages[from].conclude(this.contactOf(from, to), this.hall) as Conclusion;
        this.ledger.conclude(this.next, conclusion.seal, conclusion.after, this.messageOf(from));
        return conclusion;
    }

    /** The contact counts, whatever its envelopes hold */
    public confirm(from: number, to: number): void {
        this.ledger.confirm(this.contactOf(from, to), this.messageOf(to));
        [from, to].forEach((player: number) => this.game.healings.apply(player));
        this.next++;
    }

    public async meet(from: number, to: number): Promise<void> {
        await this.conclude(from, to);
        this.confirm(from, to);
    }
}
