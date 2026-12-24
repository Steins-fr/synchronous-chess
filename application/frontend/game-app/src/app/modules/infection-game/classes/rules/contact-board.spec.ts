import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ContactBoard } from './contact-board';
import { INFECTION_RULES } from './infection-rules';

const SECOND: number = 1000;

describe('ContactBoard', () => {
    let board: ContactBoard;

    beforeEach(() => {
        board = new ContactBoard(INFECTION_RULES);
    });

    it('should make a contact asked, accepted, concluded, then confirmed', () => {
        expect(board.ask(0, 1, 5)).toBe(Applied.APPLIED);
        expect(board.requests()).toEqual([{ id: 0, from: 0, to: 1, askedAt: 5 }]);
        expect(board.accept(1, 0, 10)).toBe(Applied.APPLIED);
        expect(board.requests()).toEqual([]);
        expect(board.contactOf(1)).toEqual({ id: 0, from: 0, to: 1, askedAt: 5, acceptedAt: 10, concluded: false });

        // Out of order, or from the other player
        expect(board.confirm(1, 0)).toBeUndefined();
        expect(board.conclude(1, 0)).toBe(Applied.IGNORED);
        expect(board.conclude(0, 1)).toBe(Applied.IGNORED);
        expect(board.conclude(0, 0)).toBe(Applied.APPLIED);
        expect(board.conclude(0, 0)).toBe(Applied.IGNORED);
        expect(board.confirm(0, 0)).toBeUndefined();
        expect(board.confirm(1, 0)).toMatchObject({ id: 0, from: 0, to: 1 });
        expect(board.inProgress()).toEqual([]);
        expect(board.confirm(1, 0)).toBeUndefined();
        expect(board.conclude(0, 0)).toBe(Applied.IGNORED);
    });

    it('should keep a single request of each player, the latest, withdrawn at will', () => {
        expect(board.ask(0, 0, 0)).toBe(Applied.IGNORED);
        board.ask(0, 1, 0);
        board.ask(2, 1, 0);
        board.ask(0, 3, 0);
        expect(board.requests().map(({ id, from, to }) => [id, from, to])).toEqual([[1, 2, 1], [2, 0, 3]]);
        expect(board.accept(1, 0, 0)).toBe(Applied.IGNORED);

        expect(board.withdraw(0)).toBe(Applied.APPLIED);
        expect(board.withdraw(0)).toBe(Applied.IGNORED);
        expect(board.requests().map(({ id }) => id)).toEqual([1]);
    });

    it('should keep a request sent again, the answers on their way naming it', () => {
        board.ask(0, 1, 0);
        expect(board.ask(0, 1, 5)).toBe(Applied.IGNORED);
        expect(board.requests()).toEqual([{ id: 0, from: 0, to: 1, askedAt: 0 }]);
    });

    it('should ignore the steps of a contact nobody makes, without any id', () => {
        expect(board.conclude(0, undefined as unknown as number)).toBe(Applied.IGNORED);
        expect(board.confirm(0, undefined as unknown as number)).toBeUndefined();
    });

    it('should make a player refused wait before asking the same player again', () => {
        board.ask(0, 1, 0);
        expect(board.refuse(2, 0, 0)).toBe(Applied.IGNORED);
        expect(board.refuse(1, 0, SECOND)).toBe(Applied.APPLIED);
        expect(board.requests()).toEqual([]);

        expect(board.ask(0, 1, 11 * SECOND - 1)).toBe(Applied.IGNORED);
        expect(board.ask(1, 0, 2 * SECOND)).toBe(Applied.APPLIED);
        expect(board.ask(0, 2, 2 * SECOND)).toBe(Applied.APPLIED);
        expect(board.ask(0, 1, 11 * SECOND)).toBe(Applied.APPLIED);
    });

    it('should let a player make a single contact at a time', () => {
        board.ask(0, 1, 0);
        board.ask(2, 1, 0);
        board.ask(1, 3, 0);
        board.accept(1, 0, 0);

        // Its own request went with its answer, the other one still waits
        expect(board.requests().map(({ from }) => from)).toEqual([2]);
        expect(board.accept(1, 1, 0)).toBe(Applied.IGNORED);
        expect(board.ask(0, 3, 0)).toBe(Applied.IGNORED);
        expect(board.ask(3, 0, 0)).toBe(Applied.APPLIED);
        expect(board.ask(2, 3, 0)).toBe(Applied.APPLIED);
        expect(board.accept(3, 4, 0)).toBe(Applied.APPLIED);
        // The player asking makes another one meanwhile
        board.ask(4, 0, 0);
        expect(board.accept(0, 5, 0)).toBe(Applied.IGNORED);
        expect(board.inProgress().map(({ id }) => id)).toEqual([0, 4]);
        board.conclude(2, 4);
        expect(board.inProgress().map(({ concluded }) => concluded)).toEqual([false, true]);
    });

    it('should refuse the contact of a player making another one', () => {
        board.ask(0, 1, 0);
        board.ask(2, 0, 0);
        board.accept(0, 1, 0);

        // The request of the player accepting went
        expect(board.accept(1, 0, 0)).toBe(Applied.IGNORED);
    });

    it('should drop the requests without an answer', () => {
        board.ask(0, 1, 0);
        board.ask(2, 1, SECOND);
        expect(board.elapse(20 * SECOND - 1)).toEqual([]);
        expect(board.requests()).toHaveLength(2);
        board.elapse(20 * SECOND);
        expect(board.requests().map(({ from }) => from)).toEqual([2]);
    });

    it('should drop the contacts not made in time, telling the player late', () => {
        board.ask(0, 1, 0);
        board.accept(1, 0, 0);
        board.ask(2, 3, 0);
        board.accept(3, 1, 0);
        board.conclude(2, 1);

        expect(board.elapse(10 * SECOND - 1)).toEqual([]);
        expect(board.elapse(10 * SECOND).map(({ id, late }) => [id, late])).toEqual([[0, 0], [1, 3]]);
        expect(board.inProgress()).toEqual([]);
        expect(board.confirm(3, 1)).toBeUndefined();
    });

    it('should drop the requests and the contact of a player leaving', () => {
        board.ask(0, 1, 0);
        board.accept(1, 0, 0);
        board.ask(2, 1, 0);
        board.ask(3, 4, 0);

        expect(board.leave(1)).toMatchObject([{ id: 0, late: null }]);
        expect(board.requests().map(({ from }) => from)).toEqual([3]);
        expect(board.leave(3)).toEqual([]);
        expect(board.requests()).toEqual([]);
    });
});
