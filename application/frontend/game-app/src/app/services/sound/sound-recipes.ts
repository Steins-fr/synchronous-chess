import { SoundEffect } from './enums/sound-effect.enum';
import { SynthesizedSoundEffect } from './sound-files';
import { delayed, noise, SoundPart, tone } from './sound-part';

// The recipes of the sounds synthesized, each under a second

/** A piece set down on the wooden board: a short knock, its body lower for a heavier blow */
const knock = (body: number, gain: number = 0.6): ReadonlyArray<SoundPart> => [
    noise({ filter: 'bandpass', frequency: 1800, q: 3, duration: 0.05, gain }),
    tone({ wave: 'sine', frequency: body, to: body * 0.75, duration: 0.09, gain: gain * 0.8, attack: 0.002 }),
];

/** A clear note, ringing out */
const note = (frequency: number, at: number, duration: number, gain: number = 0.3): SoundPart =>
    tone({ wave: 'triangle', frequency, at, duration, gain, attack: 0.01 });

/** A chip set on a stack: a tiny high click of clay */
const chip = (at: number, frequency: number): ReadonlyArray<SoundPart> => [
    tone({ wave: 'sine', frequency, at, duration: 0.05, gain: 0.25, attack: 0.001 }),
    noise({ filter: 'bandpass', frequency: 5000, q: 2, at, duration: 0.03, gain: 0.3, attack: 0.001 }),
];

/** A metal part of the revolver snapping: a sharp click */
const snap = (at: number, gain: number = 0.6): ReadonlyArray<SoundPart> => [
    noise({ filter: 'bandpass', frequency: 3200, q: 6, at, duration: 0.025, gain, attack: 0.001 }),
    tone({ wave: 'square', frequency: 1800, to: 900, at, duration: 0.02, gain: gain * 0.3, attack: 0.001 }),
];

/** The ivory ball striking the wood of its pocket: a short tap, its pitch steady */
const tap = (at: number, gain: number): ReadonlyArray<SoundPart> => [
    noise({ filter: 'bandpass', frequency: 2600, q: 4, at, duration: 0.03, gain, attack: 0.001 }),
    tone({ wave: 'sine', frequency: 1250, at, duration: 0.05, gain: gain * 0.5, attack: 0.001 }),
];

/** The chips of the pot gathered */
const gathered: ReadonlyArray<SoundPart> = [3300, 2800, 3600, 3000, 3400, 2700].flatMap((frequency: number, index: number) => chip(index * 0.045, frequency));

/** The recipes of the sounds not played from a file (SOUND_FILES) */
export const SOUND_RECIPES: Readonly<Record<SynthesizedSoundEffect, ReadonlyArray<SoundPart>>> = {
    [SoundEffect.CHESS_MOVE]: knock(220),
    // The piece knocked down, then the one taking its square
    [SoundEffect.CHESS_CAPTURE]: [...knock(260, 0.4), ...delayed(0.07, knock(150, 0.8))],
    [SoundEffect.CHESS_CHECK]: [note(880, 0, 0.12, 0.35), note(1175, 0.13, 0.22, 0.35)],
    // The king, then the rook
    [SoundEffect.CHESS_CASTLING]: [...knock(220), ...delayed(0.14, knock(190))],
    [SoundEffect.CHESS_PROMOTION]: [523, 659, 784, 1047].map((frequency: number, index: number) => note(frequency, index * 0.07, 0.22)),
    [SoundEffect.CHESS_TURN_START]: [
        tone({ wave: 'sine', frequency: 1320, duration: 0.3, gain: 0.2, attack: 0.005 }),
        tone({ wave: 'sine', frequency: 1980, duration: 0.2, gain: 0.08, attack: 0.005 }),
    ],
    // The chips gathered, then a bright chime rising
    [SoundEffect.POKER_POT_WON]: [...gathered, note(784, 0.3, 0.4, 0.25), note(1047, 0.38, 0.5, 0.25)],
    // The chips gathered, then the chime falling
    [SoundEffect.POKER_POT_LOST]: [...gathered, note(784, 0.3, 0.4, 0.25), note(587, 0.38, 0.5, 0.25)],
    // Three bullets pushed into their chambers, then the cylinder closed
    [SoundEffect.ROULETTE_LOAD]: [
        ...snap(0, 0.4), ...snap(0.18, 0.4), ...snap(0.36, 0.4),
        ...snap(0.6, 0.7), tone({ wave: 'sine', frequency: 300, to: 200, at: 0.6, duration: 0.08, gain: 0.3 }),
    ],
    // The ball coming out of the hub of the wheel that does not spin, wavering there, then rolling down its pocket, its
    // ticks closer and closer, knocking the rim and bouncing there, lower each time, until it rests: as long as its roll
    // (BALL_ROLL)
    [SoundEffect.FIXED_BALL_DROP]: [
        [0.05, 0.3], [0.55, 0.1], [0.75, 0.1], [0.9, 0.08],
        [1.08, 0.12], [1.32, 0.14], [1.5, 0.16], [1.64, 0.18], [1.75, 0.2], [1.84, 0.22],
        [1.95, 0.55], [2.3, 0.3], [2.45, 0.14],
    ].flatMap(([at, gain]: ReadonlyArray<number>) => tap(at, gain)),
    // The hammer struck twice on its block
    [SoundEffect.AUCTION_HAMMER]: [...knock(190, 0.7), ...delayed(0.17, knock(160, 0.9))],
    // An apple landing in the wicker: a dull thud, the twigs rustling under it
    [SoundEffect.APPLE_FALL]: [
        tone({ wave: 'sine', frequency: 170, to: 95, duration: 0.12, gain: 0.7, attack: 0.002 }),
        noise({ filter: 'lowpass', frequency: 700, q: 1, duration: 0.06, gain: 0.5, attack: 0.002 }),
        noise({ filter: 'bandpass', frequency: 2400, q: 2, at: 0.03, duration: 0.09, gain: 0.12 }),
    ],
    // The device ringing twice, for its player to look at it
    [SoundEffect.DEVICE_ASKED]: [0, 0.16].map((at: number) => tone({ wave: 'triangle', frequency: 988, at, duration: 0.1, gain: 0.3, attack: 0.005 })),
    // A short electronic beep
    [SoundEffect.DEVICE_BEEP]: [
        tone({ wave: 'sine', frequency: 1480, duration: 0.09, gain: 0.25, attack: 0.004 }),
        tone({ wave: 'triangle', frequency: 740, duration: 0.07, gain: 0.12, attack: 0.004 }),
    ],
    // A heavy door against its frame, then its latch
    [SoundEffect.DOOR_CLOSED]: [
        tone({ wave: 'sine', frequency: 110, to: 65, duration: 0.18, gain: 0.7, attack: 0.002 }),
        noise({ filter: 'lowpass', frequency: 500, q: 1, duration: 0.1, gain: 0.5, attack: 0.002 }),
        ...snap(0.16, 0.35),
    ],
    // The bolts drawn, then the steel rolling away
    [SoundEffect.VAULT_DOOR]: [
        ...snap(0, 0.5), ...snap(0.12, 0.4),
        tone({ wave: 'sine', frequency: 80, to: 45, at: 0.25, duration: 0.55, gain: 0.7, attack: 0.08 }),
        noise({ filter: 'lowpass', frequency: 260, to: 120, q: 1, at: 0.25, duration: 0.6, gain: 0.5, attack: 0.1 }),
    ],
    // Two latches, then the lid lifted
    [SoundEffect.TRUNK_OPENED]: [...snap(0, 0.5), ...snap(0.06, 0.5), noise({ filter: 'bandpass', frequency: 900, to: 1900, q: 1.5, at: 0.1, duration: 0.16, gain: 0.2, attack: 0.05 })],
    [SoundEffect.TRUNK_SHUT]: [...knock(120, 0.8), ...snap(0.07, 0.4)],
    // Notes counted by a thumb
    [SoundEffect.BANKNOTES]: [0, 1, 2, 3, 4, 5].map((index: number) =>
        noise({ filter: 'highpass', frequency: 4000, q: 0.7, at: index * 0.035, duration: 0.03, gain: 0.2 + (index % 2) * 0.08, attack: 0.002 })),
    // A stamp in soft wax, then the wax cracking
    [SoundEffect.TABOO_SEALED]: [
        tone({ wave: 'sine', frequency: 140, to: 90, duration: 0.16, gain: 0.6, attack: 0.004 }),
        noise({ filter: 'lowpass', frequency: 600, q: 1, duration: 0.1, gain: 0.25, attack: 0.01 }),
    ],
    [SoundEffect.TABOO_UNSEALED]: [...snap(0, 0.5), ...snap(0.05, 0.3), ...snap(0.13, 0.4)],
    // A low hum swelling, its two tones beating: nothing happens
    [SoundEffect.TABOO_DOUBT]: [220, 233].map((frequency: number) => tone({ wave: 'sine', frequency, duration: 0.7, gain: 0.22, attack: 0.35 })),
    // Two tones by turns, twice, on a deep one
    [SoundEffect.TABOO_ALARM]: [
        ...[740, 554, 740, 554].map((frequency: number, index: number) => note(frequency, index * 0.22, 0.24, 0.35)),
        tone({ wave: 'sine', frequency: 70, duration: 0.9, gain: 0.5, attack: 0.01 }),
    ],
    // A soft pop, rising
    [SoundEffect.SEAT_TAKEN]: [
        tone({ wave: 'sine', frequency: 440, to: 660, duration: 0.12, gain: 0.3, attack: 0.005 }),
        tone({ wave: 'sine', frequency: 880, to: 1320, duration: 0.08, gain: 0.08, attack: 0.005 }),
    ],
    // A major chord rising
    [SoundEffect.GAME_WON]: [note(523, 0, 0.16), note(659, 0.15, 0.16), note(784, 0.3, 0.55, 0.35), note(392, 0.3, 0.55, 0.2)],
    // A minor chord falling
    [SoundEffect.GAME_LOST]: [note(392, 0, 0.18), note(311, 0.16, 0.18), note(262, 0.32, 0.6, 0.3), note(196, 0.32, 0.6, 0.18)],
    [SoundEffect.GAME_DRAW]: [note(659, 0, 0.28, 0.25), note(523, 0.22, 0.45, 0.25)],
    [SoundEffect.CHAT_MESSAGE]: [
        tone({ wave: 'sine', frequency: 880, to: 990, duration: 0.08, gain: 0.25 }),
        tone({ wave: 'sine', frequency: 1320, at: 0.09, duration: 0.14, gain: 0.25 }),
    ],
    [SoundEffect.ROOM_JOIN]: [note(523, 0, 0.15, 0.25), note(784, 0.1, 0.25, 0.25)],
    [SoundEffect.ROOM_LEAVE]: [note(784, 0, 0.15, 0.25), note(523, 0.1, 0.25, 0.25)],
};
