import { TestHelper } from '@testing/test.helper';
import { describe, expect, test } from 'vitest';
import { Bid, BidEventKind, ClosedLot } from '../classes/rules/bid-poker-game';
import { openings } from './auction-reveal';

/** A lot closed by the bids, in the order they were made, of the players who sealed one */
const closed = (kind: BidEventKind.SOLD | BidEventKind.UNSOLD, committed: ReadonlyArray<number>, bids: ReadonlyArray<Readonly<Bid>>): Readonly<ClosedLot> =>
    TestHelper.cast<ClosedLot>({ event: { kind }, bids, before: { committed } });

describe('openings', () => {
    test('should open the envelopes without a bid together, then the bids from the lowest', () => {
        // When the bid of the player 3 was never revealed
        const groups = openings(closed(BidEventKind.SOLD, [0, 1, 2, 3, 4], [
            { player: 0, amount: 12 }, { player: 1, amount: 3 }, { player: 2, amount: 0 }, { player: 4, amount: 7 },
        ]));

        // Then
        expect(groups).toEqual([[2, 3], [1], [4], [0]]);
    });

    test('should open last the first bid made among equal ones', () => {
        expect(openings(closed(BidEventKind.SOLD, [2, 0, 1], [{ player: 2, amount: 9 }, { player: 0, amount: 9 }, { player: 1, amount: 9 }]))).toEqual([[1], [0], [2]]);
    });

    test('should open every envelope at once for a lot unsold', () => {
        expect(openings(closed(BidEventKind.UNSOLD, [0, 1], [{ player: 0, amount: 0 }, { player: 1, amount: 0 }]))).toEqual([[0, 1]]);
    });
});
