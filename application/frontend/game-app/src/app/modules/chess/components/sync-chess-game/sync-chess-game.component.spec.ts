import { gameState, sessionState } from '@testing/chess-state.helper';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { SyncChessGameComponent } from './sync-chess-game.component';
import { ChessBoardComponent } from '../chess/chess-board/chess-board.component';
import SynchronousChessGameSession from '@app/modules/chess/classes/game-sessions/synchronous-chess-game-session';
import SynchronousChessOnlineGameSession, { ChessPayloads, SCGameSessionType } from '@app/modules/chess/classes/game-sessions/synchronous-chess-online-game-session';
import { PlayedChessGame, SessionConfiguration } from '@app/modules/chess/classes/game-sessions/played-chess-game';
import { SealedAction, SealedActionKind } from '@app/modules/chess/classes/game-sessions/sealed-turn';
import { IntermediateTurn } from '@app/modules/chess/classes/turns/intermediate-turn';
import PromotionTurn from '@app/modules/chess/classes/turns/promotion-turn';
import { FenBoard } from '@app/modules/chess/types/fen-board';
import { PastResult } from '@app/modules/room-layout/room-history/past-result';
import SyncTurn from '@app/modules/chess/classes/turns/sync-turn';
import Turn from '@app/modules/chess/classes/turns/turn';
import TurnType from '@app/modules/chess/classes/turns/turn.types';
import { Vec2 } from '@app/modules/chess/classes/vector/vec2';
import ChessBoardHelper from '@app/modules/chess/helpers/chess-board-helper';
import { FenPiece } from '@app/modules/chess/enums/fen-piece.enum';
import { PieceColor } from '@app/modules/chess/enums/piece-color.enum';
import { PieceType } from '@app/modules/chess/enums/piece-type.enum';
import Move, { FenColumn, FenRow } from '@app/modules/chess/interfaces/move';
import { RoomSocketApi } from '@app/services/room-api/room-socket.api';
import { GameEndReason, GameResult } from '@app/modules/chess/classes/games/game-result';
import { Player } from '@app/services/room-manager/classes/player/player';
import { Room } from '@app/services/room-manager/classes/room/room';
import MessageOriginType from '@app/services/room-manager/classes/webrtc/messages/message-origin.types';
import { RoomNetworkMock } from '@testing/room-network.mock';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SOUND_GAP } from '@app/services/sound/game-sounds';
import { SoundService } from '@app/services/sound/sound.service';
import { TestHelper } from '@testing/test.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

describe('SyncChessGameComponent', () => {
    let fixture: ComponentFixture<SyncChessGameComponent>;
    let component: SyncChessGameComponent;
    let network: RoomNetworkMock;

    function session(): SynchronousChessGameSession {
        return TestHelper.cast<{ gameSession(): SynchronousChessGameSession }>(component).gameSession();
    }

    // The texts of its children apart: the player of a seat, then its button
    function text(selector: string): string {
        const element: Element | null = fixture.nativeElement.querySelector(selector);
        return [...element?.childNodes ?? []].filter((node: ChildNode) => node.nodeType !== Node.COMMENT_NODE)
            .map((node: ChildNode) => node.textContent).join(' ').replace(/\s+/g, ' ').trim();
    }

    function skipButton(color: 'black' | 'white'): HTMLButtonElement | null {
        return fixture.nativeElement.querySelector(`.player-information.${ color }-player .skip-button`);
    }

    function played(): PlayedChessGame {
        return sessionState(session()).played();
    }

    /** Every message received is applied, the ones its handling sent included */
    async function applied(): Promise<void> {
        const queue = (): Promise<void> => TestHelper.cast<{ queue: Promise<void> }>(session()).queue;
        for (let last: Promise<void> | null = null; last !== queue();) {
            last = queue();
            await last;
        }
    }

    // The game state is made of signals, its changes are rendered without explicit check
    async function refresh(): Promise<void> {
        await applied();
        await fixture.whenStable();
    }

    async function until(check: () => void): Promise<void> {
        await vi.waitFor(async () => {
            await refresh();
            check();
        });
    }

    function setTurn(turn: Turn): void {
        gameState(session().game)._turn.set(turn);
    }

    function intermediateTurn(): IntermediateTurn {
        return new IntermediateTurn({ whiteTarget: [FenColumn.E, FenRow._4], blackTarget: [FenColumn.E, FenRow._5], whiteMove: null, blackMove: null });
    }

    function promotionTurn(color: PieceColor): PromotionTurn {
        return new PromotionTurn({
            whiteFenCoordinate: color === PieceColor.WHITE ? [FenColumn.A, FenRow._8] : null,
            blackFenCoordinate: color === PieceColor.BLACK ? [FenColumn.A, FenRow._1] : null,
            whitePiece: null,
            blackPiece: null,
        }, new SyncTurn());
    }

    function board(): ChessBoardComponent {
        return fixture.debugElement.query(By.directive(ChessBoardComponent)).componentInstance;
    }

    function receive<Type extends keyof ChessPayloads>(type: Type, payload: ChessPayloads[Type], from: string = 'remote'): void {
        network.onMessage$.next({ type, payload, origin: MessageOriginType.ROOM_SERVICE, from });
    }

    // The remote player commits to its move, then reveals it
    async function remotePlay(move: Move | null, color: PieceColor = PieceColor.BLACK): Promise<void> {
        const { index: game, turnCount: turn }: PlayedChessGame = played();
        const action: SealedAction = { kind: SealedActionKind.MOVE, move };
        const commitment: string = await SynchronousChessOnlineGameSession.commitment(turn, color, action, 'salt');
        receive(SCGameSessionType.COMMIT, { game, turn, commitment });
        receive(SCGameSessionType.REVEAL, { game, turn, action, salt: 'salt' });
        await vi.waitFor(() => expect(session().game.colorHasPlayed(color) || played().turnCount > turn).toEqual(true));
    }

    // The remote player commits to its move then reveals it at once, its commitment mocked
    function remoteSealed(turn: number, move: Move): void {
        const game: number = played().index;
        receive(SCGameSessionType.COMMIT, { game, turn, commitment: 'c' });
        receive(SCGameSessionType.REVEAL, { game, turn, action: { kind: SealedActionKind.MOVE, move }, salt: 'salt' });
    }

    /** The local player drags a piece, from a cell of the board to another one */
    function drag(from: Vec2, to: Vec2): void {
        board().piecePicked.emit(from);
        board().pieceDropped.emit(to);
    }

    /** The pieces the local player may drag */
    function draggable(): number {
        return fixture.nativeElement.querySelectorAll('.grab-available').length;
    }

    function readyButton(): HTMLButtonElement | null {
        return fixture.nativeElement.querySelector('#setup #ready');
    }

    /** The seats showing their player ready */
    function readySeats(): ReadonlyArray<string> {
        return [...fixture.nativeElement.querySelectorAll('.chess-seat:has(.ready)')].map((seat: Element) => seat.id);
    }

    function rematchButton(): HTMLButtonElement | null {
        return fixture.nativeElement.querySelector('#rematch');
    }

    /** Another player is ready, or withdraws, having seen the seats as this page does */
    function remoteReady(ready: boolean = true, from: string = 'remote'): void {
        const { revision } = TestHelper.cast<{ revision: number }>(session().matchStart);
        receive(SCGameSessionType.READY, { ready, revision }, from);
    }

    function seatButtons(color: 'black' | 'white'): HTMLButtonElement[] {
        return [...fixture.nativeElement.querySelectorAll(`.${ color }-seat .seat-button`)];
    }

    function seatButton(color: 'black' | 'white', label: string): HTMLButtonElement | undefined {
        return seatButtons(color).find((button: HTMLButtonElement) => button.textContent?.trim() === label);
    }

    /** The remote player takes a seat, or leaves its own with no color */
    function remoteSeat(color: PieceColor): void {
        receive(SCGameSessionType.SEAT, { color });
    }

    // A room with the local player and a remote one, no one seated yet
    async function joinOnlineRoom(hostName?: string): Promise<void> {
        network = new RoomNetworkMock('local', true, hostName);
        const room: Room<ChessPayloads> = new Room<ChessPayloads>(TestHelper.cast<RoomSocketApi>({}), network.roomNetwork);
        fixture.componentRef.setInput('room', room);
        await fixture.whenStable();
        network.playerAdded$.next(TestHelper.cast<Player>({ name: 'remote', isLocal: false, sendData: vi.fn() }));
        await refresh();
    }

    // The local player takes its seat with its button, the remote one takes the other seat: before it for black, the
    // local player seeing the board from the free seat
    async function takeSeats(localColor: PieceColor = PieceColor.WHITE): Promise<void> {
        await joinOnlineRoom();
        if (localColor === PieceColor.WHITE) {
            seatButton('white', 'Play white')?.click();
            remoteSeat(PieceColor.BLACK);
        } else {
            remoteSeat(PieceColor.WHITE);
            await refresh();
            seatButton('black', 'Play black')?.click();
        }
        await refresh();
    }

    /** Both players are ready: the game starts */
    async function getReady(): Promise<void> {
        readyButton()?.click();
        remoteReady();
        await refresh();
        expect(session().started()).toBe(true);
    }

    async function createOnlineGame(localColor: PieceColor = PieceColor.WHITE): Promise<void> {
        await takeSeats(localColor);
        await getReady();
    }

    /** The chain ends the game in progress */
    async function endGame(result: GameResult): Promise<void> {
        gameState(session().game)._result.set(result);
        played().settle();
        await refresh();
    }

    async function playAgain(): Promise<void> {
        rematchButton()?.click();
        await refresh();
    }

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [SyncChessGameComponent],
            // Provided by the page
            providers: [MatchLeaveWarning],
        }).compileComponents();

        fixture = TestBed.createComponent(SyncChessGameComponent);
        component = fixture.componentInstance;
    });

    test('should play a local game without room', async () => {
        // When
        fixture.componentRef.setInput('room', undefined);
        await fixture.whenStable();

        // Then
        expect(fixture.nativeElement.textContent).toContain('Black player: Waiting');
        expect(fixture.nativeElement.textContent).toContain('White player: Waiting');
        expect(text('.spectators')).toEqual('Spectators: 0');
        expect(seatButtons('white')).toEqual([]);
        expect(seatButtons('black')).toEqual([]);
        expect(fixture.nativeElement.textContent).toContain('Turn: Synchronous');
        expect(text('.player-information.black-player')).toContain('none waiting');
        expect(skipButton('white')).toBeNull();
        expect(skipButton('black')).toBeNull();
        expect(component.moveColor()).toEqual(PieceColor.NONE);
        expect(component.history()).toEqual([]);
        expect(component.pastResults()).toEqual([]);
        // No player to wait for, nor to be ready
        expect(text('#game-status')).toEqual('');
        expect(fixture.nativeElement.querySelector('#setup')).toBeNull();
        expect(rematchButton()).toBeNull();
        expect(readySeats()).toEqual([]);
        expect(draggable()).toEqual(0);
    });

    test('should display the players of an online game', async () => {
        // When
        await createOnlineGame();

        // Then
        expect(text('.black-seat')).toEqual('Black player: remote');
        expect(text('.white-seat')).toEqual('White player: local');
        expect(text('.spectators')).toEqual('Spectators: 0');
        expect(component.moveColor()).toEqual(PieceColor.WHITE);
        expect(component.canSkip()).toEqual(false);
        expect(skipButton('white')).toBeNull();
        expect(skipButton('black')).toBeNull();
    });

    test('should let a participant take the free seat at the bottom of the board, then leave it', async () => {
        // Given
        await joinOnlineRoom();

        // Then: a single seat to take, white at the bottom
        expect(text('#seat-top')).toEqual('Black player: Waiting');
        expect(text('#seat-bottom')).toEqual('White player: Waiting Play white');
        expect(text('.spectators')).toEqual('Spectators: 2');
        expect(component.moveColor()).toEqual(PieceColor.NONE);
        expect(board().flipped()).toBe(false);

        // When
        seatButton('white', 'Play white')?.click();
        await refresh();

        // Then
        expect(text('#seat-bottom')).toEqual('White player: local Leave the seat');
        expect(text('#seat-top')).toEqual('Black player: Waiting');
        expect(text('.spectators')).toEqual('Spectators: 1');

        // When
        seatButton('white', 'Leave the seat')?.click();
        await refresh();

        // Then
        expect(text('#seat-bottom')).toEqual('White player: Waiting Play white');
        expect(text('.spectators')).toEqual('Spectators: 2');
    });

    test('should show the board from the side of black to a participant who may take it, then plays it', async () => {
        // Given
        await joinOnlineRoom();

        // When
        remoteSeat(PieceColor.WHITE);
        await refresh();

        // Then
        expect(text('#seat-top')).toEqual('White player: remote');
        expect(text('#seat-bottom')).toEqual('Black player: Waiting Play black');
        expect(board().flipped()).toBe(true);
        expect(text('.player-information.top-player')).toContain('waiting');

        // When
        seatButton('black', 'Play black')?.click();
        await refresh();

        // Then
        expect(text('#seat-bottom')).toEqual('Black player: local Leave the seat');
        expect(board().flipped()).toBe(true);
        expect(fixture.nativeElement.querySelector('.player-information.bottom-player.black-player')).not.toBeNull();

        // When
        seatButton('black', 'Leave the seat')?.click();
        await refresh();

        // Then: the free seat stays at the bottom
        expect(text('#seat-bottom')).toEqual('Black player: Waiting Play black');
    });

    test('should not offer a seat taken by another participant', async () => {
        // Given
        await joinOnlineRoom();

        // When
        remoteSeat(PieceColor.BLACK);
        await refresh();

        // Then
        expect(text('.black-seat')).toEqual('Black player: remote');
        expect(text('.white-seat')).toEqual('White player: Waiting Play white');
    });

    test.each([PieceColor.WHITE, PieceColor.BLACK])('should let the player of %s free the seat of the other one, away, before the game starts', async (localColor: PieceColor) => {
        // Given
        await takeSeats(localColor);
        const away: 'black' | 'white' = localColor === PieceColor.WHITE ? 'black' : 'white';
        expect(seatButton(away, 'Free the seat')).toBeUndefined();

        // When the other player leaves the room
        network.playerRemoved$.next(TestHelper.cast<Player>({ name: 'remote', isLocal: false }));
        await refresh();

        // Then
        expect(text('#seat-top')).toEqual(`${ away === 'black' ? 'Black' : 'White' } player: remote Free the seat`);
        expect(text('#game-status')).toEqual('Waiting for remote to come back, or for the seat to be freed.');
        expect(readyButton()?.disabled).toBe(true);

        // When
        const transmit = vi.spyOn(component.room() as Room<ChessPayloads>, 'transmitMessage');
        const release: HTMLButtonElement = seatButton(away, 'Free the seat') as HTMLButtonElement;
        release.click();
        release.click();
        await refresh();

        // Then
        expect(text('#seat-top')).toEqual(`${ away === 'black' ? 'Black' : 'White' } player: Waiting`);
        expect(text('#game-status')).toEqual('');
        expect(transmit).toHaveBeenCalledExactlyOnceWith(SCGameSessionType.UNSEAT, { color: localColor === PieceColor.WHITE ? PieceColor.BLACK : PieceColor.WHITE, name: 'remote' });
    });

    test('should let the host, a spectator, free the seat of a player away at the bottom of the board, before the game starts', async () => {
        // Given: the local participant hosts the room, two others are seated
        await joinOnlineRoom('local');
        network.playerAdded$.next(TestHelper.cast<Player>({ name: 'other', isLocal: false, sendData: vi.fn() }));
        remoteSeat(PieceColor.WHITE);
        receive(SCGameSessionType.SEAT, { color: PieceColor.BLACK }, 'other');
        await refresh();

        // When the player of white leaves the room
        network.playerRemoved$.next(TestHelper.cast<Player>({ name: 'remote', isLocal: false }));
        await refresh();

        // Then
        expect(text('#seat-bottom')).toEqual('White player: remote Free the seat');

        // When
        seatButton('white', 'Free the seat')?.click();
        await refresh();

        // Then: the seat is free, at the bottom of the board
        expect(text('#seat-bottom')).toEqual('White player: Waiting Play white');
    });

    test('should wait for every player away, their names listed in the language of the page', async () => {
        // Given: both players away during the game, set before the first render
        network = new RoomNetworkMock('local', true);
        fixture.componentRef.setInput('room', new Room<ChessPayloads>(TestHelper.cast<RoomSocketApi>({}), network.roomNetwork));
        const players: SessionConfiguration = { whitePlayer: 'alice', blackPlayer: 'bob' };
        sessionState(session()).setConfiguration(players);
        played().start(players);

        // When
        await refresh();

        // Then
        expect(text('#game-status')).toEqual('Waiting for alice and bob to come back…');
    });

    test('should start the game once both players are ready, the seats then final', async () => {
        // Given: a free seat tells itself it waits for its player
        await joinOnlineRoom();
        seatButton('white', 'Play white')?.click();
        await refresh();
        expect([text('#game-status'), text('#ready-count')]).toEqual(['', 'Ready: 0/1']);

        // When
        remoteSeat(PieceColor.BLACK);
        await refresh();

        // Then: no piece moves before the start
        expect([text('#game-status'), text('#ready-count')]).toEqual(['Click Ready when you want to start.', 'Ready: 0/2']);
        expect(readySeats()).toEqual([]);
        expect([component.moveColor(), draggable()]).toEqual([PieceColor.NONE, 0]);
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(false);

        // When
        readyButton()?.click();
        await refresh();

        // Then
        expect([text('#game-status'), text('#ready-count')]).toEqual(['Waiting for remote to be ready.', 'Ready: 1/2']);
        expect(readySeats()).toEqual(['seat-bottom']);
        expect(text('#seat-bottom .chess-seat-label')).toEqual('White player: local');
        expect([component.moveColor(), draggable()]).toEqual([PieceColor.NONE, 0]);

        // When
        remoteReady();
        await refresh();

        // Then: the band gives way to the game, leaving the page asks to confirm
        expect(fixture.nativeElement.querySelector('#setup')).toBeNull();
        expect(text('#game-status')).toEqual('');
        expect(readySeats()).toEqual([]);
        expect([component.moveColor(), draggable()]).toEqual([PieceColor.WHITE, 16]);
        expect(seatButtons('white')).toEqual([]);
        expect(seatButtons('black')).toEqual([]);
        expect(text('.white-seat')).toEqual('White player: local');
        expect(rematchButton()).toBeNull();
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(true);
    });

    test('should show the other player ready, until it withdraws', async () => {
        // Given
        await takeSeats();

        // When
        remoteReady();
        await refresh();

        // Then
        expect(readySeats()).toEqual(['seat-top']);
        expect(text('#seat-top .chess-seat-label')).toEqual('Black player: remote');
        expect([text('#game-status'), text('#ready-count')]).toEqual(['Click Ready when you want to start.', 'Ready: 1/2']);

        // When
        remoteReady(false);
        await refresh();

        // Then
        expect(readySeats()).toEqual([]);
        expect(session().started()).toBe(false);
    });

    test('should show a spectator the players awaited, without button', async () => {
        // Given
        await joinOnlineRoom();
        network.playerAdded$.next(TestHelper.cast<Player>({ name: 'other', isLocal: false, sendData: vi.fn() }));

        // When
        remoteSeat(PieceColor.WHITE);
        receive(SCGameSessionType.SEAT, { color: PieceColor.BLACK }, 'other');
        await refresh();

        // Then
        expect([text('#game-status'), text('#ready-count')]).toEqual(['Waiting for remote, other to be ready.', 'Ready: 0/2']);
        expect(readyButton()).toBeNull();

        // When
        remoteReady(true, 'other');
        await refresh();

        // Then
        expect(text('#game-status')).toEqual('Waiting for remote to be ready.');
        expect(readySeats()).toEqual(['seat-top']);

        // When the game started is over
        remoteReady();
        await refresh();
        expect(session().started()).toBe(true);
        await endGame({ winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE });

        // Then: only its players play again
        expect(session().seatsOpen()).toBe(true);
        expect(rematchButton()).toBeNull();
        expect(seatButtons('white')).toEqual([]);
    });

    test('should clear the board for a new game once the former one is over, both players ready again', async () => {
        // Given
        await createOnlineGame();
        const initial: FenBoard = board().fenBoard();
        drag(new Vec2(4, 6), new Vec2(4, 4));
        await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
        await refresh();
        expect(board().fenBoard()).not.toEqual(initial);

        // When
        await endGame({ winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE });

        // Then: the seats open again, the result over the board until the new game
        expect(text('.game-result')).toEqual('Checkmate: White wins');
        expect(text('#seat-bottom')).toEqual('White player: local Leave the seat');
        expect(text('#game-status')).toEqual('');
        expect(rematchButton()?.textContent.trim()).toEqual('Play again');
        expect(fixture.nativeElement.querySelector('#setup')).toBeNull();
        expect(component.history()).toHaveLength(2);
        expect(component.pastResults()).toEqual([]);

        // When
        const transmit = vi.spyOn(component.room() as Room<ChessPayloads>, 'transmitMessage');
        const button: HTMLButtonElement | null = rematchButton();
        button?.click();
        button?.click();
        await refresh();

        // Then
        expect(transmit).toHaveBeenCalledExactlyOnceWith(SCGameSessionType.REMATCH, { game: 1 });
        expect(board().fenBoard()).toEqual(initial);
        expect(fixture.nativeElement.querySelector('.game-result')).toBeNull();
        expect(rematchButton()).toBeNull();
        expect([text('#game-status'), text('#ready-count')]).toEqual(['Click Ready when you want to start.', 'Ready: 0/2']);
        expect(draggable()).toEqual(0);
        expect(component.history()).toEqual([]);
        expect(component.pastResults().map(pastLine)).toEqual(['Game 1, local (White) and remote (Black): Checkmate: White wins']);

        // When
        await getReady();

        // Then
        expect(fixture.nativeElement.querySelector('#setup')).toBeNull();
        expect(draggable()).toEqual(16);
    });

    test('should offer a new game once both seats are taken only', async () => {
        // Given
        await createOnlineGame();
        await endGame({ winner: PieceColor.NONE, reason: GameEndReason.STALEMATE });
        expect(rematchButton()).not.toBeNull();

        // When
        remoteSeat(PieceColor.NONE);
        await refresh();

        // Then
        expect(text('#seat-top')).toEqual('Black player: Waiting');
        expect(rematchButton()).toBeNull();

        // When
        remoteSeat(PieceColor.BLACK);
        await refresh();

        // Then
        expect(rematchButton()).not.toBeNull();
    });

    test('should list the games over with the players of each one, the latest first', async () => {
        // Given: the players swap their seats once the first game is over
        await createOnlineGame();
        await endGame({ winner: PieceColor.BLACK, reason: GameEndReason.KING_CAPTURED });
        seatButton('white', 'Leave the seat')?.click();
        remoteSeat(PieceColor.WHITE);
        await refresh();
        seatButton('black', 'Play black')?.click();
        await refresh();
        await playAgain();
        await getReady();

        // Then: the second game in progress is not one of them
        expect(component.pastResults().map(pastLine)).toEqual(['Game 1, local (White) and remote (Black): King captured: Black wins']);

        // When
        await endGame({ winner: PieceColor.WHITE, reason: GameEndReason.AWAY });
        await playAgain();

        // Then
        expect(component.pastResults().map(pastLine)).toEqual([
            'Game 2, remote (White) and local (Black): Black was away when the time ran out: White wins',
            'Game 1, local (White) and remote (Black): King captured: Black wins',
        ]);
        expect(component.pastResults().map(({ number, verification }: Readonly<PastResult>) => [number, verification])).toEqual([[2, null], [1, null]]);
    });

    test('should highlight the possible plays of a clicked piece', async () => {
        // Given
        await createOnlineGame();

        // When
        board().pieceClicked.emit(new Vec2(4, 6));
        await refresh();

        // Then
        expect(fixture.nativeElement.querySelectorAll('.valid-move')).toHaveLength(2);
    });

    test('should display that the opponent has played', async () => {
        // Given
        await createOnlineGame();

        // When
        await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
        await refresh();

        // Then
        expect(component.hasPlayed(PieceColor.BLACK)).toEqual(true);
        expect(text('.player-information.black-player')).toContain('played');
    });

    test('should play a synchronous turn', async () => {
        // Given
        await createOnlineGame();

        // When
        drag(new Vec2(4, 6), new Vec2(4, 4));
        await refresh();

        // Then
        expect(component.hasPlayed(PieceColor.WHITE)).toEqual(true);
        expect(component.hasPlayed(PieceColor.BLACK)).toEqual(false);
        expect(text('.player-information.white-player')).toContain('played');

        // When
        await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
        await refresh();

        // Then
        expect(component.lastMove(PieceColor.WHITE)).toEqual({ key: 'chess.game.lastMove.move', params: { from: 'E2', to: 'E4' } });
        expect(component.lastMove(PieceColor.BLACK)).toEqual({ key: 'chess.game.lastMove.move', params: { from: 'E7', to: 'E5' } });
        expect(text('.player-information.black-player')).toContain('E7 -> E5');
        // The turn in the history of the game, read by the page
        expect(component.history().map(translated)).toEqual(['Turn 1 · White: E2 → E4', 'Turn 1 · Black: E7 → E5']);
    });

    test('should play the sound of a seat taken, by the local player or another one, not of a seat left', async () => {
        // Given
        await joinOnlineRoom();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        seatButton('white', 'Play white')?.click();
        await refresh();
        remoteSeat(PieceColor.BLACK);
        await refresh();
        seatButton('white', 'Leave the seat')?.click();
        await refresh();

        // Then
        expect(session().configuration()).toEqual({ whitePlayer: undefined, blackPlayer: 'remote' });
        expect(play.mock.calls).toEqual([[SoundEffect.SEAT_TAKEN, 0], [SoundEffect.SEAT_TAKEN, 0]]);
    });

    test('should play the sound of a turn once run, on every page', async () => {
        // Given
        await createOnlineGame();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When the local player moves alone
        drag(new Vec2(4, 6), new Vec2(4, 4));
        await refresh();

        // Then: no turn run
        expect(play).not.toHaveBeenCalled();

        // When
        await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
        await refresh();

        // Then
        expect(play).toHaveBeenCalledExactlyOnceWith(SoundEffect.CHESS_MOVE, 0);
    });

    test('should play no sound of the history of the room it catches up with', async () => {
        // Given
        await createOnlineGame();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const isHistory = vi.spyOn(TestHelper.cast<Room<ChessPayloads>>(component.room()), 'isHistory').mockReturnValue(true);
        drag(new Vec2(4, 6), new Vec2(4, 4));

        // When the reveals of the turn are in the history
        await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
        await vi.waitFor(() => expect(session().game.playedTurns()).toHaveLength(1));
        await refresh();

        // Then
        expect(session().game.playedTurns()).toHaveLength(1);
        expect(play).not.toHaveBeenCalled();

        // When the next turn is live
        isHistory.mockReturnValue(false);
        drag(new Vec2(3, 6), new Vec2(3, 4));
        await remotePlay({ from: [FenColumn.D, FenRow._7], to: [FenColumn.D, FenRow._6] });
        await refresh();

        // Then: the pawn of E5 may take the one of D4, an intermediate turn starts after the moves
        expect(play.mock.calls).toEqual([[SoundEffect.CHESS_MOVE, 0], [SoundEffect.CHESS_TURN_START, SOUND_GAP]]);
    });

    test('should play the sound of a live turn only, run in the render of the history of the room before it', async () => {
        // Given: a black pawn white may take, the commitments checked in microtasks only, as no render may run between the
        // history and the live turn
        await createOnlineGame();
        gameState(session().game)._fenBoard.update((fenBoard) => ChessBoardHelper.setFenPiece(fenBoard, [FenColumn.D, FenRow._3], FenPiece.BLACK_PAWN));
        await refresh();
        vi.spyOn(SynchronousChessOnlineGameSession, 'commitment').mockResolvedValue('c');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const isHistory = vi.spyOn(TestHelper.cast<Room<ChessPayloads>>(component.room()), 'isHistory').mockReturnValue(true);

        // When a turn of the history takes the pawn
        drag(new Vec2(4, 6), new Vec2(3, 5));
        remoteSealed(0, { from: [FenColumn.A, FenRow._7], to: [FenColumn.A, FenRow._6] });
        await applied();

        // And the next turn is live, a plain move, rendered with it
        isHistory.mockReturnValue(false);
        expect(session().game.playedTurns()).toHaveLength(1);
        drag(new Vec2(7, 6), new Vec2(7, 5));
        remoteSealed(1, { from: [FenColumn.H, FenRow._7], to: [FenColumn.H, FenRow._6] });
        await applied();
        expect(session().game.playedTurns()).toHaveLength(2);
        await refresh();

        // Then: the live turn is heard from the board the history left, its capture not heard
        expect(play.mock.calls).toEqual([[SoundEffect.CHESS_MOVE, 0]]);
    });

    describe('the sounds of a new game', () => {
        /** A black pawn the pawn of E2 may take */
        function pawnToTake(): void {
            gameState(session().game)._fenBoard.update((fenBoard: FenBoard) => ChessBoardHelper.setFenPiece(fenBoard, [FenColumn.D, FenRow._3], FenPiece.BLACK_PAWN));
        }

        test('should clear the board and start silently, a seat taken still heard', async () => {
            // Given
            await createOnlineGame();
            drag(new Vec2(4, 6), new Vec2(4, 4));
            await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
            await endGame({ winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE });
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When
            await playAgain();
            await getReady();

            // Then
            expect(session().pastGames()).toHaveLength(1);
            expect(play).not.toHaveBeenCalled();

            // When a seat is taken in the render of the board cleared
            await endGame({ winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE });
            rematchButton()?.click();
            remoteSeat(PieceColor.NONE);
            remoteSeat(PieceColor.BLACK);
            await refresh();

            // Then
            expect(session().pastGames()).toHaveLength(2);
            expect(play).toHaveBeenCalledExactlyOnceWith(SoundEffect.SEAT_TAKEN, 0);
        });

        test('should hear the first turn of the new game from its own board, on a page reloaded during the former one', async () => {
            // Given: the first turn of the former game is in the history of the room
            await createOnlineGame();
            const isHistory = vi.spyOn(TestHelper.cast<Room<ChessPayloads>>(component.room()), 'isHistory').mockReturnValue(true);
            drag(new Vec2(4, 6), new Vec2(4, 4));
            await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
            await until(() => expect(played().chainTurnCount()).toEqual(1));
            isHistory.mockReturnValue(false);
            expect(session().liveTurns().history).toEqual(1);
            await endGame({ winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE });
            await playAgain();
            await getReady();
            expect(session().liveTurns()).toEqual({ count: 0, history: 0, board: session().game.fenBoard() });
            pawnToTake();
            await refresh();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When
            drag(new Vec2(4, 6), new Vec2(3, 5));
            await remotePlay({ from: [FenColumn.A, FenRow._7], to: [FenColumn.A, FenRow._6] });
            await refresh();

            // Then
            expect(session().game.playedTurns()).toHaveLength(1);
            expect(play.mock.calls).toEqual([[SoundEffect.CHESS_CAPTURE, 0]]);
        });
    });

    test('should skip an intermediate turn', async () => {
        // Given
        await createOnlineGame();
        setTurn(new IntermediateTurn({ whiteTarget: [FenColumn.E, FenRow._4], blackTarget: null, whiteMove: null, blackMove: null }));
        await refresh();

        // When
        skipButton('white')?.click();
        await refresh();

        // Then
        expect(skipButton('black')).toBeNull();
        expect(component.turnType()).toEqual('chess.game.turn.sync');
        expect(component.lastMove(PieceColor.WHITE)).toEqual({ key: 'chess.game.lastMove.passed' });
        expect(text('.player-information.white-player')).toContain('passed');
        expect(component.canSkip()).toEqual(false);
    });

    test('should not be able to skip a synchronous turn', async () => {
        // Given
        await createOnlineGame();

        // When
        const call = (): void => component.skip();

        // Then
        expect(call).toThrow('A synchronous turn can not be skipped');
    });

    test('should display the skipped moves', async () => {
        // Given
        await createOnlineGame();
        const blackMove: Move = { from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] };

        // When
        vi.spyOn(session().game, 'lastMoveTurnAction').mockReturnValue({ whiteMove: null, blackMove });

        // Then
        expect(component.lastMove(PieceColor.WHITE)).toEqual({ key: 'chess.game.lastMove.passed' });
        expect(component.lastMove(PieceColor.BLACK)).toEqual({ key: 'chess.game.lastMove.move', params: { from: 'E7', to: 'E5' } });
    });

    test('should display the black interactions when black is playing', async () => {
        // Given
        await createOnlineGame(PieceColor.BLACK);

        // When
        setTurn(intermediateTurn());
        await refresh();

        // Then
        expect(skipButton('black')).not.toBeNull();
        expect(skipButton('white')).toBeNull();

        // When
        const moveSpy = vi.spyOn(session(), 'move').mockImplementation(() => undefined);
        skipButton('black')?.click();

        // Then
        expect(moveSpy).toHaveBeenCalledWith(null);

        // When
        gameState(session().game)._isBlackInCheck.set(true);
        await refresh();

        // Then
        expect(skipButton('black')).toBeNull();
        expect(text('.player-information.black-player .check')).toEqual('Check');
    });

    test('should display the check and checkmate states', async () => {
        // Given
        await createOnlineGame();
        setTurn(intermediateTurn());

        // When
        gameState(session().game)._isWhiteInCheck.set(true);
        await refresh();

        // Then
        expect(skipButton('white')).toBeNull();
        expect(text('.player-information.white-player .check')).toEqual('Check');

        // When the other player is in check, at the top of the board
        gameState(session().game)._isBlackInCheck.set(true);
        await refresh();

        // Then
        expect(text('.player-information.top-player.black-player .check')).toEqual('Check');

        // When
        gameState(session().game)._isWhiteInCheckmate.set(true);
        gameState(session().game)._isBlackInCheck.set(true);
        gameState(session().game)._isBlackInCheckmate.set(true);
        gameState(session().game)._result.set({ winner: PieceColor.NONE, reason: GameEndReason.DOUBLE_CHECKMATE });
        await refresh();

        // Then
        expect(text('.player-information.white-player .check')).toEqual('Checkmate');
        expect(text('.player-information.black-player .check')).toEqual('Checkmate');
        expect(text('.player-information.white-player')).not.toContain('Last move');
        expect(component.displayInteractions(PieceColor.WHITE)).toEqual(false);
        expect(component.displayInteractions(PieceColor.BLACK)).toEqual(false);
    });

    test.each([
        { result: { winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE }, message: 'Checkmate: White wins' },
        { result: { winner: PieceColor.BLACK, reason: GameEndReason.CHECKMATE }, message: 'Checkmate: Black wins' },
        { result: { winner: PieceColor.WHITE, reason: GameEndReason.KING_CAPTURED }, message: 'King captured: White wins' },
        { result: { winner: PieceColor.BLACK, reason: GameEndReason.KING_CAPTURED }, message: 'King captured: Black wins' },
        { result: { winner: PieceColor.NONE, reason: GameEndReason.KING_CAPTURED }, message: 'Draw: both kings were captured' },
        { result: { winner: PieceColor.NONE, reason: GameEndReason.DOUBLE_CHECKMATE }, message: 'Draw: both players are checkmated' },
        { result: { winner: PieceColor.NONE, reason: GameEndReason.STALEMATE }, message: 'Draw: stalemate, a player can no longer move' },
        { result: { winner: PieceColor.NONE, reason: GameEndReason.THREEFOLD_REPETITION }, message: 'Draw: the same position occurred three times' },
        { result: { winner: PieceColor.NONE, reason: GameEndReason.FIFTY_TURNS }, message: 'Draw: 50 turns without a pawn move or a capture' },
        { result: { winner: PieceColor.NONE, reason: GameEndReason.INSUFFICIENT_MATERIAL }, message: 'Draw: not enough pieces left to checkmate' },
        { result: { winner: PieceColor.WHITE, reason: GameEndReason.AWAY }, message: 'Black was away when the time ran out: White wins' },
        { result: { winner: PieceColor.BLACK, reason: GameEndReason.AWAY }, message: 'White was away when the time ran out: Black wins' },
    ])('should display the end of the game: $message', async ({ result, message }) => {
        // Given
        await createOnlineGame();
        expect(fixture.nativeElement.querySelector('.game-result')).toBeNull();
        expect(component.resultText()).toBeUndefined();

        // When
        gameState(session().game)._result.set(result);
        await refresh();

        // Then
        expect(text('.game-result')).toEqual(message);
        expect(component.displayInteractions(PieceColor.WHITE)).toEqual(false);
        expect(text('.player-information.white-player')).not.toContain('Last move');
    });

    test('should tell first in the history the player away who lost the game', async () => {
        // Given
        await createOnlineGame();

        // When
        gameState(session().game)._result.set({ winner: PieceColor.BLACK, reason: GameEndReason.AWAY });

        // Then
        expect(component.history().map(translated)).toEqual(['White was away when the time ran out']);
    });

    describe('the clock of a player away', () => {
        /** The clock runs on fake timers, the commitments on real ones */
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        async function elapse(seconds: number): Promise<void> {
            vi.advanceTimersByTime(seconds * 1000);
            await refresh();
        }

        /** The local player, white, plays a turn with the remote one, then its move of the next turn */
        async function playedSecondTurn(): Promise<void> {
            await createOnlineGame();
            drag(new Vec2(4, 6), new Vec2(4, 4));
            await remotePlay({ from: [FenColumn.E, FenRow._7], to: [FenColumn.E, FenRow._5] });
            drag(new Vec2(3, 6), new Vec2(3, 4));
            // The chain holds the turn, then the commitment the claim is checked with
            await until(() => {
                expect(played().chainTurnCount()).toEqual(1);
                expect(played().commitments.has(1, PieceColor.WHITE)).toBe(true);
            });
        }

        test('should claim the game of the other player away 30 seconds after the local player played', async () => {
            // Given
            await playedSecondTurn();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            expect(text('#game-status')).toEqual('');

            // When the other player leaves the room
            network.playerRemoved$.next(TestHelper.cast<Player>({ name: 'remote', isLocal: false }));
            await refresh();

            // Then
            expect(text('#game-status')).toEqual('Waiting for remote to come back…');
            expect(text('#away-clock')).toEqual('30 s');

            // When
            await elapse(25);

            // Then: the clock runs out
            expect(fixture.nativeElement.querySelector('#away-clock').classList).toContain('text-app-clock-low');

            // When
            await elapse(5);

            // Then
            await vi.waitFor(() => expect(text('.game-result')).toEqual('Black was away when the time ran out: White wins'));
            await refresh();
            expect(text('#game-status')).toEqual('');
            expect(fixture.nativeElement.querySelector('#away-clock')).toBeNull();
            expect(component.history().map(translated)).toEqual([
                'Black was away when the time ran out',
                'Turn 1 · White: E2 → E4',
                'Turn 1 · Black: E7 → E5',
            ]);
            expect(play).toHaveBeenCalledExactlyOnceWith(SoundEffect.GAME_WON, 0);
        });

        test('should stop the clock when the other player comes back', async () => {
            // Given
            await playedSecondTurn();
            network.playerRemoved$.next(TestHelper.cast<Player>({ name: 'remote', isLocal: false }));
            await refresh();
            await elapse(10);
            expect(text('#away-clock')).toEqual('20 s');

            // When
            network.playerAdded$.next(TestHelper.cast<Player>({ name: 'remote', isLocal: false, sendData: vi.fn() }));
            await refresh();
            await elapse(30);

            // Then
            expect(fixture.nativeElement.querySelector('#away-clock')).toBeNull();
            expect(text('#game-status')).toEqual('');
            expect(component.resultText()).toBeUndefined();
        });
    });

    test('should reject an unknown end of the game', async () => {
        // Given
        await createOnlineGame();

        // When
        gameState(session().game)._result.set(TestHelper.cast<GameResult>({ winner: PieceColor.NONE, reason: 'unknown' }));

        // Then
        expect(() => component.resultText()).toThrow('Unhandled switch case: unknown');
    });

    test('should display the promotion choices of the playing color', async () => {
        // Given
        await createOnlineGame();
        const promoteSpy = vi.spyOn(session(), 'promote').mockImplementation(() => undefined);

        // When
        setTurn(promotionTurn(PieceColor.WHITE));
        await refresh();

        // Then
        expect(fixture.nativeElement.textContent).toContain('Turn: Promotion');
        expect(fixture.nativeElement.querySelector('#promotion-title')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.promotion-list.white-player')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.promotion-list.black-player')).toBeNull();
        expect(component.moveColor()).toEqual(PieceColor.NONE);

        // When
        (fixture.nativeElement.querySelector('.promotion-list.white-player app-chess-piece') as HTMLElement).click();

        // Then
        expect(promoteSpy).toHaveBeenCalledWith(PieceType.ROOK);

        // When
        setTurn(promotionTurn(PieceColor.BLACK));
        await refresh();

        // Then
        expect(fixture.nativeElement.querySelector('.promotion-list.white-player')).toBeNull();
        expect(fixture.nativeElement.querySelector('.promotion-list.black-player')).toBeNull();
    });

    test('should display the black promotion choices when black is playing', async () => {
        // Given
        await createOnlineGame(PieceColor.BLACK);
        const promoteSpy = vi.spyOn(session(), 'promote').mockImplementation(() => undefined);

        // When
        setTurn(promotionTurn(PieceColor.BLACK));
        await refresh();
        (fixture.nativeElement.querySelector('.promotion-list.black-player app-chess-piece') as HTMLElement).click();

        // Then
        expect(fixture.nativeElement.querySelector('.promotion-list.white-player')).toBeNull();
        expect(promoteSpy).toHaveBeenCalledWith(PieceType.ROOK);
    });

    test('should name the intermediate turn and reject unknown turns', async () => {
        // Given
        await createOnlineGame();
        const getTurnTypeSpy = vi.spyOn(session().game, 'getTurnType');

        // When
        getTurnTypeSpy.mockReturnValue(TurnType.MOVE_INTERMEDIATE);

        // Then
        expect(component.turnType()).toEqual('chess.game.turn.intermediate');

        // When
        getTurnTypeSpy.mockReturnValue('unknown' as TurnType);

        // Then
        expect(() => component.turnType()).toThrow('Unhandled switch case: unknown');
    });

    test('should destroy the game session', async () => {
        // Given
        await createOnlineGame();
        const destroySpy = vi.spyOn(session(), 'destroy');

        // When
        fixture.destroy();

        // Then
        expect(destroySpy).toHaveBeenCalledTimes(1);
    });
});
