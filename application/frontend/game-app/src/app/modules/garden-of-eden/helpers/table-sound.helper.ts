import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { OneShotSoundEffect } from '@app/services/sound/sound-files';
import { EdenEvent } from '../classes/rules/eden-game-state';
import { EdenResult } from '../classes/rules/standings';
import { CountedEvent, lastCounted } from './eden-texts.helper';

/** The table as a page hears it, as it shows it: the changes its session applied live, counted, and the game */
export interface HeardEdenTable {
    /** The seats taken live */
    readonly seatsTaken: number;
    /** The count revealed, and its apples fallen */
    readonly count: Readonly<CountedEvent> | null;
    readonly fallen: number;
    /** The events of the game the table told */
    readonly events: ReadonlyArray<Readonly<EdenEvent>>;
    /** The local player lost paradise, as the table told it */
    readonly lostParadise: boolean;
    /** The end of the game, once its last count was read */
    readonly result: Readonly<EdenResult> | null;
}

/**
 * The sounds of a change of the table, from what the page last heard: a seat taken, the apples falling, the local player
 * losing paradise, and the end of the game, won or lost for the local player, won for a spectator (a draw when nobody
 * won). Apples falling together, or told at once by a page hidden, make a single sound, a round without any apple none. A
 * player out before the end heard its loss already; one out in the last round hears it once
 */
export function tableSounds(before: Readonly<HeardEdenTable>, after: Readonly<HeardEdenTable>, me: number | null): ReadonlyArray<OneShotSoundEffect> {
    const sounds: OneShotSoundEffect[] = [];

    if (after.seatsTaken > before.seatsTaken) {
        sounds.push(SoundEffect.SEAT_TAKEN);
    }
    if (after.fallen > (after.count === before.count ? before.fallen : 0) || toldAtOnce(before, after)) {
        sounds.push(SoundEffect.APPLE_FALL);
    }
    if (after.result !== null && before.result === null && !before.lostParadise) {
        sounds.push(endSound(after.result, me));
    } else if (after.result === null && after.lostParadise && !before.lostParadise) {
        sounds.push(SoundEffect.GAME_LOST);
    }

    return sounds;
}

/** The apples of a round counted while nothing revealed them: the page is hidden */
function toldAtOnce(before: Readonly<HeardEdenTable>, after: Readonly<HeardEdenTable>): boolean {
    const told: Readonly<CountedEvent> | null = lastCounted(after.events.slice(before.events.length));
    return told !== null && told.votes.length > 0 && told !== before.count && told !== after.count;
}

/** The end of the game: won or lost for a player, won for a spectator, a draw when nobody won */
function endSound(result: Readonly<EdenResult>, me: number | null): OneShotSoundEffect {
    if (me !== null) {
        return result.winners.includes(me) ? SoundEffect.GAME_WON : SoundEffect.GAME_LOST;
    }
    return result.winners.length > 0 ? SoundEffect.GAME_WON : SoundEffect.GAME_DRAW;
}
