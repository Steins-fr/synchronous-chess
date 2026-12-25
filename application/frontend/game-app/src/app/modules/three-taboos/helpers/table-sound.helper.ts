import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { gameEndSound } from '@app/services/sound/game-sounds';
import { OneShotSoundEffect } from '@app/services/sound/sound-files';
import { ThreeTaboosResult } from '../classes/rules/three-taboos-game-state';
import { moneyTransfers } from './money-transfers';
import { TabooState, TabooView, TrunkView, TurnView } from './turn-view';

/** What the local player is asked to do */
export enum Prompt {
    COMPOSE = 'compose',
    ATTACK = 'attack',
}

/** The table as a page hears it, as it shows it */
export interface HeardTaboosTable {
    /** The seats taken live */
    readonly seatsTaken: number;
    /** The turn on the table, null without any */
    readonly turn: Readonly<TurnView> | null;
    /** The act the local player may start, null while it waits */
    readonly prompt: Prompt | null;
    readonly result: Readonly<ThreeTaboosResult> | null;
}

/** A sound, later by its delay in seconds */
export interface TimedSound {
    readonly effect: OneShotSoundEffect;
    readonly delay: number;
}

/** The wax is pressed once the cards are dealt */
const WAX_DELAY: number = 0.55;
/** The stamps fall once the slip is out */
const STAMP_DELAY: number = 0.4;
/** The turn of the local player rings once the doors parted */
const PROMPT_DELAY: number = 0.6;

/** The taboos broken without alarm */
export const doubtsOf = ({ taboos }: Readonly<TurnView>): number => taboos.filter(({ state }: TabooView) => state === TabooState.BROKEN).length;

/** The sounds of a turn going on, from what the page last heard of it */
function turnSounds(before: Readonly<TurnView>, after: Readonly<TurnView>): ReadonlyArray<TimedSound> {
    const sounds: TimedSound[] = [];
    const isTurned = (open: boolean): boolean => after.trunks.some((view: TrunkView, index: number) => view.open === open && before.trunks[index].open !== open);

    if (before.taboos.length === 0 && after.taboos.length > 0) {
        sounds.push({ effect: SoundEffect.POKER_DEAL, delay: 0 }, { effect: SoundEffect.TABOO_SEALED, delay: WAX_DELAY });
    }
    if (isTurned(true)) {
        sounds.push({ effect: SoundEffect.TRUNK_OPENED, delay: 0 });
    }
    if (isTurned(false)) {
        sounds.push({ effect: SoundEffect.TRUNK_SHUT, delay: 0 });
    }
    if (moneyTransfers(before, after).length > 0) {
        sounds.push({ effect: SoundEffect.BANKNOTES, delay: 0 });
    }
    if (doubtsOf(after) > doubtsOf(before)) {
        sounds.push({ effect: SoundEffect.TABOO_DOUBT, delay: 0 });
    }
    if (before.slip === null && after.slip !== null) {
        sounds.push({ effect: SoundEffect.TABOO_UNSEALED, delay: 0 }, { effect: SoundEffect.AUCTION_HAMMER, delay: STAMP_DELAY });
    }
    if (before.out === null && after.out !== null) {
        sounds.push({ effect: SoundEffect.TABOO_ALARM, delay: 0 });
    }
    return sounds;
}

/**
 * The sounds of a change of the table, from what the page last heard: a seat taken, the doors of the vault parting on a turn,
 * its card dealt and sealed, its trunks, the money moved, a taboo broken without alarm, the envelope unsealed, the alarm of an
 * out, the turn of the local player to act, and the end of the match
 *
 * @param me the local player, by its index in the match: none for a spectator
 */
export function tableSounds(before: Readonly<HeardTaboosTable>, after: Readonly<HeardTaboosTable>, me: number | null): ReadonlyArray<TimedSound> {
    const sounds: TimedSound[] = [];

    if (after.seatsTaken > before.seatsTaken) {
        sounds.push({ effect: SoundEffect.SEAT_TAKEN, delay: 0 });
    }
    const isNewTurn: boolean = after.turn !== null && after.turn.turn !== before.turn?.turn;
    if (isNewTurn) {
        sounds.push({ effect: SoundEffect.VAULT_DOOR, delay: 0 });
    } else if (after.turn !== null) {
        sounds.push(...turnSounds(before.turn as TurnView, after.turn));
    }
    if (after.prompt !== null && after.prompt !== before.prompt) {
        sounds.push({ effect: SoundEffect.CHESS_TURN_START, delay: isNewTurn ? PROMPT_DELAY : 0 });
    }
    if (after.result !== null && before.result === null) {
        sounds.push({ effect: gameEndSound(after.result.winner, me), delay: 0 });
    }

    return sounds;
}
