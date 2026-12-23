import { Signal, WritableSignal } from '@angular/core';
import { PlayedChessGame, SessionConfiguration } from '@app/modules/chess/classes/game-sessions/played-chess-game';
import SynchronousChessGameSession from '@app/modules/chess/classes/game-sessions/synchronous-chess-game-session';
import SynchronousChessGame from '@app/modules/chess/classes/games/synchronous-chess-game';
import { GameResult } from '@app/modules/chess/classes/games/game-result';
import Turn from '@app/modules/chess/classes/turns/turn';
import { FenBoard } from '@app/modules/chess/types/fen-board';
import { TestHelper } from './test.helper';

interface SynchronousChessGameState {
    readonly _fenBoard: WritableSignal<FenBoard>;
    readonly _turn: WritableSignal<Turn>;
    readonly _oldTurn: WritableSignal<Turn | null>;
    readonly _isWhiteInCheck: WritableSignal<boolean>;
    readonly _isWhiteInCheckmate: WritableSignal<boolean>;
    readonly _isBlackInCheck: WritableSignal<boolean>;
    readonly _isBlackInCheckmate: WritableSignal<boolean>;
    readonly _result: WritableSignal<GameResult | null>;
}

interface SynchronousChessGameSessionState {
    /** The game in progress, else the latest */
    readonly played: Signal<PlayedChessGame>;
    setConfiguration(configuration: Readonly<SessionConfiguration>): void;
}

/**
 * Gives access to the writable state of a game, to put it in a given situation
 */
export function gameState(game: SynchronousChessGame): SynchronousChessGameState {
    return TestHelper.cast<SynchronousChessGameState>(game);
}

/**
 * Gives access to the writable state of a game session, to put it in a given situation
 */
export function sessionState(session: SynchronousChessGameSession): SynchronousChessGameSessionState {
    return TestHelper.cast<SynchronousChessGameSessionState>(session);
}
