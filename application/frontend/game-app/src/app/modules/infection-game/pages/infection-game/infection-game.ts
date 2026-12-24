import { Component, inject, viewChild } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { RoomLayoutComponent } from '@app/modules/room-layout/room-layout.component';
import { RoomHistoryComponent } from '@app/modules/room-layout/room-history/room-history.component';
import { MatchPage } from '@app/modules/room-layout/leave-match.guard';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { provideRooms, roomFromSetup } from '@app/modules/room-layout/room-from-setup';
import { mergeBlockChainRoutings } from '@app/services/room-manager/classes/room/block-room/block-room';
import { RoomGame } from '@protocol/room-game.enum';
import { chatBlockChains, ChatPayloads } from '@app/modules/chat-page/components/chat/chat.component';
import { privateBlockChains, PrivatePayloads } from '@app/modules/private-conversations/classes/private-messages';
import { infectionBlockChains, InfectionPayloads } from '../../classes/game-sessions/infection-messages';
import { InfectionPresentationComponent } from '../../components/infection-presentation/infection-presentation.component';
import { InfectionRulesComponent } from '../../components/infection-rules/infection-rules.component';
import { InfectionTableComponent } from '../../components/infection-table/infection-table.component';

/** The page of the Infection Game: its rooms, each one holding a table, the chat and the private conversations of the closed rooms */
@Component({
    selector: 'app-infection-game',
    templateUrl: './infection-game.html',
    imports: [RoomLayoutComponent, RoomHistoryComponent, InfectionPresentationComponent, InfectionRulesComponent, InfectionTableComponent, TranslocoPipe],
    providers: [provideRooms()],
})
export class InfectionGame implements MatchPage {
    protected readonly game: RoomGame = RoomGame.INFECTION_GAME;
    // The 8 seats: the WebRTC mesh of a room holds 8 pages on a phone, the spectators taking the seats left
    protected readonly maxPlayer: number = 8;
    public readonly room = roomFromSetup<ChatPayloads & PrivatePayloads & InfectionPayloads>(
        this.maxPlayer,
        mergeBlockChainRoutings(mergeBlockChainRoutings(chatBlockChains, privateBlockChains), infectionBlockChains),
    );
    public readonly leaveWarning: MatchLeaveWarning = inject(MatchLeaveWarning);
    // By its reference: its history and its private conversations given to the panel of the room
    protected readonly table = viewChild<InfectionTableComponent>('infectionTable');
}
