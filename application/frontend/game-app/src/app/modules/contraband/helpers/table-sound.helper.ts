import { chipsOf } from '@app/modules/playing-cards/types/chip';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { gameEndSound } from '@app/services/sound/game-sounds';
import { OneShotSoundEffect } from '@app/services/sound/sound-files';
import { ContrabandEvent, ContrabandEventKind } from '../classes/rules/contraband-game-state';
import { Team } from '../classes/rules/contraband-rules';
import { ContrabandResult } from '../classes/rules/standings';
import { lastSettled, SettledEvent } from './contraband-texts.helper';

/** The table as a page hears it: the changes its session applied live, counted, and the match */
export interface HeardContrabandTable {
    /** The seats taken live */
    readonly seatsTaken: number;
    readonly events: ReadonlyArray<Readonly<ContrabandEvent>>;
    readonly result: Readonly<ContrabandResult> | null;
}

/** A sound, later by its delay in seconds */
export interface TimedSound {
    readonly effect: OneShotSoundEffect;
    readonly delay: number;
}

/** When a trunk revealed is heard, in seconds from its reveal */
export interface RevealTimes {
    /** Its lid lifts */
    readonly lid: number;
    /** Its money moves */
    readonly opened: number;
    /** The table goes on, to the next game or to the end of the match */
    readonly rested: number;
}

/**
 * The sounds of a change of the table, from what the page last heard: a seat taken, the customs open, a trunk revealed,
 * its lid lifting then the chips of the money it moved, and the end of the match once the last trunk is read, won or lost
 * by the country of the local player, won for a spectator, a draw on a tie
 */
export function tableSounds(
    before: Readonly<HeardContrabandTable>, after: Readonly<HeardContrabandTable>, myTeam: Team | null, times: Readonly<RevealTimes>,
): ReadonlyArray<TimedSound> {
    const sounds: TimedSound[] = [];
    const told: ReadonlyArray<Readonly<ContrabandEvent>> = after.events.slice(before.events.length);
    const settled: Readonly<SettledEvent> | undefined = lastSettled(told);

    if (after.seatsTaken > before.seatsTaken) {
        sounds.push({ effect: SoundEffect.SEAT_TAKEN, delay: 0 });
    }
    if (told.some((event: Readonly<ContrabandEvent>) => event.kind === ContrabandEventKind.PACKED)) {
        sounds.push({ effect: SoundEffect.CHESS_TURN_START, delay: 0 });
    }
    if (settled !== undefined) {
        sounds.push({ effect: SoundEffect.POKER_CARD_TURN, delay: times.lid });
        if (movesChips(settled)) {
            sounds.push({ effect: SoundEffect.CHIPS, delay: times.opened });
        }
    }
    if (after.result !== null && before.result === null) {
        sounds.push({ effect: gameEndSound<Team>(after.result.winner, myTeam), delay: settled === undefined ? 0 : times.rested });
    }

    return sounds;
}

/** Whether a trunk settled moves chips: half a million makes none */
function movesChips({ movement: { smuggled, seized, indemnity } }: Readonly<SettledEvent>): boolean {
    return [smuggled, seized, indemnity].some((amount: number) => chipsOf(amount).length > 0);
}
