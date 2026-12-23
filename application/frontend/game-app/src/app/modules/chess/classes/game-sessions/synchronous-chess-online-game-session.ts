import { computed, Signal, signal } from '@angular/core';
import SynchronousChessGameSession from '@app/modules/chess/classes/game-sessions/synchronous-chess-game-session';
import { commitmentOf, drawSalt } from '@app/modules/commit-reveal/classes/commitment';
import { SealedStore } from '@app/modules/commit-reveal/classes/sealed-store';
import { MatchStart, ReadyMessage } from '@app/modules/game-table/classes/match-start';
import Move from '@app/modules/chess/interfaces/move';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { Room } from '@app/services/room-manager/classes/room/room';
import { BlockChainRouting } from '@app/services/room-manager/classes/room/block-room/block-room';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { logHandlingFailure } from '@app/helpers/received-message-failure.helper';
import { merge, Subscription } from 'rxjs';
import { PieceColor } from '../../enums/piece-color.enum';
import { PieceType } from '../../enums/piece-type.enum';
import { PlayedChessGame, SessionConfiguration } from './played-chess-game';
import { SealedAction, SealedActionKind, SealedTurn, StoredTurn } from './sealed-turn';

export enum SCGameSessionType {
    /** A participant takes the seat of a color, or leaves its seat with no color */
    SEAT = 'SC_GS_seat',
    /** A player is ready to play, or withdraws: the game starts once both players are */
    READY = 'SC_GS_ready',
    /** The commitment of a player to its action of a turn, which stays hidden */
    COMMIT = 'SC_GS_commit',
    /** The action of a player, revealed once every player of the turn is committed */
    REVEAL = 'SC_GS_reveal',
    /** The other seated player or the host frees the seat of a player away, before the game starts */
    UNSEAT = 'SC_GS_unseat',
    /** A player tells the other one stayed away its time while the game waited for it: it loses the game */
    FORFEIT = 'SC_GS_forfeit',
    /** A player clears the table for a new game, once the former one is over */
    REMATCH = 'SC_GS_rematch',
}

export interface SeatMessage {
    color: PieceColor;
}

export interface UnseatMessage {
    color: PieceColor;
    /** The player of the seat, away: a request applied once another one took the seat frees nothing */
    name: string;
}

export interface ForfeitMessage {
    /** The index of the game in the room: a message of a former one is void */
    game: number;
    /** The turns the chain ran when the player claimed the game */
    turn: number;
}

export interface CommitMessage {
    /** The index of the game in the room: a message of a former one is void */
    game: number;
    turn: number;
    /** The SHA-256 of the turn, the color, the action and a salt */
    commitment: string;
}

export interface RevealMessage {
    /** The index of the game in the room: a message of a former one is void */
    game: number;
    turn: number;
    action: SealedAction;
    salt: string;
}

export interface RematchMessage {
    /** The index of the new game in the room, from 0 */
    game: number;
}

export interface ChessPayloads {
    [SCGameSessionType.SEAT]: SeatMessage;
    [SCGameSessionType.READY]: ReadyMessage;
    [SCGameSessionType.COMMIT]: CommitMessage;
    [SCGameSessionType.REVEAL]: RevealMessage;
    [SCGameSessionType.UNSEAT]: UnseatMessage;
    [SCGameSessionType.FORFEIT]: ForfeitMessage;
    [SCGameSessionType.REMATCH]: RematchMessage;
}

type ChessMessage = {
    [Type in keyof ChessPayloads]: AppMessage<Type, ChessPayloads[Type]>;
}[keyof ChessPayloads];

// The game has its own block chain, so the activity of another chain sharing the room (e.g. the chat) never delays it
export const chessBlockChains: BlockChainRouting<ChessPayloads> = {
    [SCGameSessionType.SEAT]: BlockChainName.CHESS,
    [SCGameSessionType.READY]: BlockChainName.CHESS,
    [SCGameSessionType.COMMIT]: BlockChainName.CHESS,
    [SCGameSessionType.REVEAL]: BlockChainName.CHESS,
    [SCGameSessionType.UNSEAT]: BlockChainName.CHESS,
    [SCGameSessionType.FORFEIT]: BlockChainName.CHESS,
    [SCGameSessionType.REMATCH]: BlockChainName.CHESS,
};

/** The requests of the local player sent once: another one waits for the chain to send them back */
const REQUESTS: ReadonlySet<SCGameSessionType> = new Set<SCGameSessionType>([SCGameSessionType.UNSEAT, SCGameSessionType.FORFEIT, SCGameSessionType.REMATCH]);

/** The seconds a player away gets before it loses the game, as the time it gains at poker and at the roulette */
export const CHESS_AWAY_TIME: number = 30;

/**
 * The participants take the seats themselves: the chain orders their requests, so every participant seats the same players,
 * the first request for a free seat getting it. The seats are final once both players are ready, until the game is over:
 * until then, the other seated player or the host frees the seat of a player away. Once the game is over, a player clears
 * the table for a new one, or leaves its seat.
 *
 * The players play at the same time: each one commits to its action first, and reveals it once every player of the turn
 * is committed. Neither the other player, nor the sequencer ordering the messages, can adapt its action to the other one.
 * A player waiting for the other one, away, claims the game once its time is over.
 *
 * Every participant applies the messages in the order of the chain, one after the other: a reveal is checked once the
 * turns before it are run, and the seats, the players ready or a new game once the game before them is over.
 */
export default class SynchronousChessOnlineGameSession extends SynchronousChessGameSession {
    public readonly seatsOpen: Signal<boolean> = computed<boolean>(() => !this.started() || this.played().ended());
    public readonly inMatch: Signal<boolean> = computed<boolean>(() => this.myColor !== PieceColor.NONE && this.started() && !this.game.isGameOver());
    /** The connected participants without a seat */
    public readonly spectatorNumber: Signal<number> = computed<number>(() => {
        const { whitePlayer, blackPlayer } = this.configuration();
        return this.roomService.players().filter(({ name }) => name !== whitePlayer && name !== blackPlayer).length;
    });
    /** The seated players not connected to this page */
    public readonly awayPlayers: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => {
        const connected: ReadonlySet<string> = new Set<string>(this.roomService.players().map(({ name }) => name));
        const { whitePlayer, blackPlayer } = this.configuration();
        return [whitePlayer, blackPlayer].filter((name: string | undefined): name is string => name !== undefined && !connected.has(name));
    });
    /** The players ready: the last one starts the game */
    public readonly matchStart = new MatchStart({
        localName: this.roomService.localPlayer.name,
        defaultSetup: null,
        open: (): boolean => !this.started(),
        enough: (): boolean => this.seated(),
        awayPlayers: (): ReadonlyArray<string> => this.awayPlayers(),
        transmitReady: (message: ReadyMessage): void => this.roomService.transmitMessage(SCGameSessionType.READY, message),
    });
    /** A request of the local player, freeing a seat, claiming the game or a new one, waits for the chain: it is sent once */
    private readonly sending = signal<boolean>(false);
    /** The local player played, the other one is away: once its time is over, the local player claims the game */
    public readonly forfeitClaimable: Signal<boolean> = computed((): boolean => {
        const color: PieceColor = this.myColor;
        return color !== PieceColor.NONE && this.started() && !this.game.isGameOver() && this.game.colorHasPlayed(color)
            && this.awayPlayers().includes(this.playerOf(SynchronousChessOnlineGameSession.opponentOf(color)) as string) && !this.sending();
    });
    public readonly canRematch: Signal<boolean> = computed((): boolean =>
        this.myColor !== PieceColor.NONE && this.seated() && this.played().ended() && !this.sending());
    private store?: SealedStore<StoredTurn>;
    private readonly _seatsTaken = signal<number>(0);
    public readonly seatsTaken: Signal<number> = this._seatsTaken.asReadonly();

    private readonly subscription: Subscription;
    /** The messages apply one after the other, each one awaiting the commitments it checks */
    private queue: Promise<void> = Promise.resolve();

    public constructor(protected readonly roomService: Room<ChessPayloads>) {
        super();
        this.subscription = merge(...Object.values(SCGameSessionType).map((type: SCGameSessionType) => roomService.messenger(type))).subscribe((message: ChessMessage) => {
            const history: boolean = roomService.isHistory(message);
            this.queue = this.queue.then(async () => {
                // A message throwing, its payload being malformed, must not stop the next ones
                await logHandlingFailure(message, this.apply(message));
                const played: PlayedChessGame = this.played();
                played.settle();
                // The turns run, or the end of the game, are heard when the message is live. Counted in the same task as
                // the change, only microtasks apart: no render sees the turn without its count
                played.changed(history);
                const { whitePlayer, blackPlayer } = this.configuration();
                this.matchStart.follow([whitePlayer ?? null, blackPlayer ?? null]);
            });
        });
    }

    private static opponentOf(color: PieceColor): PieceColor {
        return color === PieceColor.WHITE ? PieceColor.BLACK : PieceColor.WHITE;
    }

    public static async commitment(turn: number, color: PieceColor, action: SealedAction, salt: string): Promise<string> {
        return await commitmentOf([turn, color, JSON.stringify(action), salt], ' ');
    }

    /** The id of a stored action: a page reloaded finds the ones of its game, whatever the games before it */
    private static storedId(game: number, turn: number): string {
        return `${ game }:${ turn }`;
    }

    /** The actions committed to and not revealed in the chain yet, kept across the reloads of the page */
    private get sealedTurnStore(): SealedStore<StoredTurn> {
        this.store ??= new SealedStore<StoredTurn>('turns', this.roomService.roomName, this.roomService.localPlayer.name);
        return this.store;
    }

    public get myColor(): PieceColor {
        return this.playerColor(this.roomService.localPlayer.name);
    }

    public get playingColor(): PieceColor {
        return this.started() && !this.game.isGameOver() && !this.game.colorHasPlayed(this.myColor) ? this.myColor : PieceColor.NONE;
    }

    protected playerColor(playerName: string): PieceColor {
        switch (playerName) {
            case this.configuration().whitePlayer:
                return PieceColor.WHITE;
            case this.configuration().blackPlayer:
                return PieceColor.BLACK;
            default:
                return PieceColor.NONE;
        }
    }

    /** Whether both seats are taken */
    private seated(): boolean {
        const { whitePlayer, blackPlayer } = this.configuration();
        return whitePlayer !== undefined && blackPlayer !== undefined;
    }

    /** The player seated on a color */
    private playerOf(color: PieceColor): string | undefined {
        const { whitePlayer, blackPlayer } = this.configuration();
        return color === PieceColor.WHITE ? whitePlayer : blackPlayer;
    }

    public override destroy(): void {
        this.subscription.unsubscribe();
    }

    private async apply(message: ChessMessage): Promise<void> {
        // The request of the local player is in the chain, taken or not: it may send another one
        if (message.from === this.roomService.localPlayer.name && REQUESTS.has(message.type)) {
            this.sending.set(false);
        }

        switch (message.type) {
            case SCGameSessionType.SEAT:
                this.onSeat(message);
                break;
            case SCGameSessionType.READY:
                // The last ready of the players starts the game
                if (this.matchStart.onReady(message.from, message.payload)) {
                    this.played().start(this.configuration());
                }
                break;
            case SCGameSessionType.UNSEAT:
                this.onUnseat(message);
                break;
            case SCGameSessionType.COMMIT:
                await this.onCommit(message);
                break;
            case SCGameSessionType.REVEAL:
                await this.onReveal(message);
                break;
            case SCGameSessionType.FORFEIT:
                this.onForfeit(message);
                break;
            case SCGameSessionType.REMATCH:
                this.onRematch(message);
                break;
        }
    }

    public takeSeat(color: PieceColor): void {
        this.roomService.transmitMessage(SCGameSessionType.SEAT, { color });
    }

    public leaveSeat(): void {
        this.roomService.transmitMessage(SCGameSessionType.SEAT, { color: PieceColor.NONE });
    }

    /** The requests of every participant, the local one included, in the order of the chain */
    private onSeat(message: AppMessage<SCGameSessionType.SEAT, SeatMessage>): void {
        if (!this.seatsOpen()) {
            return;
        }

        const { whitePlayer, blackPlayer } = this.configuration();
        // A participant has a single seat: taking a seat leaves the other one
        const seats: SessionConfiguration = {
            whitePlayer: whitePlayer === message.from ? undefined : whitePlayer,
            blackPlayer: blackPlayer === message.from ? undefined : blackPlayer,
        };

        switch (message.payload.color) {
            case PieceColor.WHITE:
                if (seats.whitePlayer !== undefined) {
                    return;
                }
                seats.whitePlayer = message.from;
                break;
            case PieceColor.BLACK:
                if (seats.blackPlayer !== undefined) {
                    return;
                }
                seats.blackPlayer = message.from;
                break;
            case PieceColor.NONE:
                break;
            default:
                // A malformed request
                return;
        }

        this.setConfiguration(seats);
        // A seat taken live as the page ends catching up is heard. A seat asked again by its player (a second click before
        // the first one came back) is no seat taken
        const held: string | undefined = message.payload.color === PieceColor.WHITE ? whitePlayer : blackPlayer;
        if (message.payload.color !== PieceColor.NONE && held !== message.from && !this.roomService.isHistory(message)) {
            this._seatsTaken.update((taken: number) => taken + 1);
        }
    }

    /** The local player frees the seat of a player away while the seats are open: the other seated player, or the host (the sequencer of the room) */
    public canRelease(color: PieceColor): boolean {
        const name: string | undefined = this.playerOf(color);
        return this.seatsOpen() && name !== undefined && this.awayPlayers().includes(name) && !this.sending()
            && (this.myColor === SynchronousChessOnlineGameSession.opponentOf(color) || this.roomService.sequencer() === this.roomService.localPlayer.name);
    }

    public release(color: PieceColor): void {
        this.sending.set(true);
        this.roomService.transmitMessage(SCGameSessionType.UNSEAT, { color, name: this.playerOf(color) as string });
    }

    /**
     * In the order of the chain, with the seats: the other seated player, or the host as the sequencer of the block of
     * its request, alike on a page replaying the chain. No page can tell when the player was away, as for a timeout
     */
    private onUnseat(message: AppMessage<SCGameSessionType.UNSEAT, UnseatMessage>): void {
        const { color, name } = message.payload;
        const seated: string | undefined = color === PieceColor.WHITE || color === PieceColor.BLACK ? this.playerOf(color) : undefined;

        if (!this.seatsOpen() || seated === undefined || seated !== name
            || (this.playerColor(message.from) !== SynchronousChessOnlineGameSession.opponentOf(color) && this.roomService.sequencedBy(message) !== message.from)) {
            return;
        }

        const { whitePlayer, blackPlayer } = this.configuration();
        this.setConfiguration(color === PieceColor.WHITE ? { whitePlayer: undefined, blackPlayer } : { whitePlayer, blackPlayer: undefined });
    }

    public claimForfeit(): void {
        // Checked again when the clock runs out: the other player may have played or come back meanwhile
        if (!this.forfeitClaimable()) {
            return;
        }

        this.sending.set(true);
        this.roomService.transmitMessage(SCGameSessionType.FORFEIT, { game: this.played().index, turn: this.played().chainTurnCount() });
    }

    /** A seated player clears the table for a new game */
    public rematch(): void {
        // A second click, before the request is in the chain, sends nothing
        if (this.canRematch()) {
            this.sending.set(true);
            this.roomService.transmitMessage(SCGameSessionType.REMATCH, { game: this.played().index + 1 });
        }
    }

    /**
     * A seated player clears the table once the game is over, both seats taken: the first request does, the others name a
     * game cleared already. The new one starts once both players are ready
     */
    private onRematch(message: AppMessage<SCGameSessionType.REMATCH, RematchMessage>): void {
        const played: PlayedChessGame = this.played();

        if (this.playerColor(message.from) !== PieceColor.NONE && this.seated() && played.ended() && message.payload.game === played.index + 1) {
            this.nextGame();
            // Nothing of the new game is committed yet: the actions of a game claimed, never revealed, go. Not while the page
            // catches up, the ones of the game in progress to be played again
            if (!this.roomService.isHistory(message)) {
                this.sealedTurnStore.clear();
            }
        }
    }

    /**
     * A player ends the game of the other one, away while the game waited for it, unless the chain ran the turn before:
     * the first one counts. The claim is void once the late player revealed its action of the turn, when it has no part in
     * it, or when the claimer did not commit to its own. No page can tell when the other one was away, as for a timeout at
     * poker
     */
    private onForfeit(message: AppMessage<SCGameSessionType.FORFEIT, ForfeitMessage>): void {
        const { game, turn } = message.payload;
        const played: PlayedChessGame = this.played();
        const color: PieceColor = played.colorOf(message.from);
        const late: PieceColor = SynchronousChessOnlineGameSession.opponentOf(color);

        if (color === PieceColor.NONE || game !== played.index || played.ended() || turn !== played.chainTurnCount()
            || !played.hasPart(turn, late) || played.revealed.has(`${ turn } ${ late }`)
            || (played.hasPart(turn, color) && !played.commitments.has(turn, color))) {
            return;
        }

        this.endByForfeit(late);
    }

    public move(move: Move | null): void {
        this.play({ kind: SealedActionKind.MOVE, move });
    }

    public promote(pieceType: PieceType): void {
        this.play({ kind: SealedActionKind.PROMOTION, pieceType });
    }

    /** Plays the action locally at once, and commits to it */
    private play(action: SealedAction): void {
        const color: PieceColor = this.playingColor;
        const played: PlayedChessGame = this.played();
        const { index: game, turnCount: turn } = played;
        const colors: ReadonlyArray<PieceColor> = [PieceColor.WHITE, PieceColor.BLACK].filter((playing: PieceColor) => !this.game.colorHasPlayed(playing));

        if (color !== PieceColor.NONE && this.runAction(color, action)) {
            const stored: StoredTurn = { game, turn, colors, action, salt: drawSalt() };
            this.sealedTurnStore.save(SynchronousChessOnlineGameSession.storedId(game, turn), stored);
            const sealedTurn: SealedTurn = { ...stored, revealed: false };
            played.sealedTurns.set(turn, sealedTurn);
            void this.commit(sealedTurn, color);
            // A turn the local player plays alone runs at once, out of the reveals: heard as a live one
            played.changed(false);
        }
    }

    private async commit(sealedTurn: SealedTurn, color: PieceColor): Promise<void> {
        const commitment: string = await SynchronousChessOnlineGameSession.commitment(sealedTurn.turn, color, sealedTurn.action, sealedTurn.salt);
        this.roomService.transmitMessage(SCGameSessionType.COMMIT, { game: sealedTurn.game, turn: sealedTurn.turn, commitment });
    }

    private runAction(color: PieceColor, action: SealedAction): boolean {
        return action.kind === SealedActionKind.MOVE ? this.runMove(color, action.move) : this.runPromotion(color, action.pieceType);
    }

    /** The commitments of every player, the local one included */
    private async onCommit(message: AppMessage<SCGameSessionType.COMMIT, CommitMessage>): Promise<void> {
        const { game, turn, commitment } = message.payload;
        const played: PlayedChessGame = this.played();
        const color: PieceColor = played.colorOf(message.from);

        // A player can not change its action once committed. One sent before the start counts for nothing: recorded, it
        // would keep its player from playing the turn
        if (color === PieceColor.NONE || game !== played.index || played.ended() || !played.commitments.record(turn, color, commitment)) {
            return;
        }

        // A commitment of the local player it did not play in this page: the page was reloaded since
        if (message.from === this.roomService.localPlayer.name && !played.sealedTurns.has(turn)) {
            await this.restore(turn, color, commitment);
        }
        this.revealCommittedTurns();
    }

    /** The action of a commitment of the local player, stored before the reload of the page */
    private async restore(turn: number, color: PieceColor, commitment: string): Promise<void> {
        const played: PlayedChessGame = this.played();
        const stored: Readonly<StoredTurn> | undefined = this.sealedTurnStore.get(SynchronousChessOnlineGameSession.storedId(played.index, turn));

        if (stored && commitment === await SynchronousChessOnlineGameSession.commitment(turn, color, stored.action, stored.salt)) {
            played.restoredTurns.set(turn, { ...stored, revealed: false });
            this.playRestoredTurns();
        }
    }

    /** The restored actions of the current turn, the next turn may be restored too once a turn played alone is run */
    private playRestoredTurns(): void {
        const played: PlayedChessGame = this.played();

        for (let sealedTurn = played.restoredTurns.get(played.turnCount); sealedTurn; sealedTurn = played.restoredTurns.get(played.turnCount)) {
            played.restoredTurns.delete(sealedTurn.turn);
            played.sealedTurns.set(sealedTurn.turn, sealedTurn);
            this.runRevealedAction(this.myColor, sealedTurn.action);
        }

        this.revealCommittedTurns();
    }

    /** In the order of the turns */
    private revealCommittedTurns(): void {
        const { sealedTurns, commitments }: PlayedChessGame = this.played();

        for (const sealedTurn of sealedTurns.values()) {
            if (!sealedTurn.revealed && commitments.hasAll(sealedTurn.turn, sealedTurn.colors)) {
                sealedTurn.revealed = true;
                const { game, turn, action, salt } = sealedTurn;
                this.roomService.transmitMessage(SCGameSessionType.REVEAL, { game, turn, action, salt });
            }
        }
    }

    /** The reveals of every player, the local one included */
    private async onReveal(message: AppMessage<SCGameSessionType.REVEAL, RevealMessage>): Promise<void> {
        const { game, turn } = message.payload;
        const played: PlayedChessGame = this.played();
        const color: PieceColor = played.colorOf(message.from);

        if (message.from === this.roomService.localPlayer.name) {
            // In the chain: a reload does not need it anymore
            this.sealedTurnStore.remove(SynchronousChessOnlineGameSession.storedId(game, turn));
        }

        // The action of a player back once its game was claimed, or a new one started, is no cheat: it is not checked
        if (color !== PieceColor.NONE && game === played.index && !played.ended()) {
            await this.applyReveal(message, color);
            this.playRestoredTurns();
        }
    }

    private async applyReveal(message: AppMessage<SCGameSessionType.REVEAL, RevealMessage>, color: PieceColor): Promise<void> {
        const { turn, action, salt } = message.payload;
        const played: PlayedChessGame = this.played();

        // The local player ran the actions it played at once, not the ones of a previous session replayed after a reload
        if (message.from === this.roomService.localPlayer.name && played.sealedTurns.has(turn)) {
            played.revealed.add(`${ turn } ${ color }`);
            return;
        }

        const isCommitted: boolean = played.commitments.get(turn, color) === await SynchronousChessOnlineGameSession.commitment(turn, color, action, salt);

        // A player reloading the page may not know its reveal is in the chain already, and reveal it again
        if (isCommitted && (turn < played.turnCount || (turn === played.turnCount && this.game.colorHasPlayed(color)))) {
            return;
        }

        // The action must be the one committed to, for the current turn of the chain: this page may have run one more, played
        // by the local player and not revealed yet, which the other pages have not
        if (turn !== played.chainTurnCount() || !isCommitted) {
            this.roomService.reportCheat(message, CheatReason.INVALID_REVEAL);
        } else if (!this.runRevealedAction(color, action)) {
            this.roomService.reportCheat(message, CheatReason.ILLEGAL_MOVE);
        } else {
            played.revealed.add(`${ turn } ${ color }`);
        }
    }

    // A revealed or a restored action does not come from the interface of this page: the game may throw on it
    private runRevealedAction(color: PieceColor, action: SealedAction): boolean {
        try {
            return this.runAction(color, action);
        } catch {
            return false;
        }
    }
}
