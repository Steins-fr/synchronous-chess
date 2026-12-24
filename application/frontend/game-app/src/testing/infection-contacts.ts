import { ContactLedger } from '@app/modules/infection-game/classes/contacts/contact-ledger';
import { Conclusion, ContactPlayer } from '@app/modules/infection-game/classes/contacts/contact-player';
import { SealedEnvelope } from '@app/modules/infection-game/classes/contacts/sealed-envelope';
import { Veils } from '@app/modules/infection-game/classes/contacts/veils';
import { ContactInProgress } from '@app/modules/infection-game/classes/rules/contact-board';
import { INFECTION_RULES } from '@app/modules/infection-game/classes/rules/infection-rules';
import { World, worldsOf } from '@app/modules/infection-game/classes/rules/worlds';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { MadeDraw, makeDraw } from './infection-draw';

/** The contacts of a match, made by the pages of its players without a session */
export class InfectionContacts {
    public readonly healings: number[];
    /** The page of each player */
    public readonly pages: ReadonlyArray<ContactPlayer>;
    /** The rank of the next contact */
    public next: number = 0;

    private constructor(public readonly made: MadeDraw, public readonly ledger: ContactLedger) {
        this.healings = made.players.map(() => 0);
        this.pages = made.players.map((_, player: number) => this.pageOf(player));
    }

    public static async start(cipher: ExponentialElGamal, players: number): Promise<InfectionContacts> {
        const worlds: ReadonlyArray<World> = worldsOf(INFECTION_RULES, players);
        const made: MadeDraw = await makeDraw(cipher, players, worlds.length);
        return new InfectionContacts(made, new ContactLedger(new Veils(cipher, made.draw.list, made.draw.thresholdKey.key, players), worlds, players));
    }

    /** The page of a player, reloaded: it follows the contacts from the first one */
    public pageOf(player: number): ContactPlayer {
        return new ContactPlayer(this.ledger, this.made.draw, this.made.players[player], player);
    }

    /** The next contact, of two players */
    public contactOf(from: number, to: number): ContactInProgress {
        return { id: this.next, from, to, askedAt: 0, acceptedAt: 0, concluded: true };
    }

    /** The contact accepted, then concluded by the page of the player asking */
    public async conclude(from: number, to: number): Promise<Conclusion> {
        this.ledger.accept(this.next, await this.pages[to].accept(this.next, from) as SealedEnvelope);
        const conclusion: Conclusion = await this.pages[from].conclude(this.contactOf(from, to), this.healings) as Conclusion;
        this.ledger.conclude(this.next, conclusion.seal, conclusion.after);
        return conclusion;
    }

    /** The contact counts, whatever its envelopes hold */
    public confirm(from: number, to: number): void {
        this.ledger.confirm(this.contactOf(from, to), this.healings);
        [this.healings[from], this.healings[to]] = [0, 0];
        this.next++;
    }

    public async meet(from: number, to: number): Promise<void> {
        await this.conclude(from, to);
        this.confirm(from, to);
    }
}
