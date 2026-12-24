import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { describe, expect, test } from 'vitest';
import { ContactRequest } from '../classes/rules/contact-board';
import { HeardInfectionTable, tableSounds } from './table-sound.helper';

const REQUEST: ContactRequest = { id: 0, from: 1, to: 0, askedAt: 1000 };
const EMPTY: HeardInfectionTable = { seatsTaken: 0, asked: [], contacts: 0, stays: 0, opened: 0, end: null };
const { DEVICE_ASKED, DEVICE_BEEP, DOOR_CLOSED, GAME_DRAW, GAME_LOST, GAME_WON, SEAT_TAKEN } = SoundEffect;

describe('tableSounds', () => {
    test.each<[string, Partial<HeardInfectionTable>, ReadonlyArray<SoundEffect>]>([
        ['a seat taken', { seatsTaken: 1 }, [SEAT_TAKEN]],
        ['a contact asked for', { asked: [REQUEST] }, [DEVICE_ASKED]],
        ['a contact made', { contacts: 1 }, [DEVICE_BEEP]],
        ['a door closed', { stays: 1 }, [DOOR_CLOSED]],
        ['a device opened', { opened: 1 }, [DEVICE_BEEP]],
        ['the last device opened, the match won', { opened: 5, end: 'win' }, [DEVICE_BEEP, GAME_WON]],
        ['the match lost', { end: 'loss' }, [GAME_LOST]],
        ['the match over without winner', { end: 'draw' }, [GAME_DRAW]],
    ])('should play %s', (_, after, sounds) => {
        expect(tableSounds(EMPTY, { ...EMPTY, ...after })).toEqual(sounds);
    });

    test('should play nothing for what it heard already, nor for a request answered while another one waits', () => {
        const other: ContactRequest = { ...REQUEST, id: 1, from: 2 };
        const before: HeardInfectionTable = { seatsTaken: 5, asked: [REQUEST, other], contacts: 3, stays: 1, opened: 5, end: 'win' };
        expect(tableSounds(before, before)).toEqual([]);
        expect(tableSounds(before, { ...before, asked: [other], contacts: 0 })).toEqual([]);
        expect(tableSounds({ ...before, asked: [other] }, before)).toEqual([DEVICE_ASKED]);
    });
});
