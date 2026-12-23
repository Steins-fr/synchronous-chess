import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { SynchronousChess } from './synchronous-chess';
import { SessionConfiguration } from '@app/modules/chess/classes/game-sessions/played-chess-game';
import SynchronousChessGameSession from '@app/modules/chess/classes/game-sessions/synchronous-chess-game-session';
import { SCGameSessionType } from '@app/modules/chess/classes/game-sessions/synchronous-chess-online-game-session';
import { GameEndReason } from '@app/modules/chess/classes/games/game-result';
import { SyncChessGameComponent } from '@app/modules/chess/components/sync-chess-game/sync-chess-game.component';
import { PieceColor } from '@app/modules/chess/enums/piece-color.enum';
import { ChatMessengerType } from '@app/modules/chat-page/components/chat/chat.component';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { HTTP_API_SERVER } from '@app/services/room-api/http-api-server.token';
import { RoomSocketApi } from '@app/services/room-api/room-socket.api';
import { WEB_SOCKET_SERVER } from '@app/services/room-api/web-socket-server.token';
import { Room } from '@app/services/room-manager/classes/room/room';
import RoomManagerService from '@app/services/room-manager/room-manager.service';
import RoomSetupService from '@app/services/room-setup/room-setup.service';
import { gameState, sessionState } from '@testing/chess-state.helper';
import { RoomNetworkMock } from '@testing/room-network.mock';
import { answerOpenRooms, TEST_HTTP_API_SERVER } from '@testing/open-rooms.http';
import { TestHelper } from '@testing/test.helper';
import { RoomGame } from '@protocol/room-game.enum';
import { beforeEach, describe, expect, test, vi } from 'vitest';

describe('SynchronousChess', () => {
    let fixture: ComponentFixture<SynchronousChess>;
    let roomManagerService: RoomManagerService;
    let room: Room<object>;

    /** The sections of the history of the room: their title, then their lines or their note */
    const sections = (): ReadonlyArray<ReadonlyArray<string>> => [...fixture.nativeElement.querySelectorAll('#room-history .history-section')]
        .map((section: Element) => [...section.querySelectorAll('h3, p, li')].map((line: Element) => line.textContent.replace(/\s+/g, ' ').trim()));

    beforeEach(async () => {
        Element.prototype.scrollTo ??= (): void => undefined;
        // A room without cheat report
        room = Object.assign(new Room<object>(TestHelper.cast<RoomSocketApi>({ close: vi.fn() }), new RoomNetworkMock().roomNetwork), { cheatFlags: signal([]) });
        roomManagerService = TestHelper.cast<RoomManagerService>({ buildBlockRoom: vi.fn().mockResolvedValue(room) });

        await TestBed.configureTestingModule({
            imports: [SynchronousChess],
            // Provided by the config of the app
            providers: [{ provide: HTTP_API_SERVER, useValue: TEST_HTTP_API_SERVER }, { provide: WEB_SOCKET_SERVER, useValue: 'ws://server' }],
        })
            // Provided by the page itself, so override it rather than providing it to the testing module
            .overrideProvider(RoomManagerService, { useValue: roomManagerService })
            .compileComponents();

        fixture = TestBed.createComponent(SynchronousChess);
        answerOpenRooms();
        await fixture.whenStable();
    });

    test('should present the game and its rules until the room is setup', () => {
        expect(fixture.nativeElement.querySelector('app-chess-presentation')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('app-chess-rules .title')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('details.rules-details')).toBeNull();
        expect(fixture.nativeElement.querySelector('#room-content-overlay')).toBeNull();
        expect(fixture.nativeElement.querySelector('app-sync-chess-game')).toBeNull();
        expect(fixture.nativeElement.querySelector('app-chat')).toBeNull();
        expect(fixture.nativeElement.querySelector('app-room-history')).toBeNull();
    });

    test('should build the room once setup', async () => {
        // Given
        const roomSetupService: RoomSetupService = fixture.debugElement.injector.get(RoomSetupService);

        // When
        roomSetupService.setup({ type: 'join', game: RoomGame.CHESS, roomName: 'room', playerName: 'local', token: 'token' });
        await vi.waitFor(() => expect(roomManagerService.buildBlockRoom).toHaveBeenCalled());
        await fixture.whenStable();

        // Then
        expect(roomManagerService.buildBlockRoom).toHaveBeenCalledWith({ type: 'join', game: RoomGame.CHESS, roomName: 'room', playerName: 'local', token: 'token' }, 4, {
            [ChatMessengerType.CHAT_MESSAGE]: BlockChainName.CHAT,
            [ChatMessengerType.MODERATION]: BlockChainName.CHAT,
            [SCGameSessionType.SEAT]: BlockChainName.CHESS,
            [SCGameSessionType.READY]: BlockChainName.CHESS,
            [SCGameSessionType.COMMIT]: BlockChainName.CHESS,
            [SCGameSessionType.REVEAL]: BlockChainName.CHESS,
            [SCGameSessionType.UNSEAT]: BlockChainName.CHESS,
            [SCGameSessionType.FORFEIT]: BlockChainName.CHESS,
            [SCGameSessionType.REMATCH]: BlockChainName.CHESS,
        }, expect.any(AbortSignal));
        await vi.waitFor(() => expect(fixture.nativeElement.querySelector('app-sync-chess-game')).not.toBeNull());

        // Then the game replaces the presentation, the rules are folded below it, without their own title
        roomSetupService.roomIsSetup(true);
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('app-chess-presentation')).toBeNull();
        expect(fixture.nativeElement.querySelector('app-sync-chess-game')).not.toBeNull();
        // The chat beside the game, out of the page
        expect(fixture.nativeElement.querySelector('#room-chat app-chat')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('#page-content app-chat')).toBeNull();
        // The moves of the game beside it too, out of the page
        expect(fixture.nativeElement.querySelector('#room-history app-room-history')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('#page-content app-room-history')).toBeNull();
        expect(fixture.nativeElement.querySelector('details.rules-details:not([open]) app-chess-rules')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('app-chess-rules .title')).toBeNull();
        expect(sections()).toEqual([
            ['Moves of the game', 'Nothing yet.'],
            ['Games played', 'Nothing yet.'],
        ]);
        // The debug panel of WebRTC out of the page: the room layout offers it
        expect(fixture.nativeElement.querySelector('app-debug-webrtc')).toBeNull();

        // When
        const clearSpy = vi.spyOn(room, 'clear');
        fixture.destroy();

        // Then
        expect(clearSpy).toHaveBeenCalledTimes(1);
    });

    test('should give the games over to the panel of the room, once the board is cleared for a new one', async () => {
        // Given: a game of the local player over
        const roomSetupService: RoomSetupService = fixture.debugElement.injector.get(RoomSetupService);
        roomSetupService.setup({ type: 'join', game: RoomGame.CHESS, roomName: 'room', playerName: 'local', token: 'token' });
        await vi.waitFor(() => expect(fixture.nativeElement.querySelector('app-sync-chess-game')).not.toBeNull());
        roomSetupService.roomIsSetup(true);
        const component: SyncChessGameComponent = fixture.debugElement.query(By.directive(SyncChessGameComponent)).componentInstance;
        const session: SynchronousChessGameSession = TestHelper.cast<{ gameSession(): SynchronousChessGameSession }>(component).gameSession();
        const players: SessionConfiguration = { whitePlayer: 'local', blackPlayer: 'remote' };
        sessionState(session).setConfiguration(players);
        sessionState(session).played().start(players);
        gameState(session.game)._result.set({ winner: PieceColor.WHITE, reason: GameEndReason.CHECKMATE });
        sessionState(session).played().settle();
        await fixture.whenStable();
        expect(sections()[1]).toEqual(['Games played', 'Nothing yet.']);

        // When
        (fixture.nativeElement.querySelector('#rematch') as HTMLButtonElement).click();
        await vi.waitFor(() => expect(session.pastGames()).toHaveLength(1));
        await fixture.whenStable();

        // Then
        expect(sections()).toEqual([
            ['Moves of the game', 'Nothing yet.'],
            ['Games played', 'Game 1, local (White) and remote (Black): Checkmate: White wins'],
        ]);
    });

    test('should make the setup form available again when the room can not be built', async () => {
        // Given
        const roomSetupService: RoomSetupService = fixture.debugElement.injector.get(RoomSetupService);
        vi.mocked(roomManagerService.buildBlockRoom).mockRejectedValue(new Error('Already in game'));
        const loading: boolean[] = [];
        roomSetupService.loading$.subscribe((value: boolean) => loading.push(value));

        // When
        roomSetupService.setup({ type: 'join', game: RoomGame.CHESS, roomName: 'room', playerName: 'local', token: 'token' });

        // Then
        await vi.waitFor(() => expect(loading).toEqual([false, true, false]));
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('app-sync-chess-game')).toBeNull();
    });

    test('should be destroyed without room', () => {
        expect(() => fixture.destroy()).not.toThrow();
    });
});
