import { TestHelper } from '@testing/test.helper';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { describe, expect, test } from 'vitest';
import { BidEventKind, ClosedLot } from '../classes/rules/bid-poker-game';
import { BidPokerResult, Standing } from '../classes/rules/standings';
import { DelayedSound, HeardBidTable, tableSounds } from './table-sound.helper';

const QUIET: HeardBidTable = { seatsTaken: 0, catalogues: 0, closed: null, opened: 0, events: [], result: null };
const LOT: ClosedLot = TestHelper.cast<ClosedLot>({});
const standing = (pig: boolean, prize: number): Standing => ({ player: 0, best: null, place: pig ? null : 1, pig, prize, fine: 0, balance: 0 });
const over = (...standings: Standing[]): BidPokerResult => ({ standings, pigs: 1, unpaid: 0 });
const effects = (sounds: ReadonlyArray<DelayedSound>): ReadonlyArray<SoundEffect> => sounds.map(({ effect }: DelayedSound) => effect);

describe('tableSounds', () => {
    test('should hear a seat taken, the catalogue drawn, the hammer then the coins of a lot sold, and discards', () => {
        // When
        const sounds = tableSounds(QUIET, {
            ...QUIET, seatsTaken: 1, catalogues: 1, events: [BidEventKind.SOLD, BidEventKind.UNSOLD, BidEventKind.DISCARDS],
        }, null);

        // Then
        expect(sounds).toEqual([
            { effect: SoundEffect.SEAT_TAKEN, delay: 0 }, { effect: SoundEffect.POKER_SHUFFLE, delay: 0 },
            { effect: SoundEffect.AUCTION_HAMMER, delay: 0 }, { effect: SoundEffect.CHIPS, delay: 0.35 }, { effect: SoundEffect.POKER_DEAL, delay: 0 },
        ]);
    });

    test('should hear the events told since the latest change only', () => {
        expect(tableSounds({ ...QUIET, events: [BidEventKind.SOLD] }, { ...QUIET, events: [BidEventKind.SOLD, BidEventKind.UNSOLD] }, null)).toEqual([]);
    });

    test('should hear the envelopes opened of the lot revealed, together or one after the other', () => {
        // Given
        const lot = (opened: number, closed: ClosedLot = LOT): HeardBidTable => ({ ...QUIET, closed, opened });

        // Then
        expect(tableSounds(QUIET, lot(0), null)).toEqual([]);
        expect(effects(tableSounds(QUIET, lot(3), null))).toEqual([SoundEffect.POKER_CARD_TURN]);
        expect(effects(tableSounds(lot(1), lot(2), null))).toEqual([SoundEffect.POKER_CARD_TURN]);
        expect(tableSounds(lot(2), lot(2), null)).toEqual([]);
        // The next lot, its envelopes opened at once
        expect(effects(tableSounds(lot(4), lot(4, TestHelper.cast<ClosedLot>({ other: true })), null))).toEqual([SoundEffect.POKER_CARD_TURN]);
        expect(tableSounds(lot(4), QUIET, null)).toEqual([]);
    });

    test.each([
        { me: null, sound: SoundEffect.GAME_WON },
        { me: 0, sound: SoundEffect.GAME_LOST },
        { me: 1, sound: SoundEffect.GAME_WON },
        { me: 2, sound: SoundEffect.GAME_DRAW },
    ])('should hear the end of the game for the player $me', ({ me, sound }) => {
        // When
        const sounds = tableSounds(QUIET, { ...QUIET, result: over(standing(true, 0), standing(false, 100), standing(false, 0)) }, me);

        // Then
        expect(sounds).toEqual([{ effect: sound, delay: 0 }]);
    });
});
