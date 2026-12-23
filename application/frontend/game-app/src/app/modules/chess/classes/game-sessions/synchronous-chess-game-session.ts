import { computed, Signal, signal } from '@angular/core';
import { FenBoard } from '@app/modules/chess/types/fen-board';
import { MatchStart } from '@app/modules/game-table/classes/match-start';
import SynchronousChessGame from '../games/synchronous-chess-game';
import CoordinateMove from '../../interfaces/CoordinateMove';
import Move from '../../interfaces/move';
import { PieceColor } from '../../enums/piece-color.enum';
import ChessBoardHelper from '@app/modules/chess/helpers/chess-board-helper';
import { PieceType } from '../../enums/piece-type.enum';
import { LiveTurns, PlayedChessGame, SessionConfiguration } from './played-chess-game';

export default abstract class SynchronousChessGameSession {

    private readonly _played = signal<PlayedChessGame>(new PlayedChessGame(0));
    /** The game in progress, else the latest */
    protected readonly played: Signal<PlayedChessGame> = this._played.asReadonly();
    private readonly _pastGames = signal<ReadonlyArray<Readonly<PlayedChessGame>>>([]);
    /** The games over before the one in progress, the first one first */
    public readonly pastGames: Signal<ReadonlyArray<Readonly<PlayedChessGame>>> = this._pastGames.asReadonly();
    public readonly board: Signal<FenBoard> = computed((): FenBoard => this._played().game.fenBoard());
    public readonly movePreview: Signal<Readonly<CoordinateMove> | undefined> = computed((): Readonly<CoordinateMove> | undefined => this._played().movePreview());
    /** Both players were ready: the seats are final until the game is over */
    public readonly started: Signal<boolean> = computed((): boolean => this._played().started());
    /** The players ready, none out of a room */
    public abstract readonly matchStart: MatchStart | null;
    private readonly _configuration = signal<Readonly<SessionConfiguration>>({});
    public readonly configuration = this._configuration.asReadonly();
    public abstract readonly spectatorNumber: Signal<number>;
    /** Whether the participants may take or leave a seat: until both players are ready, and once the game is over */
    public abstract readonly seatsOpen: Signal<boolean>;
    /** The local player plays the game in progress: seated, the game started and not over. Leaving it asks to confirm */
    public abstract readonly inMatch: Signal<boolean>;
    /** The seated players not connected to this page */
    public abstract readonly awayPlayers: Signal<ReadonlyArray<string>>;
    /** A seated player starts a new game once the former one is over, both seats taken */
    public abstract readonly canRematch: Signal<boolean>;
    /** The local player waits for the other one, away, during the game: once its time is over, it claims the game */
    public abstract readonly forfeitClaimable: Signal<boolean>;
    /**
     * The turns run live, counted for the page to hear them, and the game the history of the room left, which a page
     * reloaded or a participant joining late catches up with
     */
    public readonly liveTurns: Signal<Readonly<LiveTurns>> = computed((): Readonly<LiveTurns> => this._played().liveTurns());
    /** The seats taken live, out of the history of the room: each one is heard */
    public abstract readonly seatsTaken: Signal<number>;

    public abstract myColor: PieceColor;

    public abstract get playingColor(): PieceColor;

    /** The game in progress, else the latest */
    public get game(): SynchronousChessGame {
        return this._played().game;
    }

    /** The table is cleared for a new game, the former one kept */
    protected nextGame(): void {
        this._pastGames.update((games: ReadonlyArray<Readonly<PlayedChessGame>>) => [...games, this._played()]);
        this._played.set(new PlayedChessGame(this._pastGames().length));
    }

    protected setConfiguration(configuration: Readonly<SessionConfiguration>): void {
        this._configuration.set(configuration);
    }

    protected runMove(color: PieceColor, move: Move | null): boolean {
        if (move !== null && ChessBoardHelper.pieceColor(ChessBoardHelper.getFenPiece(this.game.fenBoard(), move.from)) !== color) {
            return false;
        }

        if (!this.game.registerMove(move, color)) {
            return false;
        }

        if (move !== null && color === this.myColor) {
            this._played().movePreview.set(ChessBoardHelper.fromMoveToCoordinateMove(move));
        }

        if (this.game.runTurn()) {
            this._played().turnCount++;
            this._played().movePreview.set(undefined);
        }

        return true;
    }

    /** The game ends by the forfeit of a player away: the move the local player previewed shows no more */
    protected endByForfeit(loser: PieceColor): void {
        this.game.forfeit(loser);
        this._played().movePreview.set(undefined);
    }

    protected runPromotion(color: PieceColor, pieceType: PieceType): boolean {

        if (!this.game.promote(pieceType, color)) {
            return false;
        }

        if (this.game.runTurn()) {
            this._played().turnCount++;
        }

        return true;
    }

    public abstract takeSeat(color: PieceColor): void;
    public abstract leaveSeat(): void;
    /** Whether the local player may free the seat of a color, its player away */
    public abstract canRelease(color: PieceColor): boolean;
    public abstract release(color: PieceColor): void;
    public abstract claimForfeit(): void;
    public abstract rematch(): void;
    public abstract move(move: Move | null): void;
    public abstract promote(pieceType: PieceType): void;
    public abstract destroy(): void;
}
