import { Signal, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TestHelper } from '@testing/test.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { InfectionSession } from '../classes/game-sessions/infection-session';
import { InfectionGameState, InfectionPhase } from '../classes/rules/infection-game-state';
import { Stay } from '../classes/rules/isolated-rooms';
import { hallClock, secondsLeft } from './hall-clock';

const START: number = 10_000;

describe('hallClock', () => {
    let time: number;
    let me: number | null;
    let phase: WritableSignal<InfectionPhase>;
    let now: Signal<number>;
    const stays = signal<ReadonlyArray<Stay>>([]);
    const claimTimeout = vi.fn();

    /** The clock ticks once the time of the chain is there */
    function tick(at: number): void {
        time = at;
        vi.advanceTimersByTime(1000);
    }

    beforeEach(() => {
        vi.useFakeTimers();
        claimTimeout.mockClear();
        [time, me] = [START, 0];
        phase = signal(InfectionPhase.PLAYING);
        const game: InfectionGameState = TestHelper.cast<InfectionGameState>({ phase, startedAt: START, setup: { length: 300 }, rooms: { stays } });
        stays.set([]);
        const session = signal<InfectionSession>(TestHelper.cast<InfectionSession>({
            game: signal(game), clock: { now: () => time }, myIndex: () => me, claimTimeout, rules: { roomTime: 120 },
        }));
        now = TestBed.runInInjectionContext(() => hallClock(session));
        TestBed.tick();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test('should tell the time of the chain each second, until the players do not meet anymore', () => {
        expect(now()).toBe(START);
        tick(12_000);
        expect(now()).toBe(12_000);

        phase.set(InfectionPhase.DISCLOSING);
        TestBed.tick();
        tick(13_000);
        expect(now()).toBe(12_000);
    });

    test('should claim the end of the match once its time is over, again while the chain did not close it', () => {
        tick(START + 299_999);
        expect(claimTimeout).not.toHaveBeenCalled();
        tick(START + 300_000);
        tick(START + 304_999);
        expect(claimTimeout).toHaveBeenCalledTimes(1);
        tick(START + 305_000);
        expect(claimTimeout).toHaveBeenCalledTimes(2);
    });

    test('should claim the time of a closed room over, nobody playing meanwhile, until the chain opens it', () => {
        const stay: Stay = { id: 0, room: 0, players: [1, 2], closedAt: START + 1000, endedAt: null };
        stays.set([{ ...stay, endedAt: START + 500 }, stay]);
        tick(START + 120_999);
        expect(claimTimeout).not.toHaveBeenCalled();
        tick(START + 121_000);
        expect(claimTimeout).toHaveBeenCalledTimes(1);

        stays.set([{ ...stay, endedAt: START + 121_000 }]);
        tick(START + 130_000);
        expect(claimTimeout).toHaveBeenCalledTimes(1);
    });

    test('should leave the end to the pages of the players', () => {
        me = null;
        tick(START + 300_000);
        expect(claimTimeout).not.toHaveBeenCalled();
    });
});

describe('secondsLeft', () => {
    test('should count the seconds left, rounded up, none less than 0 nor more than the time', () => {
        expect([-500, 0, 1, 1000, 20_000, 25_000].map((now: number) => secondsLeft(0, 20, now))).toEqual([20, 20, 20, 19, 0, 0]);
    });
});
