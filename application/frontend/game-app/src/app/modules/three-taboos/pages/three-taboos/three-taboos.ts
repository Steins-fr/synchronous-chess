import { Component, inject, viewChild } from '@angular/core';
import { MatchPage } from '@app/modules/room-layout/leave-match.guard';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { provideRooms, roomFromSetup } from '@app/modules/room-layout/room-from-setup';
import { RoomHistoryComponent } from '@app/modules/room-layout/room-history/room-history.component';
import { RoomLayoutComponent } from '@app/modules/room-layout/room-layout.component';
import { TranslocoPipe } from '@jsverse/transloco';
import { RoomGame } from '@protocol/room-game.enum';
import { threeTaboosBlockChains, ThreeTaboosPayloads } from '../../classes/game-sessions/three-taboos-messages';
import { TabooNoticeComponent } from '../../components/taboo-notice/taboo-notice.component';
import { TabooPresentationComponent } from '../../components/taboo-presentation/taboo-presentation.component';
import { TabooRulesComponent } from '../../components/taboo-rules/taboo-rules.component';
import { ThreeTaboosTableComponent } from '../../components/three-taboos-table/three-taboos-table.component';

/** The page of The Three Taboos: its rooms, each one holding a table and the chat, where the players break their taboos too */
@Component({
    selector: 'app-three-taboos',
    templateUrl: './three-taboos.html',
    imports: [
        RoomLayoutComponent, RoomHistoryComponent, TabooNoticeComponent, TabooPresentationComponent, TabooRulesComponent, ThreeTaboosTableComponent, TranslocoPipe,
    ],
    providers: [provideRooms()],
})
export class ThreeTaboos implements MatchPage {
    protected readonly game: RoomGame = RoomGame.THREE_TABOOS;
    // The 2 players and their spectators
    protected readonly maxPlayer: number = 6;
    // The chat travels on the chain of the game: its routing holds it
    public readonly room = roomFromSetup<ThreeTaboosPayloads>(this.maxPlayer, threeTaboosBlockChains);
    public readonly leaveWarning: MatchLeaveWarning = inject(MatchLeaveWarning);
    // By its reference: its history and its taboos given to the panel of the room
    protected readonly table = viewChild<ThreeTaboosTableComponent>('threeTaboosTable');
}
