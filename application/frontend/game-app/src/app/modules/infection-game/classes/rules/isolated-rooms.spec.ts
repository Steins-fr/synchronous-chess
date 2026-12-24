import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { INFECTION_RULES } from './infection-rules';
import { IsolatedRooms, Stay } from './isolated-rooms';

const TWO_MINUTES: number = 120_000;

describe('IsolatedRooms', () => {
    let rooms: IsolatedRooms;

    const enter = (room: number, ...players: ReadonlyArray<number>): void =>
        players.forEach((player: number) => expect(rooms.move(player, room, 0)).toBe(Applied.APPLIED));

    beforeEach(() => rooms = new IsolatedRooms(INFECTION_RULES, 6));

    it('should open a single room to 5 players, two from 6', () => {
        expect([5, 6, 8].map((players: number) => new IsolatedRooms(INFECTION_RULES, players).count)).toEqual([1, 2, 2]);
    });

    it('should let a player enter a room open with a free place, or go back to the hall', () => {
        enter(0, 0, 1, 2);
        expect(rooms.places()).toEqual([0, 0, 0, null, null, null]);
        expect(rooms.playersIn(0)).toEqual([0, 1, 2]);

        // Full, unknown, or where it is already
        [[3, 0], [3, 2], [3, -1], [3, 0.5], [3, Number.NaN], [0, 0], [3, null]].forEach(([player, room]) =>
            expect(rooms.move(player as number, room, 0)).toBe(Applied.IGNORED));

        expect(rooms.move(1, null, 0)).toBe(Applied.APPLIED);
        expect(rooms.move(2, 1, 0)).toBe(Applied.APPLIED);
        expect(rooms.places()).toEqual([0, null, 1, null, null, null]);
        expect(rooms.stays()).toEqual([]);
    });

    it('should close a room for the players in it, as the one closing sees them', () => {
        enter(1, 4, 2);
        [[0, [2, 4]], [4, [4]], [4, [2, 3, 4]], [4, null], [4, '2,4']].forEach(([player, seen]) =>
            expect(rooms.close(player as number, seen, 5)).toBeUndefined());

        const stay: Stay = { id: 0, room: 1, players: [2, 4], closedAt: 5, endedAt: null };
        expect(rooms.close(4, [4, 2], 5)).toEqual(stay);
        expect([rooms.stayIn(1), rooms.stayIn(0), rooms.stayOf(2), rooms.stayOf(0)]).toEqual([stay, undefined, stay, undefined]);
        // Closed, nobody enters it nor closes it again
        expect(rooms.move(0, 1, 6)).toBe(Applied.IGNORED);
        expect(rooms.close(2, [2, 4], 6)).toBeUndefined();
    });

    it('should not close a room again for a player who was in too many of them', () => {
        for (let stay = 0; stay < INFECTION_RULES.maxStays; stay++) {
            enter(0, 0, 1);
            expect([rooms.canClose(0), rooms.close(0, [0, 1], 5)?.id]).toEqual([true, stay]);
            [0, 1].forEach((player: number) => {
                rooms.move(player, null, 6);
                rooms.settle(player);
            });
        }
        enter(0, 1, 2);
        expect([rooms.canClose(2), rooms.close(2, [1, 2], 7)]).toEqual([false, undefined]);
        rooms.move(1, null, 8);
        enter(0, 3);
        expect(rooms.canClose(2)).toBe(true);
    });

    it('should not close a room with a single player', () => {
        enter(0, 0);
        expect(rooms.close(0, [0], 5)).toBeUndefined();
    });

    it('should open a room again as soon as a player leaves it, the devices of its players unknown', () => {
        enter(0, 0, 1, 2);
        rooms.close(0, [0, 1, 2], 5);
        expect(rooms.move(1, 1, 9)).toBe(Applied.APPLIED);

        expect(rooms.stays()).toEqual([{ id: 0, room: 0, players: [0, 1, 2], closedAt: 5, endedAt: 9 }]);
        expect(rooms.places()).toEqual([0, 1, 0, null, null, null]);
        expect([...rooms.unsettled()]).toEqual([0, 1, 2].map((player: number) => [player, { stay: 0, publishedAt: null }]));
    });

    it('should send everyone back to the hall once the time of a room is over', () => {
        enter(0, 0, 1);
        enter(1, 2, 3);
        rooms.close(0, [0, 1], 0);
        rooms.close(2, [2, 3], 10);

        rooms.elapse(TWO_MINUTES - 1);
        expect(rooms.stayIn(0)).toBeDefined();
        rooms.elapse(TWO_MINUTES + 9);
        expect(rooms.stays().map(({ endedAt }: Stay) => endedAt)).toEqual([TWO_MINUTES, null]);
        expect(rooms.places()).toEqual([null, null, 1, 1, null, null]);
    });

    it('should wait for the device of each player, then for another one to vouch for it', () => {
        enter(0, 0, 1);
        rooms.close(0, [0, 1], 0);
        rooms.move(0, null, 5);
        expect(rooms.awaitsVouch(0, 0)).toBe(false);
        expect(rooms.publish(0, 1, 6)).toBe(Applied.IGNORED);
        expect(rooms.publish(2, 0, 6)).toBe(Applied.IGNORED);

        expect(rooms.publish(0, 0, 6)).toBe(Applied.APPLIED);
        expect(rooms.publish(0, 0, 7)).toBe(Applied.IGNORED);
        expect(rooms.unsettled().get(0)).toEqual({ stay: 0, publishedAt: 6 });
        expect([rooms.awaitsVouch(0, 0), rooms.awaitsVouch(0, 1), rooms.awaitsVouch(1, 0), rooms.awaitsVouch(2, 0)]).toEqual([true, false, false, false]);

        rooms.settle(0);
        expect([...rooms.unsettled().keys()]).toEqual([1]);
    });

    it('should close a room without a player whose device is unknown, back in the hall', () => {
        enter(0, 0, 1);
        rooms.close(0, [0, 1], 0);
        rooms.move(0, null, 5);
        rooms.settle(1);
        enter(0, 0, 2);

        // It can not close the room itself
        expect(rooms.close(0, [0, 1, 2], 6)).toBeUndefined();
        expect(rooms.close(2, [0, 1, 2], 6)).toMatchObject({ id: 1, players: [1, 2] });
        expect(rooms.places()).toEqual([null, 0, 0, null, null, null]);
    });

    it('should empty the rooms at the end of the meetings, waiting for no device', () => {
        enter(0, 0, 1);
        enter(1, 2);
        rooms.close(0, [0, 1], 0);
        rooms.clear(50);
        expect(rooms.places()).toEqual([null, null, null, null, null, null]);
        expect([rooms.stays()[0].endedAt, rooms.unsettled().size]).toEqual([50, 0]);
    });
});
