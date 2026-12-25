import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HTTP_API_SERVER } from '@app/services/room-api/http-api-server.token';
import { RoomSocketApi } from '@app/services/room-api/room-socket.api';
import { WEB_SOCKET_SERVER } from '@app/services/room-api/web-socket-server.token';
import { Room } from '@app/services/room-manager/classes/room/room';
import RoomManagerService from '@app/services/room-manager/room-manager.service';
import RoomSetupService from '@app/services/room-setup/room-setup.service';
import { RoomNetworkMock } from '@testing/room-network.mock';
import { answerOpenRooms, TEST_HTTP_API_SERVER } from '@testing/open-rooms.http';
import { TestRequest } from '@angular/common/http/testing';
import { TestHelper } from '@testing/test.helper';
import { RoomGame } from '@protocol/room-game.enum';
import { By } from '@angular/platform-browser';
import { RoomLayoutComponent } from '@app/modules/room-layout/room-layout.component';
import { ChatComponent } from '@app/modules/chat-page/components/chat/chat.component';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { threeTaboosBlockChains } from '../../classes/game-sessions/three-taboos-messages';
import { ThreeTaboosTableComponent } from '../../components/three-taboos-table/three-taboos-table.component';
import { ThreeTaboos } from './three-taboos';

describe('ThreeTaboos', () => {
    let fixture: ComponentFixture<ThreeTaboos>;
    let roomManagerService: RoomManagerService;
    let room: Room<object>;
    let games: Array<string | null>;

    beforeEach(async () => {
        Element.prototype.scrollTo ??= (): void => undefined;
        // A room without cheat report
        room = Object.assign(new Room<object>(TestHelper.cast<RoomSocketApi>({ close: vi.fn() }), new RoomNetworkMock().roomNetwork), { cheatFlags: signal([]) });
        roomManagerService = TestHelper.cast<RoomManagerService>({ buildBlockRoom: vi.fn().mockResolvedValue(room) });

        await TestBed.configureTestingModule({
            imports: [ThreeTaboos],
            // Provided by the config of the app
            providers: [{ provide: HTTP_API_SERVER, useValue: TEST_HTTP_API_SERVER }, { provide: WEB_SOCKET_SERVER, useValue: 'ws://server' }],
        })
            // Provided by the page itself, so override it rather than providing it to the testing module
            .overrideProvider(RoomManagerService, { useValue: roomManagerService })
            .compileComponents();

        fixture = TestBed.createComponent(ThreeTaboos);
        games = answerOpenRooms().map((request: TestRequest) => request.request.params.get('game'));
        await fixture.whenStable();
    });

    test('should list the open rooms of the game only', () => {
        expect(games).toEqual([RoomGame.THREE_TABOOS]);
    });

    test('should present the game and its rules until a room is set up', () => {
        expect(fixture.nativeElement.querySelector('app-taboo-presentation')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('app-taboo-rules h2')?.textContent).toEqual('Rules');
        expect(fixture.nativeElement.querySelector('app-chat')).toBeNull();
        expect(fixture.nativeElement.querySelector('app-three-taboos-table')).toBeNull();
    });

    test('should build a room of the game holding its table and the chat, of 6 participants at most', async () => {
        // Given
        const roomSetupService: RoomSetupService = fixture.debugElement.injector.get(RoomSetupService);

        // When
        roomSetupService.setup({ type: 'create', game: RoomGame.THREE_TABOOS, roomName: 'room', playerName: 'local', token: 'token' });
        await vi.waitFor(() => expect(fixture.componentInstance.room()).toBe(room));
        await fixture.whenStable();

        // Then
        expect(roomManagerService.buildBlockRoom).toHaveBeenCalledWith(
            { type: 'create', game: RoomGame.THREE_TABOOS, roomName: 'room', playerName: 'local', token: 'token' }, 6,
            // The chat on the chain of the game: its messages are judged as the acts of the players
            threeTaboosBlockChains,
            expect.any(AbortSignal),
        );
        expect(fixture.nativeElement.querySelector('#room-chat app-chat')).not.toBeNull();
        // The history of the table beside the game too, out of the page
        expect(fixture.nativeElement.querySelector('#room-history app-room-history')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('#page-content app-room-history')).toBeNull();
        expect(fixture.nativeElement.querySelector('app-taboo-presentation')).toBeNull();
        // The rules are folded below the table, without their own title
        expect(fixture.nativeElement.querySelector('details.rules-details:not([open]) app-taboo-rules')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('app-taboo-rules h2')).toBeNull();
        const order: string[] = Array.from(fixture.nativeElement.querySelector('#page-content').children, (child: Element) => child.tagName.toLowerCase());
        expect(order).toEqual(['app-three-taboos-table', 'details']);
    });

    test('should show the chat once a player wants to talk, the messages of the authors it hides out of the table', async () => {
        // Given
        fixture.debugElement.injector.get(RoomSetupService).setup({ type: 'create', game: RoomGame.THREE_TABOOS, roomName: 'room', playerName: 'local', token: 'token' });
        await vi.waitFor(() => expect(fixture.componentInstance.room()).toBe(room));
        await fixture.whenStable();
        const table: ThreeTaboosTableComponent = fixture.debugElement.query(By.directive(ThreeTaboosTableComponent)).componentInstance;
        const chat: ChatComponent = fixture.debugElement.query(By.directive(ChatComponent)).componentInstance;
        const showChat = vi.spyOn(fixture.debugElement.query(By.directive(RoomLayoutComponent)).componentInstance as RoomLayoutComponent, 'showChat');

        // When
        table.talk.emit();

        // Then
        expect(showChat).toHaveBeenCalledOnce();
        expect(table.hiddenAuthors()).toBe(chat.hiddenAuthors());
    });
});
