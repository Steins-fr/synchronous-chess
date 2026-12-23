import { computed, Signal, signal } from '@angular/core';
import { SealedCommitments } from '@app/modules/commit-reveal/classes/sealed-commitments';
import { PieceColor } from '../../enums/piece-color.enum';
import CoordinateMove from '../../interfaces/CoordinateMove';
import { FenBoard } from '../../types/fen-board';
import { GameEndReason } from '../games/game-result';
import SynchronousChessGame from '../games/synchronous-chess-game';
import { SealedTurn } from './sealed-turn';

/** The players seated at the board */
export interface SessionConfiguration {
    whitePlayer?: string;
    blackPlayer?: string;
}

/** The turns run live, as a page hears them: from the game the history of the room left, whose turns are not heard */
export interface LiveTurns {
    /** The changes of the game made live, out of the history of the room: a turn run, or its end */
    readonly count: number;
    /** The turns the history of the room ran, and the board it left: the turns run live start from them */
    readonly history: number;
    readonly board: FenBoard;
}

/**
 * A game of the room: its board, its players, and what the chain told of its turns. A new game starts from its own: a
 * message of a former one never reaches it.
 */
export class PlayedChessGame {
    public readonly game = new SynchronousChessGame();
    public readonly movePreview = signal<Readonly<CoordinateMove> | undefined>(undefined);
    private readonly _players = signal<Readonly<SessionConfiguration> | null>(null);
    /** The players of the game, once both are ready: the seats may change once it is over */
    public readonly players: Signal<Readonly<SessionConfiguration> | null> = this._players.asReadonly();
    public readonly started: Signal<boolean> = computed((): boolean => this._players() !== null);
    private readonly _ended = signal<boolean>(false);
    /**
     * The chain holds the end of the game: every page tells it at the same message, while the page of a player who ran the
     * last turn alone sees its board over before
     */
    public readonly ended: Signal<boolean> = this._ended.asReadonly();

    /** The number of turns run, the same for every participant applying the same moves */
    public turnCount: number = 0;
    /** The first commitment of each player for each turn, by turn and color */
    public readonly commitments = new SealedCommitments<number>();
    /**
     * The actions the local player played in this session, by turn: a turn played alone runs at once, so the next turn
     * may be played before the commitments of the previous one are in the chain. They are kept once revealed, the
     * reveals of the other turns being the ones of a previous session, replayed after a reload of the page.
     */
    public readonly sealedTurns = new Map<number, SealedTurn>();
    /** The reveals the chain delivered, by `turn color`: the turns it ran, whatever the local player ran ahead */
    public readonly revealed = new Set<string>();
    /** The actions committed to before a reload of the page, played once the game reaches their turn */
    public readonly restoredTurns = new Map<number, SealedTurn>();

    private readonly _liveTurns = signal<Readonly<LiveTurns>>({ count: 0, history: 0, board: this.game.fenBoard() });
    public readonly liveTurns: Signal<Readonly<LiveTurns>> = this._liveTurns.asReadonly();
    // The turns run and the end of the game the latest change counted: a change counted by the local player, at its play,
    // is not counted again by a reveal handled meanwhile
    private counted: Readonly<{ turns: number; over: boolean }> = { turns: 0, over: false };

    /** @param index the index of the game in the room, which its messages tell */
    public constructor(public readonly index: number) {}

    /** Both players are ready: the game starts with them */
    public start(players: Readonly<SessionConfiguration>): void {
        this._players.set(players);
    }

    /** The color of a player of the game, whatever the seats once it is over */
    public colorOf(name: string): PieceColor {
        const players: Readonly<SessionConfiguration> | null = this._players();

        if (players?.whitePlayer === name) {
            return PieceColor.WHITE;
        }
        return players?.blackPlayer === name ? PieceColor.BLACK : PieceColor.NONE;
    }

    /** The turns the chain ran: the turns of the local player whose reveals are not all in the chain yet ran on this page only */
    public chainTurnCount(): number {
        const ahead: number = [...this.sealedTurns.values()].filter(({ turn, colors }: SealedTurn) =>
            turn < this.turnCount && colors.some((color: PieceColor) => !this.revealed.has(`${ turn } ${ color }`))).length;
        return this.turnCount - ahead;
    }

    /**
     * Whether a color plays in a turn of the chain. A turn this page ran ahead is one the local player played, its colors
     * kept; in the turn in progress, a color having played without a reveal in the chain nor a turn of the local player
     * has no part in it
     */
    public hasPart(turn: number, color: PieceColor): boolean {
        const played: boolean = this.sealedTurns.get(turn)?.colors.includes(color) ?? false;
        return turn < this.turnCount ? played : !this.game.colorHasPlayed(color) || this.revealed.has(`${ turn } ${ color }`) || played;
    }

    /** A message of the chain is applied: whether it ended the game, the turns of the board being the ones of the chain */
    public settle(): void {
        this._ended.set(this.game.result()?.reason === GameEndReason.AWAY || (this.game.isGameOver() && this.chainTurnCount() === this.turnCount));
    }

    /**
     * The turns a change of the game ran, or its end: a live change is counted, for the page to hear it; a change of the
     * history of the room moves the start of the turns heard past it, with the board it left. The page then needs not
     * render the end of the history before the first live change: it hears it from there whatever the render
     */
    public changed(history: boolean): void {
        const turns: number = this.turnCount;
        const over: boolean = this.game.isGameOver();
        if (turns === this.counted.turns && over === this.counted.over) {
            return;
        }

        this.counted = { turns, over };
        this._liveTurns.update((live: Readonly<LiveTurns>): Readonly<LiveTurns> => history
            ? { ...live, history: this.game.playedTurns().length, board: this.game.fenBoard() }
            : { ...live, count: live.count + 1 });
    }
}
