import { ContactLedger } from '@app/modules/infection-game/classes/contacts/contact-ledger';
import { ContactMove } from '@app/modules/infection-game/classes/contacts/contact-moves';
import { InfectionMoves, MoveFault } from '@app/modules/infection-game/classes/contacts/infection-moves';
import { MatchMove, MatchPlayer } from '@app/modules/infection-game/classes/contacts/match-player';
import { PlayerEnvelopes } from '@app/modules/infection-game/classes/contacts/player-envelopes';
import { Veils } from '@app/modules/infection-game/classes/contacts/veils';
import { DrawPlayer } from '@app/modules/infection-game/classes/draw/draw-player';
import { IGGameSessionType, InfectionMoveMessage } from '@app/modules/infection-game/classes/game-sessions/infection-messages';
import { ContactRequest } from '@app/modules/infection-game/classes/rules/contact-board';
import { InfectionGameState, InfectionPhase } from '@app/modules/infection-game/classes/rules/infection-game-state';
import { INFECTION_RULES, VictoryRule } from '@app/modules/infection-game/classes/rules/infection-rules';
import { World, worldsOf } from '@app/modules/infection-game/classes/rules/worlds';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { MadeDraw, makeDraw } from './infection-draw';
import { TestHelper } from './test.helper';

/** The page of a player, or of a spectator, without a part in the match */
export interface InfectionPage {
    readonly moves: InfectionMoves;
    readonly player: MatchPlayer | null;
}

/** Changes a message of a page as a modified one would, null to send nothing */
export type Tamper = (move: MatchMove) => MatchMove | null;

/**
 * The pages of a match, its first infected drawn, out of a room: every message reaches all of them, one after another. The
 * last page is the one of a spectator
 */
export class InfectionPages {
    /** The time of the chain */
    public at: number = 0;
    public readonly chain: { readonly player: number; readonly message: InfectionMoveMessage; readonly at: number }[] = [];
    /** The messages each page reports, by its player: the spectator comes last */
    public readonly faults: ReadonlyArray<MoveFault[]>;
    public readonly pages: InfectionPage[];
    /** The players whose page makes nothing by itself anymore */
    public readonly gone = new Set<number>();
    public readonly tampers = new Map<number, Tamper>();
    private readonly worlds: ReadonlyArray<World>;

    private constructor(private readonly cipher: ExponentialElGamal, public readonly made: MadeDraw) {
        this.worlds = worldsOf(INFECTION_RULES, this.players);
        this.pages = [...made.players.map((drawPlayer: DrawPlayer, player: number) => this.pageOf(player, drawPlayer)), this.pageOf(null)];
        this.faults = this.pages.map(() => []);
    }

    public static async start(cipher: ExponentialElGamal, players: number): Promise<InfectionPages> {
        return new InfectionPages(cipher, await makeDraw(cipher, players, worldsOf(INFECTION_RULES, players).length));
    }

    public get spectator(): InfectionPage {
        return this.pages[this.players];
    }

    /** What every page knows of the match */
    public get game(): InfectionGameState {
        return this.spectator.moves.game;
    }

    public of(player: number): MatchPlayer {
        return this.pages[player].player as MatchPlayer;
    }

    /** A move of a player, in clear */
    public async send(player: number, move: MatchMove): Promise<void> {
        const sent: MatchMove | null = (this.tampers.get(player) ?? ((same: MatchMove) => same))(move);
        if (sent === null) {
            return;
        }
        const message = TestHelper.cast<InfectionMoveMessage>({ from: `player-${ player }`, ...sent });
        this.chain.push({ player, message, at: this.at });
        for (const [index, page] of this.pages.entries()) {
            this.faults[index].push(...await this.apply(page, index, player, message, this.at));
        }
    }

    /** A move of a player where it meets the other ones, as its page sends it, then what the pages make by themselves */
    public async act(player: number, move: ContactMove): Promise<void> {
        await this.send(player, await this.of(player).sealed(move) as MatchMove);
        await this.settle();
    }

    /** The pages make what they owe the match, until none does */
    public async settle(): Promise<void> {
        for (let moved = true; moved;) {
            moved = false;
            for (let player = 0; player < this.players; player++) {
                const move: MatchMove | null = this.gone.has(player) ? null : await this.of(player).move();
                if (move !== null) {
                    await this.send(player, move);
                    moved = true;
                }
            }
        }
    }

    /** The contact of two players, from its request to its end */
    public async meet(from: number, to: number): Promise<void> {
        await this.act(from, { type: IGGameSessionType.ASK, payload: { to } });
        const meeting = this.of(to).meeting();
        const board = this.pages[to].moves.recordOf(to)?.room?.board ?? this.pages[to].moves.game.hall;
        const { id } = board.requests().find((request: ContactRequest) => request.from === from) as ContactRequest;
        const seal = await this.of(to).contacts.accept(id, from, meeting as NonNullable<typeof meeting>);
        await this.act(to, { type: IGGameSessionType.ACCEPT, payload: { contact: id, seal: seal as NonNullable<typeof seal> } });
    }

    public async heal(player: number): Promise<void> {
        await this.act(player, { type: IGGameSessionType.HEAL, payload: {} });
    }

    /** Some players enter a room, then the first one closes it */
    public async close(room: number, ...players: ReadonlyArray<number>): Promise<void> {
        for (const player of players) {
            await this.send(player, { type: IGGameSessionType.MOVE, payload: { room } });
        }
        await this.send(players[0], { type: IGGameSessionType.CLOSE, payload: { players: this.game.rooms.playersIn(room) } });
    }

    /** Some players leave their room: it opens again, and the pages of its players tell their devices */
    public async leave(...players: ReadonlyArray<number>): Promise<void> {
        for (const player of players) {
            await this.send(player, { type: IGGameSessionType.MOVE, payload: { room: null } });
        }
        await this.settle();
    }

    /** The time of the match is over: the pages disclose their journals, then open the draw, without the players gone */
    public async end(): Promise<void> {
        this.at = 600_000;
        this.pages.forEach(({ moves }: InfectionPage) => moves.game.elapse(this.at));
        await this.settle();
        if (this.game.phase() === InfectionPhase.DISCLOSING) {
            this.pages.forEach(({ moves }: InfectionPage) => moves.game.close());
            await this.settle();
        }
    }

    /**
     * The page of a player reloaded: it applies the chain again
     *
     * @param drawPlayer its secrets, the ones of its tab by default
     */
    public async reload(player: number, drawPlayer: DrawPlayer = this.drawPlayer(player)): Promise<void> {
        const page: InfectionPage = this.pageOf(player, drawPlayer);
        this.pages[player] = page;
        for (const { player: author, message, at } of this.chain) {
            await this.apply(page, player, author, message, at);
        }
        page.moves.game.elapse(this.at);
    }

    /** The part of a player in the draw, its secrets in its tab */
    public drawPlayer(player: number): DrawPlayer {
        return new DrawPlayer(this.made.draw, player, new SecretStore<string>('infection', 'room', `player-${ player }`));
    }

    /** The messages of a type on the chain */
    public messagesOf(type: IGGameSessionType, player?: number): ReadonlyArray<AppMessage> {
        return this.chain.flatMap(({ player: author, message }) => message.type === type && (player === undefined || player === author) ? [message] : []);
    }

    private get players(): number {
        return this.made.players.length;
    }

    /** As the session does: the time of the chain first */
    private apply({ moves }: InfectionPage, index: number, player: number, message: InfectionMoveMessage, at: number): Promise<ReadonlyArray<MoveFault>> {
        moves.recordOf(index)?.room?.elapse(at);
        moves.game.elapse(at);
        return moves.apply(player, message, at);
    }

    private pageOf(player: number | null, drawPlayer?: DrawPlayer): InfectionPage {
        const { draw } = this.made;
        const ledger: ContactLedger = ContactLedger.hall(new Veils(this.cipher, draw.list, draw.thresholdKey.key, this.players), this.worlds, this.players);
        const game = new InfectionGameState(INFECTION_RULES, this.players, { length: 600, victory: VictoryRule.RANKING, threshold: 2 }, 0);
        if (player === null || drawPlayer === undefined) {
            return { moves: new InfectionMoves(game, ledger, draw, null), player: null };
        }
        const envelopes = new PlayerEnvelopes(drawPlayer, player);
        const moves = new InfectionMoves(game, ledger, draw, envelopes);
        return { moves, player: new MatchPlayer(moves, drawPlayer, envelopes) };
    }
}
