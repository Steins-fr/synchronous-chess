import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { OneShotSoundEffect } from '@app/services/sound/sound-files';
import { ContactRequest } from '../classes/rules/contact-board';

/** The table as a page hears it, as it shows it: a page hears a contact made in a closed room only from inside it */
export interface HeardInfectionTable {
    /** The seats taken live */
    readonly seatsTaken: number;
    /** The contacts the local player is asked for */
    readonly asked: ReadonlyArray<ContactRequest>;
    /** The contacts made, the page knows of, none once the meetings are over */
    readonly contacts: number;
    /** The rooms closed since the match started */
    readonly stays: number;
    /** The devices open, once the match is over */
    readonly opened: number;
    /** The end of the match, once every device is open: for the local player, a win for a spectator, a draw without winner */
    readonly end: 'win' | 'loss' | 'draw' | null;
}

const END_SOUNDS = {
    win: SoundEffect.GAME_WON,
    loss: SoundEffect.GAME_LOST,
    draw: SoundEffect.GAME_DRAW,
} as const satisfies Readonly<Record<NonNullable<HeardInfectionTable['end']>, OneShotSoundEffect>>;

/**
 * The sounds of a change of the table, from what the page last heard: a seat taken, a contact the local player is asked for,
 * a contact made, a door closed, the devices opened one after the other, then the end of the match
 */
export function tableSounds(before: Readonly<HeardInfectionTable>, after: Readonly<HeardInfectionTable>): ReadonlyArray<OneShotSoundEffect> {
    const sounds: OneShotSoundEffect[] = [];

    if (after.seatsTaken > before.seatsTaken) {
        sounds.push(SoundEffect.SEAT_TAKEN);
    }
    if (after.asked.some((request: ContactRequest) => !before.asked.includes(request))) {
        sounds.push(SoundEffect.DEVICE_ASKED);
    }
    if (after.contacts > before.contacts || after.opened > before.opened) {
        sounds.push(SoundEffect.DEVICE_BEEP);
    }
    if (after.stays > before.stays) {
        sounds.push(SoundEffect.DOOR_CLOSED);
    }
    if (after.end !== null && before.end === null) {
        sounds.push(END_SOUNDS[after.end]);
    }

    return sounds;
}
