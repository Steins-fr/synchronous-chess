import { isRoomGame, RoomGame } from '@protocol/room-game.enum';
import { describe, expect, test } from 'vitest';

// The game of the protocol shared with the websocket API, which checks the one of a request with it
describe('RoomGame', () => {
    test.each<[unknown, boolean]>([
        [RoomGame.CHESS, true],
        [RoomGame.CHAT, true],
        [RoomGame.SEVENTEEN_POKER, true],
        [RoomGame.RUSSIAN_ROULETTE, true],
        [RoomGame.BID_POKER, true],
        [RoomGame.MINORITY_GAME, true],
        [RoomGame.CONTRABAND, true],
        [RoomGame.GARDEN_OF_EDEN, true],
        [RoomGame.FIXED_ROULETTE, true],
        [RoomGame.INFECTION_GAME, true],
        [RoomGame.THREE_TABOOS, true],
        ['go', false],
        [undefined, false],
    ])('should tell whether %s is a game', (value: unknown, isGame: boolean) => {
        expect(isRoomGame(value)).toEqual(isGame);
    });
});
