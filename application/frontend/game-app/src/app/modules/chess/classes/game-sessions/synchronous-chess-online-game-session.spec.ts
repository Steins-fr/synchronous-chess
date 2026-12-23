import SynchronousChessOnlineGameSession, {
    ChessPayloads,
    CommitMessage,
    ForfeitMessage,
    RevealMessage,
    SCGameSessionType,
} from './synchronous-chess-online-game-session';
import { SealedAction, SealedActionKind, StoredTurn } from './sealed-turn';
import { SealedStore } from '@app/modules/commit-reveal/classes/sealed-store';
import { PlayedChessGame, SessionConfiguration } from './played-chess-game';
import PromotionTurn from '../turns/promotion-turn';
import SyncTurn from '../turns/sync-turn';
import { PieceColor } from '../../enums/piece-color.enum';
import { PieceType } from '../../enums/piece-type.enum';
import Move, { FenColumn, FenRow } from '../../interfaces/move';
import ChessBoardHelper from '../../helpers/chess-board-helper';
import { FenPiece } from '../../enums/fen-piece.enum';
import { FenBoard } from '../../types/fen-board';
import { Room } from '@app/services/room-manager/classes/room/room';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { gameState, sessionState } from '@testing/chess-state.helper';
import { boardWith } from '@testing/fen-board.helper';
import { getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { GameEndReason, GameResult } from '../games/game-result';
import { TestHelper } from '@testing/test.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const e2e4: Move = { from: [FenColumn.E, FenRow._2], to: [FenColumn.E, FenRow._4] };
const e7e5: Move = { from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] };
const d7d5: Move = { from: [FenColumn.D, FenRow._7], to: [FenColumn.D, FenRow._5] };
const f2f3: Move = { from: [FenColumn.F, FenRow._2], to: [FenColumn.F, FenRow._3] };
const g2g4: Move = { from: [FenColumn.G, FenRow._2], to: [FenColumn.G, FenRow._4] };
const d8h4: Move = { from: [FenColumn.D, FenRow._8], to: [FenColumn.H, FenRow._4] };
const MATE: GameResult = { winner: PieceColor.BLACK, reason: GameEndReason.CHECKMATE };
const d2d4: Move = { from: [FenColumn.D, FenRow._2], to: [FenColumn.D, FenRow._4] };

function turnCount(session: SynchronousChessOnlineGameSession): number {
    return sessionState(session).played().turnCount;
}

function promotionOfWhite(session: SynchronousChessOnlineGameSession): void {
    gameState(session.game)._turn.set(new PromotionTurn({
        whiteFenCoordinate: [FenColumn.A, FenRow._8],
        blackFenCoordinate: null,
        whitePiece: null,
        blackPiece: null,
    }, new SyncTurn()));
}

/** The game started by a and b, without a message in the chain */
function configure(session: SynchronousChessOnlineGameSession): void {
    const players: SessionConfiguration = { whitePlayer: 'a', blackPlayer: 'b' };
    sessionState(session).setConfiguration(players);
    sessionState(session).played().start(players);
}

/** Every page applied the messages delivered, and the ones they made the pages send */
async function applied(hub: RoomHub<ChessPayloads>, sessions: Iterable<SynchronousChessOnlineGameSession>): Promise<void> {
    let delivered: number;
    do {
        delivered = hub.delivered.length;
        // The commitments of the actions just played are on their way
        await new Promise((resolve) => setTimeout(resolve, 10));
        await Promise.all([...sessions].map((session: SynchronousChessOnlineGameSession) => session['queue']));
    } while (hub.delivered.length !== delivered);
}

describe('SynchronousChessOnlineGameSession', () => {
    let hub: RoomHub<ChessPayloads>;
    let white: SynchronousChessOnlineGameSession;
    let black: SynchronousChessOnlineGameSession;
    let spectator: SynchronousChessOnlineGameSession;
    let sessions: SynchronousChessOnlineGameSession[];

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<ChessPayloads>();
        white = new SynchronousChessOnlineGameSession(hub.room('a'));
        black = new SynchronousChessOnlineGameSession(hub.room('b'));
        spectator = new SynchronousChessOnlineGameSession(hub.room('c'));
        sessions = [white, black, spectator];
        sessions.forEach(configure);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** A message of a player, as a cheating client would send it */
    async function sealed(from: string, color: PieceColor, action: SealedAction, options: { turn?: number; revealedTurn?: number; revealedAction?: SealedAction } = {}): Promise<void> {
        const { turn = 0, revealedTurn = turn, revealedAction = action } = options;
        const commit: CommitMessage = { game: 0, turn, commitment: await SynchronousChessOnlineGameSession.commitment(turn, color, action, 'salt') };
        const reveal: RevealMessage = { game: 0, turn: revealedTurn, action: revealedAction, salt: 'salt' };
        hub.send({ from, type: SCGameSessionType.COMMIT, payload: commit });
        hub.send({ from, type: SCGameSessionType.REVEAL, payload: reveal });
    }

    test('should commit to the turn, the color, the action and the salt, in this order', async () => {
        await expect(SynchronousChessOnlineGameSession.commitment(0, PieceColor.WHITE, { kind: SealedActionKind.MOVE, move: null }, 'salt'))
            .resolves.toEqual('8761b3a5f16a26dfd1b2906df79c09b9b0628949fa1136d7074d03e1a87bea84');
    });

    test('should let each seated player play its color once, until the next turn', () => {
        // Then
        expect(white.playingColor).toEqual(PieceColor.WHITE);
        expect(black.playingColor).toEqual(PieceColor.BLACK);
        expect(spectator.playingColor).toEqual(PieceColor.NONE);

        // When
        white.move(e2e4);

        // Then
        expect(white.playingColor).toEqual(PieceColor.NONE);
        expect(black.playingColor).toEqual(PieceColor.BLACK);
    });

    test('should let no one play once the game ended', () => {
        // When
        gameState(white.game)._result.set({ winner: PieceColor.NONE, reason: GameEndReason.STALEMATE });

        // Then
        expect(white.playingColor).toEqual(PieceColor.NONE);
    });

    test('should hide the move of a player until the other one is committed', async () => {
        // When
        white.move(e2e4);

        // Then only a commitment is sent, the move of white stays unknown
        await vi.waitFor(() => expect(hub.types()).toEqual([SCGameSessionType.COMMIT]));
        expect(black.game.colorHasPlayed(PieceColor.WHITE)).toEqual(false);
        expect(white.game.colorHasPlayed(PieceColor.WHITE)).toEqual(true);

        // When
        black.move(e7e5);

        // Then both reveal, and every participant runs the same turn
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        expect(hub.types()).toEqual([SCGameSessionType.COMMIT, SCGameSessionType.COMMIT, SCGameSessionType.REVEAL, SCGameSessionType.REVEAL]);
        expect(black.board()).toEqual(white.board());
        expect(spectator.board()).toEqual(white.board());
        expect(white.board()).not.toEqual(ChessBoardHelper.createFenBoard());
        expect(hub.reports).toEqual([]);
    });

    test('should play the promotions the same way, revealing at once a turn played alone', async () => {
        // Given a promotion of white only
        sessions.forEach(promotionOfWhite);

        // When
        white.promote(PieceType.QUEEN);

        // Then
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        expect(hub.types()).toEqual([SCGameSessionType.COMMIT, SCGameSessionType.REVEAL]);
        expect(spectator.board()).toEqual(white.board());
        expect(hub.reports).toEqual([]);
    });

    test('should reveal a turn played alone, after the next turn is played', async () => {
        // Given a promotion of white only, followed by a turn of both players
        sessions.forEach(promotionOfWhite);

        // When white plays both turns before its commitments are in the chain
        white.promote(PieceType.QUEEN);
        white.move(e2e4);
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        black.move(e7e5);

        // Then
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([2, 2, 2]));
        expect(black.board()).toEqual(white.board());
        expect(spectator.board()).toEqual(white.board());
        expect(hub.reports).toEqual([]);
    });

    test('should refuse on every page a reveal of the next turn, ahead of the one a player played alone', async () => {
        const action: SealedAction = { kind: SealedActionKind.MOVE, move: e7e5 };
        const reveal: AppMessage = { from: 'b', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 1, action, salt: 'salt' } };
        // Given white promotes alone, its messages waiting for the chain: its page runs the turn at once
        sessions.forEach(promotionOfWhite);
        hub.hold('a');
        white.promote(PieceType.QUEEN);
        await applied(hub, sessions);
        expect(sessions.map(turnCount)).toEqual([1, 0, 0]);

        // When black guesses the promotion, and plays the next turn before its reveal
        hub.send({ from: 'b', type: SCGameSessionType.COMMIT, payload: { game: 0, turn: 1, commitment: await SynchronousChessOnlineGameSession.commitment(1, PieceColor.BLACK, action, 'salt') } });
        hub.send(reveal);
        await applied(hub, sessions);

        // Then
        expect(hub.reports.every(([, , reason]) => reason === CheatReason.INVALID_REVEAL)).toEqual(true);
        expect(new Set(hub.reports.map(([reporter]) => reporter))).toEqual(new Set(['a', 'b', 'c']));
        expect(sessions.map((session) => session.game.colorHasPlayed(PieceColor.BLACK))).toEqual([false, true, true]);

        // When the turn of white is in the chain, black reveals its action
        hub.release();
        await applied(hub, sessions);
        hub.send(reveal);
        white.move(e2e4);
        await applied(hub, sessions);

        // Then
        expect(sessions.map(turnCount)).toEqual([2, 2, 2]);
        expect([black.board(), spectator.board()]).toEqual([white.board(), white.board()]);
        expect(hub.reports).toHaveLength(3);
    });

    /** White reloads the page: a new session, to which the chain delivers again its messages */
    function reloadWhite(messages?: ReadonlyArray<AppMessage>, prepare: (session: SynchronousChessOnlineGameSession) => void = () => undefined): SynchronousChessOnlineGameSession {
        white.destroy();
        const room: Room<ChessPayloads> = hub.room('a');
        const reloaded: SynchronousChessOnlineGameSession = new SynchronousChessOnlineGameSession(room);
        configure(reloaded);
        prepare(reloaded);
        hub.replay(room, messages);
        return reloaded;
    }

    function delivered(type: SCGameSessionType, turn: number): AppMessage {
        return hub.delivered.find((message: AppMessage) => message.from === 'a' && message.type === type && TestHelper.cast<CommitMessage>(message.payload).turn === turn) as AppMessage;
    }

    test('should replay its own moves once the page is reloaded', async () => {
        // Given a turn played, and an action of a previous game in a room of the same name
        white.move(e2e4);
        black.move(e7e5);
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        new SealedStore<StoredTurn>('turns', 'room', 'a').save('0:0', { game: 0, turn: 0, colors: [PieceColor.WHITE, PieceColor.BLACK], action: { kind: SealedActionKind.MOVE, move: d2d4 }, salt: 'previous game' });

        // When
        const reloaded: SynchronousChessOnlineGameSession = reloadWhite();

        // Then
        await vi.waitFor(() => expect(turnCount(reloaded)).toEqual(1));
        expect(reloaded.board()).toEqual(black.board());
        // The history of the game rebuilt by the replay of the chain
        expect(reloaded.game.playedTurns()).toHaveLength(1);
        expect(reloaded.game.playedTurns()).toEqual(black.game.playedTurns());
        expect(hub.reports).toEqual([]);
        // The turn run by the history of the room, which the reloaded page does not hear: the pages playing live do
        await vi.waitFor(() => expect(reloaded.liveTurns()).toEqual({ count: 0, history: 1, board: black.board() }));
        expect(sessions.map((session: SynchronousChessOnlineGameSession) => session.liveTurns().count)).toEqual([1, 1, 1]);
        expect(sessions.map((session: SynchronousChessOnlineGameSession) => session.liveTurns().history)).toEqual([0, 0, 0]);

        // When it plays the next turn
        reloaded.move(d2d4);

        // Then: no turn run until black plays
        await vi.waitFor(() => expect(hub.delivered.at(-1)).toEqual(expect.objectContaining({ from: 'a', type: SCGameSessionType.COMMIT, payload: expect.objectContaining({ turn: 1 }) })));
        expect(reloaded.liveTurns().count).toEqual(0);
    });

    test('should reveal after a reload the action committed to before', async () => {
        // Given white committed, black did not play yet
        white.move(e2e4);
        await vi.waitFor(() => expect(hub.types()).toEqual([SCGameSessionType.COMMIT]));

        // When
        const reloaded: SynchronousChessOnlineGameSession = reloadWhite();

        // Then white plays its stored action again, without committing again
        await vi.waitFor(() => expect(reloaded.game.colorHasPlayed(PieceColor.WHITE)).toEqual(true));
        expect(hub.types()).toEqual([SCGameSessionType.COMMIT]);

        // When
        black.move(e7e5);

        // Then
        await vi.waitFor(() => expect([reloaded, black, spectator].map(turnCount)).toEqual([1, 1, 1]));
        expect(black.board()).toEqual(reloaded.board());
        expect(spectator.board()).toEqual(reloaded.board());
        expect(hub.reports).toEqual([]);
        expect(new SealedStore<StoredTurn>('turns', 'room', 'a').get('0:0')).toBeUndefined();
    });

    test('should play a restored action once the game reaches its turn', async () => {
        // Given white played a promotion alone, revealed it, then committed to the next turn
        sessions.forEach(promotionOfWhite);
        white.promote(PieceType.QUEEN);
        white.move(e2e4);
        await vi.waitFor(() => expect(hub.types()).toHaveLength(3));

        // When white reloads, the chain having ordered its second commitment before its reveal
        const reloaded: SynchronousChessOnlineGameSession = reloadWhite([
            delivered(SCGameSessionType.COMMIT, 0),
            delivered(SCGameSessionType.COMMIT, 1),
            delivered(SCGameSessionType.REVEAL, 0),
        ], promotionOfWhite);

        // Then
        await vi.waitFor(() => expect(reloaded.game.colorHasPlayed(PieceColor.WHITE)).toEqual(true));
        expect(turnCount(reloaded)).toEqual(1);

        // When
        black.move(e7e5);

        // Then
        await vi.waitFor(() => expect([reloaded, black, spectator].map(turnCount)).toEqual([2, 2, 2]));
        expect(black.board()).toEqual(reloaded.board());
        expect(reloaded.game.playedTurns()).toHaveLength(2);
        expect(reloaded.game.playedTurns()).toEqual(black.game.playedTurns());
        expect(spectator.game.playedTurns()).toEqual(black.game.playedTurns());
        expect(hub.reports).toEqual([]);
    });

    test('should ignore a reveal sent again, by a player who reloaded the page', async () => {
        // Given
        const whiteAction: SealedAction = { kind: SealedActionKind.MOVE, move: e2e4 };
        const blackAction: SealedAction = { kind: SealedActionKind.MOVE, move: e7e5 };
        const whiteReveal: AppMessage = { from: 'a', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 0, action: whiteAction, salt: 'salt' } };
        hub.send({ from: 'a', type: SCGameSessionType.COMMIT, payload: { game: 0, turn: 0, commitment: await SynchronousChessOnlineGameSession.commitment(0, PieceColor.WHITE, whiteAction, 'salt') } });
        hub.send({ from: 'b', type: SCGameSessionType.COMMIT, payload: { game: 0, turn: 0, commitment: await SynchronousChessOnlineGameSession.commitment(0, PieceColor.BLACK, blackAction, 'salt') } });

        // When white reveals again during the turn, then once it is run
        hub.send(whiteReveal);
        hub.send(whiteReveal);
        hub.send({ from: 'b', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 0, action: blackAction, salt: 'salt' } });
        hub.send(whiteReveal);

        // Then
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        await applied(hub, sessions);
        expect(hub.reports).toEqual([]);
    });

    test('should count once a turn the local player plays alone while a reveal sent again is checked', async () => {
        // Given a turn run, then a promotion of black only
        const whiteAction: SealedAction = { kind: SealedActionKind.MOVE, move: e2e4 };
        await sealed('a', PieceColor.WHITE, whiteAction);
        await sealed('b', PieceColor.BLACK, { kind: SealedActionKind.MOVE, move: e7e5 });
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        gameState(black.game)._turn.set(new PromotionTurn({
            whiteFenCoordinate: null,
            blackFenCoordinate: [FenColumn.A, FenRow._1],
            whitePiece: null,
            blackPiece: null,
        }, new SyncTurn()));
        expect(black.liveTurns().count).toEqual(1);
        // The commitment of the reveal sent again is checked until released
        let release: () => void = () => undefined;
        const checked: Promise<void> = new Promise<void>((resolve) => release = resolve);
        const commitment = SynchronousChessOnlineGameSession.commitment;
        vi.spyOn(SynchronousChessOnlineGameSession, 'commitment').mockImplementation(async (turn: number, color: PieceColor, action: SealedAction, salt: string) => {
            if (turn === 0 && color === PieceColor.WHITE) {
                await checked;
            }
            return commitment(turn, color, action, salt);
        });

        // When white reveals its turn again, and black promotes while it is checked
        hub.send({ from: 'a', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 0, action: whiteAction, salt: 'salt' } });
        await new Promise((resolve) => setTimeout(resolve));
        black.promote(PieceType.QUEEN);
        release();
        await black['queue'];

        // Then
        expect(turnCount(black)).toEqual(2);
        expect(black.liveTurns().count).toEqual(2);
    });

    test('should go on with the next reveals after a malformed one', async () => {
        // Given
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);

        // When
        hub.send({ from: 'b', type: SCGameSessionType.REVEAL, payload: null });
        white.move(e2e4);
        black.move(e7e5);

        // Then
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        expect(TimedLogger.error).toHaveBeenCalledWith(`Failed to handle ${ SCGameSessionType.REVEAL } from b`, expect.any(TypeError));
    });

    test('should not commit a move refused by the rules, nor the moves of a spectator', () => {
        // When
        white.move({ from: [FenColumn.E, FenRow._2], to: [FenColumn.E, FenRow._5] });
        spectator.move(e7e5);

        // Then
        expect(hub.delivered).toEqual([]);
    });

    test('should keep the first commitment of a player for a turn', async () => {
        // Given white sends a commitment, then another one
        hub.send({ from: 'a', type: SCGameSessionType.COMMIT, payload: { game: 0, turn: 0, commitment: 'first' } });
        white.move(e2e4);
        await vi.waitFor(() => expect(hub.types()).toEqual([SCGameSessionType.COMMIT, SCGameSessionType.COMMIT]));

        // When
        black.move(e7e5);

        // Then the move of white does not match its first commitment
        await vi.waitFor(() => expect(hub.reports.map(([reporter, , reason]) => [reporter, reason]).sort()).toEqual([
            ['b', CheatReason.INVALID_REVEAL],
            ['c', CheatReason.INVALID_REVEAL],
        ]));
        expect(turnCount(black)).toEqual(0);
    });

    test('should refuse a reveal not matching its commitment, or of another turn', async () => {
        // When
        await sealed('a', PieceColor.WHITE, { kind: SealedActionKind.MOVE, move: e2e4 }, { revealedAction: { kind: SealedActionKind.MOVE, move: { ...e2e4, to: [FenColumn.E, FenRow._3] } } });
        await sealed('a', PieceColor.WHITE, { kind: SealedActionKind.MOVE, move: e2e4 }, { turn: 1 });

        // Then every participant reports both, the session of white not having played them
        await vi.waitFor(() => expect(hub.reports).toHaveLength(6));
        expect(hub.reports.every(([, , reason]) => reason === CheatReason.INVALID_REVEAL)).toEqual(true);
        expect(black.game.colorHasPlayed(PieceColor.WHITE)).toEqual(false);
    });

    test('should report the revealed moves against the rules', async () => {
        // When
        await sealed('a', PieceColor.WHITE, { kind: SealedActionKind.MOVE, move: { from: [FenColumn.E, FenRow._2], to: [FenColumn.E, FenRow._5] } });
        // A synchronous turn can not be skipped, the game throws on it
        await sealed('a', PieceColor.WHITE, { kind: SealedActionKind.MOVE, move: null }, { turn: 0 });

        // Then
        await vi.waitFor(() => expect(hub.reports.map(([reporter, , reason]) => [reporter, reason]).sort()).toEqual([
            ['a', CheatReason.ILLEGAL_MOVE],
            ['a', CheatReason.INVALID_REVEAL],
            ['b', CheatReason.ILLEGAL_MOVE],
            ['b', CheatReason.INVALID_REVEAL],
            ['c', CheatReason.ILLEGAL_MOVE],
            ['c', CheatReason.INVALID_REVEAL],
        ]));
        expect(spectator.board()).toEqual(ChessBoardHelper.createFenBoard());
    });

    test('should report a revealed action the game throws on', async () => {
        // Given a player who revealed nothing yet
        await sealed('b', PieceColor.BLACK, { kind: SealedActionKind.MOVE, move: null });

        // Then
        await vi.waitFor(() => expect(hub.reports.map(([reporter, , reason]) => [reporter, reason]).sort()).toEqual([
            ['a', CheatReason.ILLEGAL_MOVE],
            ['b', CheatReason.ILLEGAL_MOVE],
            ['c', CheatReason.ILLEGAL_MOVE],
        ]));
    });

    test('should report a revealed promotion to a piece a pawn can not become', async () => {
        // Given a promotion of white only
        sessions.forEach(promotionOfWhite);

        // When
        await sealed('a', PieceColor.WHITE, { kind: SealedActionKind.PROMOTION, pieceType: PieceType.KING });

        // Then
        await vi.waitFor(() => expect(hub.reports.map(([reporter, , reason]) => [reporter, reason]).sort()).toEqual([
            ['a', CheatReason.ILLEGAL_MOVE],
            ['b', CheatReason.ILLEGAL_MOVE],
            ['c', CheatReason.ILLEGAL_MOVE],
        ]));
        expect(spectator.game.playedTurns()).toEqual([]);
    });

    test('should ignore the commitments and reveals of the spectators', async () => {
        // When
        await sealed('c', PieceColor.WHITE, { kind: SealedActionKind.MOVE, move: e2e4 });

        // Then
        await applied(hub, sessions);
        expect(hub.reports).toEqual([]);
        expect(white.game.colorHasPlayed(PieceColor.WHITE)).toEqual(false);
    });
});

/** The pages of the participants of a room, each one named */
class ChessRoom {
    public readonly hub = new RoomHub<ChessPayloads>();
    public readonly sessions = new Map<string, SynchronousChessOnlineGameSession>();
    private readonly rooms = new Map<string, Room<ChessPayloads>>();

    public page(name: string): SynchronousChessOnlineGameSession {
        const room: Room<ChessPayloads> = this.hub.room(name);
        const session = new SynchronousChessOnlineGameSession(room);
        this.rooms.set(name, room);
        this.sessions.set(name, session);
        return session;
    }

    public of(name: string): SynchronousChessOnlineGameSession {
        return this.sessions.get(name) as SynchronousChessOnlineGameSession;
    }

    public pages(): ReadonlyArray<SynchronousChessOnlineGameSession> {
        return [...this.sessions.values()];
    }

    /** The participant leaves the room, its page kept: the other pages see it away */
    public leave(name: string): void {
        this.hub.leave(this.rooms.get(name) as Room<ChessPayloads>);
    }

    /** The participant connects again, without reload */
    public back(name: string): void {
        this.hub.back(this.rooms.get(name) as Room<ChessPayloads>);
    }

    /** The participant reloads its page, or joins late: the chain delivers its messages again */
    public reload(name: string): SynchronousChessOnlineGameSession {
        const former: Room<ChessPayloads> | undefined = this.rooms.get(name);
        if (former) {
            this.of(name).destroy();
            this.hub.close(former);
        }
        const session: SynchronousChessOnlineGameSession = this.page(name);
        this.hub.replay(this.rooms.get(name) as Room<ChessPayloads>);
        return session;
    }

    public async applied(): Promise<void> {
        await applied(this.hub, this.sessions.values());
    }

    /** A takes the white seat and b the black one, c watching */
    public async seated(): Promise<void> {
        ['a', 'b', 'c'].forEach((name: string) => this.page(name));
        this.of('a').takeSeat(PieceColor.WHITE);
        this.of('b').takeSeat(PieceColor.BLACK);
        await this.applied();
    }

    /** The seated players get ready: the game starts */
    public async ready(): Promise<void> {
        getReady(this.pages());
        await this.applied();
        expect(this.pages().map((session: SynchronousChessOnlineGameSession) => session.started())).toEqual(this.pages().map(() => true));
    }

    public async started(): Promise<void> {
        await this.seated();
        await this.ready();
    }

    /** Both players play a turn */
    public async turn(white: string, whiteMove: Move, black: string, blackMove: Move): Promise<void> {
        this.of(white).move(whiteMove);
        this.of(black).move(blackMove);
        await this.applied();
    }

    /** The fool's mate: the player of black wins in two turns */
    public async mated(white: string = 'a', black: string = 'b'): Promise<void> {
        await this.turn(white, f2f3, black, e7e5);
        await this.turn(white, g2g4, black, d8h4);
        expect(this.pages().map((session: SynchronousChessOnlineGameSession) => session.game.result())).toEqual(this.pages().map(() => MATE));
    }

    /** A seated player clears the table */
    public async rematched(name: string = 'a'): Promise<void> {
        this.of(name).rematch();
        await this.applied();
    }

    public messagesOf(type: SCGameSessionType): AppMessage[] {
        return this.hub.delivered.filter((message: AppMessage) => message.type === type);
    }
}

/** What a page tells of the games of its room */
interface PageView {
    readonly configuration: SessionConfiguration;
    readonly seatsOpen: boolean;
    readonly players: ReadonlyArray<string>;
    readonly ready: ReadonlyArray<string>;
    readonly started: boolean;
    readonly ended: boolean;
    readonly board: FenBoard;
    readonly result: GameResult | null;
    readonly turns: number;
    readonly pastGames: ReadonlyArray<Readonly<{ index: number; players: SessionConfiguration | null; result: GameResult | null; turns: number }>>;
}

function viewOf(session: SynchronousChessOnlineGameSession): PageView {
    return {
        configuration: session.configuration(),
        seatsOpen: session.seatsOpen(),
        players: session.matchStart.players(),
        ready: session.matchStart.ready(),
        started: session.started(),
        ended: sessionState(session).played().ended(),
        board: session.board(),
        result: session.game.result(),
        turns: session.game.playedTurns().length,
        pastGames: session.pastGames().map(({ index, players, game }: Readonly<PlayedChessGame>) => ({ index, players: players(), result: game.result(), turns: game.playedTurns().length })),
    };
}

/** The view of the room, the same on every page */
function alike(room: ChessRoom): PageView {
    const [first, ...others]: ReadonlyArray<PageView> = room.pages().map(viewOf);
    others.forEach((view: PageView) => expect(view).toEqual(first));
    return first;
}

const WHITE_KING_CORNERED: FenBoard = boardWith({ h1: FenPiece.WHITE_KING, g2: FenPiece.WHITE_PAWN, h2: FenPiece.WHITE_PAWN, e8: FenPiece.BLACK_KING, a1: FenPiece.BLACK_PAWN });
const BLACK_KING_CORNERED: FenBoard = boardWith({ h8: FenPiece.BLACK_KING, g7: FenPiece.BLACK_PAWN, h7: FenPiece.BLACK_PAWN, e1: FenPiece.WHITE_KING, a8: FenPiece.WHITE_PAWN });

/** White promotes alone, a queen ending the game */
function whiteAboutToMate(session: SynchronousChessOnlineGameSession): void {
    session.game.load(BLACK_KING_CORNERED);
    promotionOfWhite(session);
}

/** Black promotes alone, a queen ending the game */
function blackAboutToMate(session: SynchronousChessOnlineGameSession): void {
    session.game.load(WHITE_KING_CORNERED);
    gameState(session.game)._turn.set(new PromotionTurn({
        whiteFenCoordinate: null,
        blackFenCoordinate: [FenColumn.A, FenRow._1],
        whitePiece: null,
        blackPiece: null,
    }, new SyncTurn()));
}

describe('SynchronousChessOnlineGameSession seats', () => {
    let room: ChessRoom;
    let hub: RoomHub<ChessPayloads>;
    let host: SynchronousChessOnlineGameSession;
    let joining: SynchronousChessOnlineGameSession;
    let other: SynchronousChessOnlineGameSession;

    beforeEach(() => {
        sessionStorage.clear();
        room = new ChessRoom();
        hub = room.hub;
        host = room.page('a');
        joining = room.page('b');
        other = room.page('c');
    });

    function configurations(): SessionConfiguration[] {
        return room.pages().map((session: SynchronousChessOnlineGameSession) => session.configuration());
    }

    /** The participants take their seats, one after the other, on every page */
    async function seat(...seats: ReadonlyArray<readonly [SynchronousChessOnlineGameSession, PieceColor]>): Promise<void> {
        seats.forEach(([session, color]) => session.takeSeat(color));
        await room.applied();
    }

    test('should start with free seats, every participant being a spectator', () => {
        // Then
        expect(configurations()).toEqual([{}, {}, {}]);
        expect(room.pages().map((session) => session.spectatorNumber())).toEqual([3, 3, 3]);
        expect(room.pages().every((session) => session.seatsOpen())).toEqual(true);
        expect(room.pages().some((session) => session.inMatch())).toEqual(false);
        expect(host.playingColor).toEqual(PieceColor.NONE);
    });

    test('should seat the participants taking a free seat, the host included', async () => {
        // When
        await seat([host, PieceColor.BLACK], [joining, PieceColor.WHITE]);

        // Then every participant seats the same players
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: 'b', blackPlayer: 'a' }));
        expect(room.pages().map((session) => session.spectatorNumber())).toEqual([1, 1, 1]);
        expect(room.pages().map((session) => session.matchStart.players())).toEqual(Array(3).fill(['a', 'b']));
        expect(host.myColor).toEqual(PieceColor.BLACK);

        // When both are ready
        await room.ready();

        // Then
        expect(host.playingColor).toEqual(PieceColor.BLACK);
        expect(joining.playingColor).toEqual(PieceColor.WHITE);
        expect(other.playingColor).toEqual(PieceColor.NONE);
    });

    test('should give a seat to the first request ordered in the chain', async () => {
        // When both request the same seat
        await seat([joining, PieceColor.WHITE], [other, PieceColor.WHITE]);

        // Then
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: 'b', blackPlayer: undefined }));
    });

    test('should move a player to the other seat, or out of its seat', async () => {
        // When
        await seat([host, PieceColor.WHITE], [host, PieceColor.BLACK]);

        // Then
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: undefined, blackPlayer: 'a' }));

        // When
        host.leaveSeat();
        await room.applied();

        // Then
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: undefined, blackPlayer: undefined }));
        expect(host.spectatorNumber()).toEqual(3);
    });

    test('should keep its seat to a player requesting a taken seat', async () => {
        // Given
        await seat([host, PieceColor.BLACK], [joining, PieceColor.WHITE]);

        // When
        await seat([joining, PieceColor.BLACK]);

        // Then
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: 'b', blackPlayer: 'a' }));
    });

    test('should keep the seats once both players are ready', async () => {
        // Given
        await seat([host, PieceColor.WHITE], [joining, PieceColor.BLACK]);
        await room.ready();
        expect(room.pages().map((session) => session.seatsOpen())).toEqual([false, false, false]);

        // When
        joining.leaveSeat();
        host.takeSeat(PieceColor.BLACK);
        await seat([other, PieceColor.BLACK]);

        // Then
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: 'a', blackPlayer: 'b' }));
        expect(other.seatsTaken()).toEqual(2);
    });

    test('should tell the players, not the spectators, they play the game once started, until over', async () => {
        // Given
        await seat([host, PieceColor.WHITE], [joining, PieceColor.BLACK]);

        // Then: not started yet
        expect(room.pages().map((session) => session.inMatch())).toEqual([false, false, false]);

        // When
        await room.ready();

        // Then
        expect(room.pages().map((session) => session.inMatch())).toEqual([true, true, false]);

        // When
        await room.mated();

        // Then
        expect(room.pages().map((session) => session.inMatch())).toEqual([false, false, false]);
    });

    test('should count a seat taken once, its player asking it again', async () => {
        // When: a second click before the first one came back
        await seat([other, PieceColor.WHITE], [other, PieceColor.WHITE]);

        // Then
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: 'c', blackPlayer: undefined }));
        expect(other.seatsTaken()).toEqual(1);
    });

    test('should ignore a malformed seat request', async () => {
        // Given
        await seat([other, PieceColor.WHITE]);

        // When
        hub.send({ from: 'c', type: SCGameSessionType.SEAT, payload: { color: 'red' } });
        await room.applied();

        // Then
        expect(configurations()).toEqual(Array(3).fill({ whitePlayer: 'c', blackPlayer: undefined }));
    });

    test('should let the other seated player or the host free the seat of a player away, before the game starts', async () => {
        // Given: a hosts the room, b and c play, d watches
        hub.sequencer.set('a');
        const spectator: SynchronousChessOnlineGameSession = room.page('d');
        await seat([joining, PieceColor.WHITE], [other, PieceColor.BLACK]);
        expect(other.awayPlayers()).toEqual([]);
        expect(other.canRelease(PieceColor.WHITE)).toEqual(false);

        // When b leaves the room
        room.leave('b');

        // Then: c does not tell itself ready to play against it
        expect(other.awayPlayers()).toEqual(['b']);
        expect(other.matchStart.awayPlayers()).toEqual(['b']);
        expect(other.matchStart.canToggle()).toEqual(false);
        expect([other.canRelease(PieceColor.WHITE), other.canRelease(PieceColor.BLACK)]).toEqual([true, false]);
        expect([host.canRelease(PieceColor.WHITE), spectator.canRelease(PieceColor.WHITE)]).toEqual([true, false]);

        // When the spectator frees the seat, then c, its request waiting for the chain
        spectator.release(PieceColor.WHITE);
        hub.hold('c');
        other.release(PieceColor.WHITE);
        await room.applied();

        // Then
        expect(spectator.configuration()).toEqual({ whitePlayer: 'b', blackPlayer: 'c' });
        expect(other.canRelease(PieceColor.WHITE)).toEqual(false);

        // When
        hub.release();
        await room.applied();

        // Then
        expect([host, other, spectator].map((session) => session.configuration())).toEqual(Array(3).fill({ whitePlayer: undefined, blackPlayer: 'c' }));
        expect(other.canRelease(PieceColor.WHITE)).toEqual(false);

        // When c leaves too, then the host frees its seat
        room.leave('c');
        host.release(PieceColor.BLACK);
        await room.applied();

        // Then
        expect(spectator.configuration()).toEqual({ whitePlayer: undefined, blackPlayer: undefined });
        expect(room.messagesOf(SCGameSessionType.UNSEAT)).toHaveLength(3);
    });

    test('should free no seat once the game started, of another player, of a malformed color, nor from a participant not ordering its request', async () => {
        // Given
        hub.sequencer.set('a');
        const spectator: SynchronousChessOnlineGameSession = room.page('d');
        await seat([joining, PieceColor.WHITE], [other, PieceColor.BLACK]);

        // When
        hub.send({ from: 'a', type: SCGameSessionType.UNSEAT, payload: { color: TestHelper.cast<PieceColor>('red'), name: 'b' } });
        hub.send({ from: 'c', type: SCGameSessionType.UNSEAT, payload: { color: PieceColor.WHITE, name: 'd' } });
        hub.send({ from: 'd', type: SCGameSessionType.UNSEAT, payload: { color: PieceColor.WHITE, name: 'b' } });
        await room.applied();
        hub.sequencer.set('c');
        hub.send({ from: 'a', type: SCGameSessionType.UNSEAT, payload: { color: PieceColor.WHITE, name: 'b' } });
        await room.applied();

        // Then
        expect(spectator.configuration()).toEqual({ whitePlayer: 'b', blackPlayer: 'c' });

        // When the game starts, b leaves, then c frees its seat
        await room.ready();
        room.leave('b');
        hub.send({ from: 'c', type: SCGameSessionType.UNSEAT, payload: { color: PieceColor.WHITE, name: 'b' } });
        await room.applied();

        // Then
        expect(spectator.configuration()).toEqual({ whitePlayer: 'b', blackPlayer: 'c' });
        expect(other.canRelease(PieceColor.WHITE)).toEqual(false);
    });

    test('should free the seat the host freed alike on a page replaying the chain after a handover', async () => {
        // Given: a, the host, frees the seat of b
        hub.sequencer.set('a');
        await seat([joining, PieceColor.WHITE], [other, PieceColor.BLACK]);
        room.leave('b');
        host.release(PieceColor.WHITE);
        await room.applied();

        // When c orders the chain since, and d joins late
        hub.sequencer.set('c');
        const late: SynchronousChessOnlineGameSession = room.reload('d');
        await room.applied();

        // Then
        expect(late.configuration()).toEqual({ whitePlayer: undefined, blackPlayer: 'c' });

        // When d takes the seat then leaves, a, no longer the host, frees it
        await seat([late, PieceColor.WHITE]);
        room.leave('d');
        host.release(PieceColor.WHITE);
        await room.applied();

        // Then
        expect(host.canRelease(PieceColor.WHITE)).toEqual(false);
        expect(other.configuration()).toEqual({ whitePlayer: 'd', blackPlayer: 'c' });
    });

    test('should seat the players again when the chain is replayed after a reload', async () => {
        // Given
        await seat([host, PieceColor.WHITE], [joining, PieceColor.BLACK]);
        await room.ready();

        // When the host reloads the page
        const reloaded: SynchronousChessOnlineGameSession = room.reload('a');
        await room.applied();

        // Then: both seats are taken in the history, a seat taken in it plays no sound, as the pages that saw them live do
        expect(reloaded.configuration()).toEqual({ whitePlayer: 'a', blackPlayer: 'b' });
        expect(reloaded.playingColor).toEqual(PieceColor.WHITE);
        expect(reloaded.liveTurns().count).toEqual(0);
        expect(reloaded.seatsTaken()).toEqual(0);
        expect(joining.seatsTaken()).toEqual(2);
        alike(room);
    });
});

describe('SynchronousChessOnlineGameSession start', () => {
    let room: ChessRoom;
    let hub: RoomHub<ChessPayloads>;

    beforeEach(() => {
        sessionStorage.clear();
        room = new ChessRoom();
        hub = room.hub;
    });

    const playing = (): PieceColor[] => room.pages().map((session: SynchronousChessOnlineGameSession) => session.playingColor);

    test('should start the game with the last ready of the players, without a message of its own', async () => {
        // Given
        await room.seated();

        // When white is ready
        room.of('a').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ ready: ['a'], started: false, seatsOpen: true });
        expect(playing()).toEqual([PieceColor.NONE, PieceColor.NONE, PieceColor.NONE]);

        // When black is ready too
        room.of('b').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ ready: [], started: true, ended: false, seatsOpen: false, turns: 0, pastGames: [] });
        expect(playing()).toEqual([PieceColor.WHITE, PieceColor.BLACK, PieceColor.NONE]);
        expect(sessionState(room.of('c')).played().players()).toEqual({ whitePlayer: 'a', blackPlayer: 'b' });
        expect(hub.types()).toEqual([SCGameSessionType.SEAT, SCGameSessionType.SEAT, SCGameSessionType.READY, SCGameSessionType.READY]);
    });

    test('should wait for a player on each seat, the ready ones staying so once the other one sits', async () => {
        // Given
        ['a', 'b', 'c'].forEach((name: string) => room.page(name));
        room.of('a').takeSeat(PieceColor.WHITE);
        await room.applied();

        // When
        room.of('a').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ ready: ['a'], started: false });

        // When
        room.of('b').takeSeat(PieceColor.BLACK);
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ ready: ['a'], started: false });

        // When
        room.of('b').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room).started).toEqual(true);
    });

    test('should not start with a player withdrawn, a player gone, nor a spectator', async () => {
        // Given
        await room.seated();
        room.of('a').matchStart.toggle();
        await room.applied();

        // When white withdraws, then black is ready, as a spectator tells it is
        room.of('a').matchStart.toggle();
        await room.applied();
        room.of('b').matchStart.toggle();
        room.of('c').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ ready: ['b'], started: false });

        // When white leaves its seat to the spectator, ready before the seats changed on its page
        room.of('a').leaveSeat();
        room.of('c').takeSeat(PieceColor.WHITE);
        room.of('c').matchStart.toggle();
        await room.applied();

        // Then: black told it was ready to play against another player
        expect(alike(room)).toMatchObject({ configuration: { whitePlayer: 'c', blackPlayer: 'b' }, ready: [], started: false });
    });

    test('should let nobody play before the start, a commitment sent around the page keeping no player from its first turn', async () => {
        // Given
        await room.seated();
        const sent: number = hub.delivered.length;

        // When
        room.of('a').move(e2e4);
        room.of('b').promote(PieceType.QUEEN);
        await room.applied();

        // Then
        expect(hub.delivered).toHaveLength(sent);
        expect(alike(room).board).toEqual(ChessBoardHelper.createFenBoard());
        expect(room.of('a').game.colorHasPlayed(PieceColor.WHITE)).toEqual(false);

        // When white commits before the start, then the game starts
        hub.send({ from: 'a', type: SCGameSessionType.COMMIT, payload: { game: 0, turn: 0, commitment: 'early' } });
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ started: false, seatsOpen: true });

        // When
        await room.ready();
        await room.turn('a', e2e4, 'b', e7e5);

        // Then
        expect(alike(room).turns).toEqual(1);
        expect(hub.reports).toEqual([]);
    });

    test('should give back its ready players to a page reloaded before the start', async () => {
        // Given
        await room.seated();
        room.of('a').matchStart.toggle();
        await room.applied();

        // When
        const reloaded: SynchronousChessOnlineGameSession = room.reload('a');
        await room.applied();

        // Then
        expect(reloaded.matchStart.isReady()).toEqual(true);
        expect(alike(room)).toMatchObject({ ready: ['a'], started: false });

        // When
        room.of('b').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room).started).toEqual(true);
        expect(reloaded.playingColor).toEqual(PieceColor.WHITE);
    });
});

describe('SynchronousChessOnlineGameSession rematch', { timeout: 20_000 }, () => {
    let room: ChessRoom;
    let hub: RoomHub<ChessPayloads>;

    beforeEach(() => {
        sessionStorage.clear();
        room = new ChessRoom();
        hub = room.hub;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const rematches = (): boolean[] => room.pages().map((session: SynchronousChessOnlineGameSession) => session.canRematch());
    const store = (name: string): SealedStore<StoredTurn> => new SealedStore<StoredTurn>('turns', 'room', name);

    /** The first game over, the second one started */
    async function secondGame(): Promise<void> {
        await room.started();
        await room.mated();
        await room.rematched();
        await room.ready();
    }

    test('should offer a new game to the players once the game is over, its board and its result shown until then', async () => {
        // Given
        await room.started();
        expect(rematches()).toEqual([false, false, false]);

        // When
        await room.mated();

        // Then
        expect(rematches()).toEqual([true, true, false]);
        expect(alike(room)).toMatchObject({ started: true, ended: true, seatsOpen: true, turns: 2, result: MATE, pastGames: [] });

        // When the players click ready on the game over
        const over: PageView = alike(room);
        expect(room.of('a').matchStart.canToggle()).toEqual(false);
        room.of('a').matchStart.toggle();
        room.of('b').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room)).toEqual(over);

        // When
        await room.rematched();

        // Then: an empty table, the players on their seats
        expect(alike(room)).toEqual({
            configuration: { whitePlayer: 'a', blackPlayer: 'b' },
            seatsOpen: true,
            players: ['a', 'b'],
            ready: [],
            started: false,
            ended: false,
            board: ChessBoardHelper.createFenBoard(),
            result: null,
            turns: 0,
            pastGames: [{ index: 0, players: { whitePlayer: 'a', blackPlayer: 'b' }, result: MATE, turns: 2 }],
        });
        expect(rematches()).toEqual([false, false, false]);
        expect(room.of('c').pastGames()[0].game.playedTurns()).toHaveLength(2);
    });

    test('should clear the table once for the players asking it together, each one once', async () => {
        // Given
        await room.started();
        await room.mated();

        // When both click, white twice
        room.of('a').rematch();
        expect(room.of('a').canRematch()).toEqual(false);
        room.of('a').rematch();
        room.of('b').rematch();
        await room.applied();

        // Then
        expect(room.messagesOf(SCGameSessionType.REMATCH).map(({ from, payload }: AppMessage) => [from, payload])).toEqual([['a', { game: 1 }], ['b', { game: 1 }]]);
        expect(alike(room).pastGames).toHaveLength(1);

        // When the second game is over too
        await room.ready();
        await room.mated();

        // Then the requests of the first one release the players
        expect(rematches()).toEqual([true, true, false]);
        await room.rematched('b');
        expect(alike(room).pastGames.map(({ index }) => index)).toEqual([0, 1]);
    });

    test('should refuse a new game before the end, from a spectator, of another index, or with a seat free', async () => {
        // Given
        await room.started();
        const ask = (from: string, game: number): void => hub.send({ from, type: SCGameSessionType.REMATCH, payload: { game } });

        // When
        room.of('a').rematch();
        ask('a', 1);
        await room.applied();

        // Then
        expect(room.messagesOf(SCGameSessionType.REMATCH)).toHaveLength(1);
        expect(alike(room)).toMatchObject({ started: true, pastGames: [] });

        // When
        await room.mated();
        const over: PageView = alike(room);
        ask('c', 1);
        ask('a', 0);
        ask('a', 2);
        await room.applied();

        // Then
        expect(alike(room)).toEqual(over);

        // When black leaves its seat
        room.of('b').leaveSeat();
        await room.applied();
        ask('a', 1);
        await room.applied();

        // Then
        expect(rematches()).toEqual([false, false, false]);
        expect(alike(room)).toEqual({ ...over, configuration: { whitePlayer: 'a', blackPlayer: undefined }, players: ['a'] });
        expect(hub.reports).toEqual([]);
    });

    test('should start the new game once both players are ready, their colors swapped', async () => {
        // Given
        await room.started();
        await room.mated();
        room.of('a').leaveSeat();
        room.of('b').takeSeat(PieceColor.WHITE);
        room.of('a').takeSeat(PieceColor.BLACK);
        await room.applied();
        await room.rematched();

        // When
        room.of('a').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ ready: ['a'], started: false });
        expect(room.of('a').playingColor).toEqual(PieceColor.NONE);

        // When
        room.of('b').matchStart.toggle();
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ started: true, seatsOpen: false });
        expect(room.pages().map((session) => session.playingColor)).toEqual([PieceColor.BLACK, PieceColor.WHITE, PieceColor.NONE]);

        // When
        await room.mated('b', 'a');

        // Then
        expect(alike(room)).toMatchObject({ ended: true, turns: 2, pastGames: [{ players: { whitePlayer: 'a', blackPlayer: 'b' } }] });
        expect(sessionState(room.of('c')).played().players()).toEqual({ whitePlayer: 'b', blackPlayer: 'a' });
        expect(hub.reports).toEqual([]);
    });

    test('should let another participant take the seat of a player gone, and ask the new game', async () => {
        // Given
        await room.started();
        await room.mated();
        room.of('b').leaveSeat();
        await room.applied();
        room.of('c').takeSeat(PieceColor.BLACK);
        await room.applied();

        // Then the game over keeps its players
        expect(rematches()).toEqual([true, false, true]);
        expect(sessionState(room.of('a')).played().players()).toEqual({ whitePlayer: 'a', blackPlayer: 'b' });

        // When
        await room.rematched('c');
        await room.ready();
        await room.turn('a', e2e4, 'c', e7e5);

        // Then
        expect(alike(room)).toMatchObject({ turns: 1, pastGames: [{ players: { whitePlayer: 'a', blackPlayer: 'b' }, result: MATE }] });
        expect(room.pages().map((session) => session.inMatch())).toEqual([true, false, true]);
        expect(hub.reports).toEqual([]);
    });

    test('should free the seat of a player away once the game is over, not during it', async () => {
        // Given
        await room.started();
        await room.turn('a', f2f3, 'b', e7e5);
        room.leave('b');
        expect(room.of('a').canRelease(PieceColor.BLACK)).toEqual(false);
        room.back('b');
        await room.turn('a', g2g4, 'b', d8h4);
        room.leave('b');

        // When white clears the table, black away
        expect(room.of('a').canRelease(PieceColor.BLACK)).toEqual(true);
        await room.rematched();

        // Then
        expect(room.of('a').matchStart.canToggle()).toEqual(false);

        // When
        room.of('a').release(PieceColor.BLACK);
        room.of('c').takeSeat(PieceColor.BLACK);
        await room.applied();
        room.of('a').matchStart.toggle();
        await room.applied();
        room.of('c').matchStart.toggle();
        await room.applied();

        // Then
        expect(viewOf(room.of('a'))).toEqual(viewOf(room.of('c')));
        expect(viewOf(room.of('a'))).toMatchObject({ configuration: { whitePlayer: 'a', blackPlayer: 'c' }, started: true });

        // When black is back: its page catches up
        room.back('b');
        await room.applied();

        // Then
        expect(alike(room).started).toEqual(true);
        expect(room.of('b').inMatch()).toEqual(false);
    });

    test('should keep the seats closed until the last turn, played alone, is in the chain', async () => {
        // Given
        await room.started();
        room.pages().forEach(whiteAboutToMate);

        // When white ends the game, its messages waiting for the chain, then leaves its seat
        hub.hold('a');
        room.of('a').promote(PieceType.QUEEN);
        room.of('a').leaveSeat();
        await room.applied();

        // Then its page shows the result, its seats closed as on the other pages
        expect(room.pages().map((session) => session.game.isGameOver())).toEqual([true, false, false]);
        expect(room.pages().map((session) => session.seatsOpen())).toEqual([false, false, false]);
        expect(rematches()).toEqual([false, false, false]);
        expect(room.of('a').inMatch()).toEqual(false);

        // When black leaves its seat, and asks a new game, before the end is in the chain
        room.of('b').leaveSeat();
        hub.send({ from: 'b', type: SCGameSessionType.REMATCH, payload: { game: 1 } });
        await room.applied();

        // Then
        expect(room.pages().map((session) => session.configuration())).toEqual(Array(3).fill({ whitePlayer: 'a', blackPlayer: 'b' }));
        expect(room.pages().map((session) => session.pastGames())).toEqual([[], [], []]);

        // When the chain orders the messages of white: it left its seat before the end
        hub.release();
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({
            configuration: { whitePlayer: 'a', blackPlayer: 'b' },
            started: true,
            ended: true,
            seatsOpen: true,
            result: { winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE },
        });
        expect(rematches()).toEqual([true, true, false]);
        expect(room.pages().map((session) => session.liveTurns().count)).toEqual([1, 1, 1]);
    });

    test('should end the game by the absence of a player who ran its last turn alone, out of the chain, then play again', async () => {
        // Given white ends the game on its page, its commitment lost with its connection
        await room.started();
        room.pages().forEach(whiteAboutToMate);
        hub.hold('a');
        room.of('a').promote(PieceType.QUEEN);
        await room.applied();
        room.leave('a');
        const late: AppMessage[] = hub.held.splice(0);
        hub.release();
        expect(room.of('a').game.result()).toEqual({ winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE });

        // When black claims the game, then white is back
        room.of('b').claimForfeit();
        await room.applied();
        room.back('a');
        late.forEach((message: AppMessage) => hub.send(message));
        await room.applied();

        // Then
        expect(room.pages().map((session) => session.game.result())).toEqual(Array(3).fill({ winner: PieceColor.BLACK, reason: GameEndReason.AWAY }));
        expect(room.pages().map((session) => session.seatsOpen())).toEqual([true, true, true]);
        expect(rematches()).toEqual([true, true, false]);

        // When
        await room.rematched();
        await room.ready();
        await room.mated();

        // Then
        expect(room.pages().map((session) => session.pastGames().map(({ game }) => game.result()))).toEqual(Array(3).fill([{ winner: PieceColor.BLACK, reason: GameEndReason.AWAY }]));
        expect(room.pages().map((session) => session.board())).toEqual(Array(3).fill(room.of('c').board()));
        expect(hub.reports).toEqual([]);
    });

    test('should ignore the messages of a former game, without a report', async () => {
        // Given
        await secondGame();
        const before: PageView = alike(room);
        const action: SealedAction = { kind: SealedActionKind.MOVE, move: d2d4 };
        const commitment: string = await SynchronousChessOnlineGameSession.commitment(0, PieceColor.WHITE, action, 'salt');

        // When
        hub.send({ from: 'a', type: SCGameSessionType.COMMIT, payload: { game: 0, turn: 0, commitment } });
        hub.send({ from: 'a', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 0, action, salt: 'salt' } });
        hub.send({ from: 'a', type: SCGameSessionType.FORFEIT, payload: { game: 0, turn: 0 } });
        await room.applied();

        // Then
        expect(alike(room)).toEqual(before);
        expect(room.pages().map((session) => session.game.colorHasPlayed(PieceColor.WHITE))).toEqual([false, false, false]);

        // When white plays the same turn of the second game: no commitment was recorded for it
        room.of('a').move(e2e4);
        await room.applied();
        hub.send({ from: 'a', type: SCGameSessionType.FORFEIT, payload: { game: 0, turn: 0 } });
        room.of('b').move(e7e5);
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ turns: 1, result: null });
        expect(hub.reports).toEqual([]);
    });

    test('should release a player whose claim comes back during the next game', async () => {
        // Given black promotes alone, away: white claims the game, its claim waiting for the chain
        await room.started();
        room.pages().forEach(blackAboutToMate);
        room.leave('b');
        expect(room.of('a').forfeitClaimable()).toEqual(true);
        hub.hold('a');
        room.of('a').claimForfeit();
        expect(room.of('a').forfeitClaimable()).toEqual(false);

        // When black, back, ends the game, then clears the table and leaves
        room.back('b');
        room.of('b').promote(PieceType.QUEEN);
        await room.applied();
        expect(alike(room)).toMatchObject({ ended: true, result: MATE });
        expect(room.of('a').canRematch()).toEqual(false);
        await room.rematched('b');
        room.leave('b');

        // Then white waits for its claim
        expect(room.of('a').canRelease(PieceColor.BLACK)).toEqual(false);

        // When
        hub.release();
        await room.applied();

        // Then the claim ends no game, and white may send another request
        expect(room.messagesOf(SCGameSessionType.FORFEIT).map(({ payload }: AppMessage) => payload)).toEqual([{ game: 0, turn: 0 }]);
        expect(room.of('a').canRelease(PieceColor.BLACK)).toEqual(true);
        expect(viewOf(room.of('a'))).toMatchObject({ started: false, ended: false, result: null, pastGames: [{ result: MATE }] });
        expect(viewOf(room.of('c'))).toEqual(viewOf(room.of('a')));
    });

    test('should play again after the end by an absence, the late player back, its action of the former game coming during the new one', async () => {
        // Given black plays, its commitment waiting for the chain, and leaves
        await room.started();
        hub.hold('b');
        room.of('b').move(e7e5);
        room.of('a').move(e2e4);
        await room.applied();
        room.leave('b');
        const late: AppMessage[] = hub.held.splice(0);
        expect(late.map(({ type }: AppMessage) => type)).toEqual([SCGameSessionType.COMMIT]);
        hub.release();

        // When white claims the game, then black is back
        room.of('a').claimForfeit();
        await room.applied();
        room.back('b');
        await room.applied();

        // Then every page ends the game, black told too
        expect(alike(room)).toMatchObject({ started: true, ended: true, seatsOpen: true, turns: 0, result: { winner: PieceColor.WHITE, reason: GameEndReason.AWAY } });
        expect(rematches()).toEqual([true, true, false]);
        expect(room.of('b').movePreview()).toBeUndefined();

        // When black clears the table, then its messages of the former game reach the chain during the new one
        const { action, salt } = store('b').get('0:0') as Readonly<StoredTurn>;
        await room.rematched('b');
        expect(store('b').get('0:0')).toBeUndefined();
        await room.ready();
        late.forEach((message: AppMessage) => hub.send(message));
        hub.send({ from: 'b', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 0, action, salt } });
        await room.applied();

        // Then they play nothing
        expect(alike(room)).toMatchObject({ started: true, ended: false, turns: 0, result: null });
        expect(room.pages().map((session) => session.game.colorHasPlayed(PieceColor.BLACK))).toEqual([false, false, false]);

        // When
        await room.turn('a', d2d4, 'b', e7e5);

        // Then
        expect(alike(room)).toMatchObject({ turns: 1, pastGames: [{ index: 0, result: { winner: PieceColor.WHITE, reason: GameEndReason.AWAY } }] });
        expect(hub.reports).toEqual([]);
    });

    test('should give back both games to a page reloaded during the second one, its action committed played again', async () => {
        // Given a turn of the second game run, then black committed to the next one
        await secondGame();
        await room.turn('a', e2e4, 'b', e7e5);
        room.of('b').move(d7d5);
        await room.applied();
        expect(store('b').get('1:1')).toMatchObject({ game: 1, turn: 1, action: { kind: SealedActionKind.MOVE, move: d7d5 } });

        // When black reloads its page, and a participant joins late
        const reloaded: SynchronousChessOnlineGameSession = room.reload('b');
        const late: SynchronousChessOnlineGameSession = room.reload('d');
        await room.applied();

        // Then
        expect(alike(room)).toMatchObject({ started: true, ended: false, turns: 1, result: null, pastGames: [{ index: 0, result: MATE }] });
        expect(late.pastGames()[0].game.playedTurns()).toEqual(room.of('a').pastGames()[0].game.playedTurns());
        expect(reloaded.game.colorHasPlayed(PieceColor.BLACK)).toEqual(true);
        expect(reloaded.playingColor).toEqual(PieceColor.NONE);
        expect(late.game.colorHasPlayed(PieceColor.BLACK)).toEqual(false);
        // The history of the room plays no sound
        expect([reloaded, late].map((session) => session.liveTurns())).toEqual(Array(2).fill({ count: 0, history: 1, board: room.of('a').board() }));

        // When
        room.of('a').move(d2d4);
        await room.applied();

        // Then
        expect(alike(room).turns).toEqual(2);
        expect(reloaded.liveTurns()).toMatchObject({ count: 1, history: 1 });
        expect(store('b').get('1:1')).toBeUndefined();
        expect(hub.reports).toEqual([]);
    });

    test('should not play in the second game an action of the first one never revealed', async () => {
        const turnsRun = (): number[] => room.pages().map((session) => session.game.playedTurns().length);
        // Given both players committed to their first action, the reveal of black lost with its page
        await room.started();
        room.of('b').move(e7e5);
        await room.applied();
        hub.hold('b');
        room.of('a').move(e2e4);
        await room.applied();
        expect(hub.held.splice(0).map(({ type }: AppMessage) => type)).toEqual([SCGameSessionType.REVEAL]);
        hub.release();
        room.leave('b');

        // When white claims the game, then black joins again, its page reloaded, and both play again
        room.of('a').claimForfeit();
        await room.applied();
        room.reload('b');
        await room.applied();
        await room.rematched();
        await room.ready();

        // Then
        expect(room.of('b').playingColor).toEqual(PieceColor.BLACK);
        expect(turnsRun()).toEqual([0, 0, 0]);
        expect(room.pages().map((session) => session.pastGames().map(({ game }) => game.result()))).toEqual(Array(3).fill([{ winner: PieceColor.WHITE, reason: GameEndReason.AWAY }]));

        // When black reloads its page during the second game, its action of the first one stored still
        store('b').save('0:0', { game: 0, turn: 0, colors: [PieceColor.WHITE, PieceColor.BLACK], action: { kind: SealedActionKind.MOVE, move: e7e5 }, salt: 'salt' });
        const reloaded: SynchronousChessOnlineGameSession = room.reload('b');
        await room.applied();

        // Then
        expect(reloaded.playingColor).toEqual(PieceColor.BLACK);
        expect(turnsRun()).toEqual([0, 0, 0]);

        // When
        await room.turn('a', e2e4, 'b', d7d5);

        // Then
        expect(turnsRun()).toEqual([1, 1, 1]);
        expect(room.pages().map((session) => session.board())).toEqual(Array(3).fill(room.of('c').board()));
        expect(hub.reports).toEqual([]);
    });

    test('should count the live turns of each game apart, a new game being no change', async () => {
        // Given
        await room.started();
        await room.mated();
        expect(room.pages().map((session) => session.liveTurns().count)).toEqual([2, 2, 2]);

        // When
        await room.rematched();
        await room.ready();

        // Then
        expect(room.pages().map((session) => session.liveTurns())).toEqual(Array(3).fill({ count: 0, history: 0, board: ChessBoardHelper.createFenBoard() }));

        // When
        await room.turn('a', e2e4, 'b', e7e5);

        // Then
        expect(room.pages().map((session) => session.liveTurns().count)).toEqual([1, 1, 1]);
        expect(room.of('c').pastGames()[0].liveTurns().count).toEqual(2);
    });

    test('should go on after a message without payload, of each type, whatever the game is at', async () => {
        // Given
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        const malform = async (): Promise<void> => {
            const before: PageView = alike(room);
            Object.values(SCGameSessionType).forEach((type: SCGameSessionType) => ['b', 'c'].forEach((from: string) => hub.send({ from, type, payload: null })));
            await room.applied();
            expect(alike(room)).toEqual(before);
        };

        // When: before the start, during the game, once over, then during the next one
        await room.seated();
        await malform();
        await room.ready();
        await malform();
        await room.mated();
        await malform();
        await room.rematched('b');
        await room.ready();
        await malform();
        await room.turn('a', e2e4, 'b', e7e5);

        // Then
        expect(alike(room)).toMatchObject({ turns: 1, pastGames: [{ result: MATE }] });
        expect(hub.reports).toEqual([]);
        Object.values(SCGameSessionType).forEach((type: SCGameSessionType) =>
            expect(TimedLogger.error).toHaveBeenCalledWith(`Failed to handle ${ type } from b`, expect.any(TypeError)));
    });
});

describe('SynchronousChessOnlineGameSession forfeit', () => {
    let hub: RoomHub<ChessPayloads>;
    let rooms: Map<string, Room<ChessPayloads>>;
    let white: SynchronousChessOnlineGameSession;
    let black: SynchronousChessOnlineGameSession;
    let spectator: SynchronousChessOnlineGameSession;
    let sessions: SynchronousChessOnlineGameSession[];

    /** The page of a participant, white played by a and black by b */
    function page(name: string): SynchronousChessOnlineGameSession {
        const room: Room<ChessPayloads> = hub.room(name);
        rooms.set(name, room);
        const session = new SynchronousChessOnlineGameSession(room);
        configure(session);
        sessions.push(session);
        return session;
    }

    /** The participant leaves the room: the other pages see it away */
    function leave(name: string): void {
        hub.leave(rooms.get(name) as Room<ChessPayloads>);
    }

    function claim(from: string, turn: number): void {
        hub.send({ from, type: SCGameSessionType.FORFEIT, payload: { game: 0, turn } });
    }

    /** A player commits to its action of a turn, then reveals it if asked */
    async function play(from: string, color: PieceColor, action: SealedAction, turn: number, reveal: boolean): Promise<void> {
        hub.send({ from, type: SCGameSessionType.COMMIT, payload: { game: 0, turn, commitment: await SynchronousChessOnlineGameSession.commitment(turn, color, action, 'salt') } });
        if (reveal) {
            hub.send({ from, type: SCGameSessionType.REVEAL, payload: { game: 0, turn, action, salt: 'salt' } });
        }
    }

    async function settled(): Promise<void> {
        await applied(hub, sessions);
    }

    const results = (pages: ReadonlyArray<SynchronousChessOnlineGameSession>): Array<GameResult | null> => pages.map((session) => session.game.result());

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<ChessPayloads>();
        rooms = new Map();
        sessions = [];
        white = page('a');
        black = page('b');
        spectator = page('c');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('should end the game of the other player, away, once the player waiting for it claims it', async () => {
        // Given: black leaves, white not having played yet
        leave('b');
        expect(white.awayPlayers()).toEqual(['b']);
        expect(white.forfeitClaimable()).toEqual(false);

        // When white plays
        white.move(e2e4);
        await settled();

        // Then
        expect(white.forfeitClaimable()).toEqual(true);
        expect(spectator.forfeitClaimable()).toEqual(false);
        expect(white.movePreview()).toBeDefined();

        // When
        white.claimForfeit();
        white.claimForfeit();

        // Then every page ends the game, heard as a live change without a turn run
        expect(hub.delivered.filter((message: AppMessage) => message.type === SCGameSessionType.FORFEIT)).toEqual([{ from: 'a', type: SCGameSessionType.FORFEIT, payload: { game: 0, turn: 0 } }]);
        await settled();
        expect(results([white, spectator])).toEqual(Array(2).fill({ winner: PieceColor.WHITE, reason: GameEndReason.AWAY }));
        expect(white.movePreview()).toBeUndefined();
        expect(white.forfeitClaimable()).toEqual(false);
        expect(spectator.liveTurns()).toEqual({ count: 1, history: 0, board: ChessBoardHelper.createFenBoard() });

        // When black, back, claims too
        claim('b', 0);
        await settled();

        // Then
        expect(spectator.game.result()).toEqual({ winner: PieceColor.WHITE, reason: GameEndReason.AWAY });
        expect(spectator.liveTurns().count).toEqual(1);
        expect(hub.reports).toEqual([]);
    });

    test('should refuse a claim before the start, from a spectator, for another turn, of another game, or once over', async () => {
        // Given a page whose players are not ready
        const waiting = new SynchronousChessOnlineGameSession(hub.room('d'));
        sessionState(waiting).setConfiguration({ whitePlayer: 'a', blackPlayer: 'b' });
        sessions.push(waiting);

        // When white claims without having played, then once it did from a spectator, for another turn and for another game
        claim('a', 0);
        white.move(e2e4);
        await settled();
        claim('c', 0);
        claim('a', 1);
        hub.send({ from: 'a', type: SCGameSessionType.FORFEIT, payload: { game: 1, turn: 0 } });
        await settled();

        // Then
        expect(results(sessions)).toEqual([null, null, null, null]);

        // When the game is over for the spectator
        gameState(spectator.game)._result.set({ winner: PieceColor.NONE, reason: GameEndReason.STALEMATE });
        sessionState(spectator).played().settle();
        claim('a', 0);
        await settled();

        // Then
        expect(results([spectator, waiting])).toEqual([{ winner: PieceColor.NONE, reason: GameEndReason.STALEMATE }, null]);
        expect(results([white, black])).toEqual(Array(2).fill({ winner: PieceColor.WHITE, reason: GameEndReason.AWAY }));

        // When black, connected, claims
        const sent: number = hub.delivered.length;
        black.claimForfeit();

        // Then
        expect(hub.delivered).toHaveLength(sent);
    });

    test('should refuse the claims of a player not committed to its action, or against a player who revealed it or without a part in the turn', async () => {
        // Given both committed, black revealed its action
        await play('a', PieceColor.WHITE, { kind: SealedActionKind.MOVE, move: e2e4 }, 0, false);
        await play('b', PieceColor.BLACK, { kind: SealedActionKind.MOVE, move: e7e5 }, 0, true);

        // When
        claim('a', 0);
        await settled();

        // Then
        expect(spectator.game.result()).toBeNull();

        // When white reveals, then claims the next turn without committing to it
        hub.send({ from: 'a', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 0, action: { kind: SealedActionKind.MOVE, move: e2e4 }, salt: 'salt' } });
        await vi.waitFor(() => expect(turnCount(spectator)).toEqual(1));
        claim('a', 1);
        await settled();

        // Then
        expect(spectator.game.result()).toBeNull();

        // When white commits to a promotion it plays alone, then claims against black, without a part in it
        sessions.forEach(promotionOfWhite);
        await play('a', PieceColor.WHITE, { kind: SealedActionKind.PROMOTION, pieceType: PieceType.QUEEN }, 1, false);
        claim('a', 1);
        await settled();

        // Then
        expect(spectator.game.result()).toBeNull();

        // When black, waiting for the promotion of white, claims
        claim('b', 1);
        await settled();

        // Then
        expect(spectator.game.result()).toEqual({ winner: PieceColor.BLACK, reason: GameEndReason.AWAY });
    });

    test('should apply a claim alike on the page of a player who ran a turn alone before its reveal is in the chain', async () => {
        // Given a turn played, then a promotion of white only
        white.move(e2e4);
        black.move(e7e5);
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        sessions.forEach(promotionOfWhite);

        // When white promotes, its commitment waiting for the chain: its page runs the turn at once
        hub.hold('a');
        white.promote(PieceType.QUEEN);
        await vi.waitFor(() => expect(hub.held).toHaveLength(1));
        expect(sessions.map(turnCount)).toEqual([2, 1, 1]);

        // When black claims the game meanwhile
        claim('b', 1);
        await settled();

        // Then every page ends the game alike
        expect(results(sessions)).toEqual(Array(3).fill({ winner: PieceColor.BLACK, reason: GameEndReason.AWAY }));

        // When the commitment of white is in the chain, then a reveal of its action
        hub.release();
        await settled();
        expect(hub.delivered.at(-1)).toEqual({ from: 'a', type: SCGameSessionType.COMMIT, payload: { game: 0, turn: 1, commitment: expect.any(String) } });
        hub.send({ from: 'a', type: SCGameSessionType.REVEAL, payload: { game: 0, turn: 1, action: { kind: SealedActionKind.PROMOTION, pieceType: PieceType.QUEEN }, salt: 'salt' } });
        await settled();

        // Then both are ignored, without a report
        expect(hub.reports).toEqual([]);
        expect(turnCount(spectator)).toEqual(1);
        expect(results(sessions)).toEqual(Array(3).fill({ winner: PieceColor.BLACK, reason: GameEndReason.AWAY }));
    });

    test('should refuse a claim sent before the start, alike on a page replaying the chain', async () => {
        // Given white claims, seated, then both players get ready and play a turn
        const room = new ChessRoom();
        await room.seated();
        room.hub.send({ from: 'a', type: SCGameSessionType.FORFEIT, payload: { game: 0, turn: 0 } });
        await room.ready();
        await room.turn('a', e2e4, 'b', e7e5);

        // When a participant joins late
        room.reload('d');
        await room.applied();

        // Then
        expect(room.pages()).toHaveLength(4);
        expect(alike(room)).toMatchObject({ started: true, turns: 1, result: null });
    });

    test('should go on with the reveals after a malformed claim', async () => {
        // Given
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        white.move(e2e4);
        await settled();

        // When
        hub.send({ from: 'a', type: SCGameSessionType.FORFEIT, payload: TestHelper.cast<ForfeitMessage>(null) });
        black.move(e7e5);

        // Then
        await vi.waitFor(() => expect(sessions.map(turnCount)).toEqual([1, 1, 1]));
        expect(TimedLogger.error).toHaveBeenCalledWith(`Failed to handle ${ SCGameSessionType.FORFEIT } from a`, expect.any(TypeError));
    });
});
