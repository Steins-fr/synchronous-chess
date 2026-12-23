import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { OneShotSoundEffect } from '@app/services/sound/sound-files';
import { MinorityEvent, MinorityEventKind } from '../classes/rules/minority-game-state';
import { MinorityResult } from '../classes/rules/standings';
import { lastCounted } from './minority-texts.helper';
import { VoteReveal } from './vote-reveal';

/** The table as a page hears it: the changes its session applied live, counted, and the game */
export interface HeardMinorityTable {
    /** The seats taken live */
    readonly seatsTaken: number;
    readonly events: ReadonlyArray<Readonly<MinorityEvent>>;
    /** The local player is eliminated */
    readonly eliminated: boolean;
    readonly result: Readonly<MinorityResult> | null;
}

/** A sound, later by its delay in seconds */
export interface DelayedSound {
    readonly effect: OneShotSoundEffect;
    readonly delay: number;
}

/**
 * The sounds of a change of the table, from what the page last heard: a seat taken, a question asked, each ballot leaving
 * the urn, the local player eliminated by the verdict, and the end of the game once it was read, won or lost for the local
 * player, won for a spectator (a draw when nobody won); a player eliminated before the end heard its loss already. The
 * ballots shown at once make a single sound
 */
export function tableSounds(
    before: Readonly<HeardMinorityTable>, after: Readonly<HeardMinorityTable>, me: number | null, reveal: Readonly<VoteReveal>,
): ReadonlyArray<DelayedSound> {
    const sounds: DelayedSound[] = [];
    const told: ReadonlyArray<Readonly<MinorityEvent>> = after.events.slice(before.events.length);
    const votes: number = lastCounted(told)?.votes.length ?? 0;
    const verdict: number = votes === 0 ? 0 : reveal.lead + votes * reveal.ballot;

    if (after.seatsTaken > before.seatsTaken) {
        sounds.push({ effect: SoundEffect.SEAT_TAKEN, delay: 0 });
    }
    if (told.some((event: Readonly<MinorityEvent>) => event.kind === MinorityEventKind.ASKED)) {
        sounds.push({ effect: SoundEffect.CHESS_TURN_START, delay: 0 });
    }
    for (let ballot = 0; ballot < (reveal.ballot === 0 ? Math.min(votes, 1) : votes); ballot++) {
        sounds.push({ effect: SoundEffect.POKER_CARD_TURN, delay: seconds(reveal.lead + ballot * reveal.ballot) });
    }
    if (after.result !== null && before.result === null && !before.eliminated) {
        sounds.push({ effect: endSound(after.result, me), delay: seconds(votes === 0 ? 0 : verdict + reveal.stay) });
    } else if (after.result === null && after.eliminated && !before.eliminated) {
        sounds.push({ effect: SoundEffect.GAME_LOST, delay: seconds(verdict) });
    }

    return sounds;
}

const seconds = (milliseconds: number): number => milliseconds / 1000;

/** The end of the game: won or lost for a player, won for a spectator, a draw when nobody won */
function endSound(result: Readonly<MinorityResult>, me: number | null): OneShotSoundEffect {
    if (me !== null) {
        return result.winners.includes(me) ? SoundEffect.GAME_WON : SoundEffect.GAME_LOST;
    }
    return result.winners.length > 0 ? SoundEffect.GAME_WON : SoundEffect.GAME_DRAW;
}
