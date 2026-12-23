import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { OneShotSoundEffect } from '@app/services/sound/sound-files';
import { BidEventKind, ClosedLot } from '../classes/rules/bid-poker-game';
import { BidPokerResult, Standing } from '../classes/rules/standings';

/** The table as a page hears it, as it shows it: the changes its session applied live, counted, and the game */
export interface HeardBidTable {
    /** The seats taken live */
    readonly seatsTaken: number;
    /** The catalogues drawn live */
    readonly catalogues: number;
    /** The lot revealed, and its envelopes opened */
    readonly closed: Readonly<ClosedLot> | null;
    readonly opened: number;
    /** The kinds of the events of the game the table told */
    readonly events: ReadonlyArray<BidEventKind>;
    readonly result: Readonly<BidPokerResult> | null;
}

/** A sound, later by its delay in seconds */
export interface DelayedSound {
    readonly effect: OneShotSoundEffect;
    readonly delay: number;
}

/** The coins of a lot are heard once the hammer struck */
const COINS_DELAY: number = 0.35;

/**
 * The sounds of a change of the table, from what the page last heard: a seat taken, the deck shuffled into the
 * catalogue, the envelopes of a lot opened, the hammer then the coins of a lot sold, the cards of a lot discarded, and the
 * end of the game, won, lost as a pig or ended without a prize for the local player, won for a spectator. Envelopes opened
 * together make a single sound
 */
export function tableSounds(before: Readonly<HeardBidTable>, after: Readonly<HeardBidTable>, me: number | null): ReadonlyArray<DelayedSound> {
    const sounds: DelayedSound[] = [];
    const told: ReadonlySet<BidEventKind> = new Set(after.events.slice(before.events.length));

    if (after.seatsTaken > before.seatsTaken) {
        sounds.push({ effect: SoundEffect.SEAT_TAKEN, delay: 0 });
    }
    if (after.catalogues > before.catalogues) {
        sounds.push({ effect: SoundEffect.POKER_SHUFFLE, delay: 0 });
    }
    if (after.opened > (after.closed === before.closed ? before.opened : 0)) {
        sounds.push({ effect: SoundEffect.POKER_CARD_TURN, delay: 0 });
    }
    if (told.has(BidEventKind.SOLD)) {
        sounds.push({ effect: SoundEffect.AUCTION_HAMMER, delay: 0 }, { effect: SoundEffect.CHIPS, delay: COINS_DELAY });
    }
    if (told.has(BidEventKind.DISCARDS)) {
        sounds.push({ effect: SoundEffect.POKER_DEAL, delay: 0 });
    }
    if (after.result !== null && before.result === null) {
        sounds.push({ effect: endSound(me === null ? null : after.result.standings[me]), delay: 0 });
    }

    return sounds;
}

function endSound(standing: Readonly<Standing> | null): OneShotSoundEffect {
    if (standing?.pig) {
        return SoundEffect.GAME_LOST;
    }
    return standing === null || standing.prize > 0 ? SoundEffect.GAME_WON : SoundEffect.GAME_DRAW;
}
