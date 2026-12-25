import { Signal, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { RealTimeSession, realTimeClock, secondsLeft } from './real-time-clock.helper';

describe('realTimeClock', () => {
    let time: number;
    let running: WritableSignal<boolean>;
    let end: WritableSignal<number | null>;
    let me: WritableSignal<number | null>;
    let now: Signal<number>;
    /** What happens as the clock reads the time */
    let read: () => void;
    const claimTimeout = vi.fn();

    /** The clock ticks once the time of the chain is there */
    function tick(at: number): void {
        time = at;
        TestBed.tick();
        vi.advanceTimersByTime(1000);
    }

    beforeEach(() => {
        vi.useFakeTimers();
        claimTimeout.mockClear();
        time = 1000;
        read = () => undefined;
        running = signal(true);
        end = signal<number | null>(10_000);
        me = signal<number | null>(0);
        const chainTime = (): number => {
            read();
            return time;
        };
        const session = signal<RealTimeSession>({ clock: { now: chainTime }, myIndex: me, claimTimeout });
        now = TestBed.runInInjectionContext(() => realTimeClock(session, { running: () => running(), end: () => end() }));
        TestBed.tick();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test('should tell the time of the chain each second, while the phase is in progress', () => {
        expect(now()).toBe(1000);
        tick(2000);
        expect(now()).toBe(2000);

        running.set(false);
        tick(3000);
        expect(now()).toBe(2000);
    });

    test('should claim the time over, again while the chain did not close it, the end moved meanwhile not starting it again', () => {
        tick(9999);
        expect(claimTimeout).not.toHaveBeenCalled();
        tick(10_000);
        end.set(10_500);
        tick(14_999);
        expect(claimTimeout).toHaveBeenCalledTimes(1);
        tick(15_000);
        expect(claimTimeout).toHaveBeenCalledTimes(2);
    });

    test('should claim nothing while nothing ends, nor from the page of a spectator', () => {
        end.set(null);
        tick(20_000);
        end.set(10_000);
        me.set(null);
        tick(21_000);
        expect(claimTimeout).not.toHaveBeenCalled();
    });

    test('should claim nothing once the phase is over, its clock not stopped yet', () => {
        // Within the tick: set before it, the effect may stop the clock first
        read = () => running.set(false);
        tick(10_000);
        expect(now()).toBe(10_000);
        expect(claimTimeout).not.toHaveBeenCalled();
    });
});

describe('secondsLeft', () => {
    test('should count the seconds left, rounded up, none less than 0 nor more than the time', () => {
        expect([-500, 0, 1, 1000, 20_000, 25_000].map((now: number) => secondsLeft(0, 20, now))).toEqual([20, 20, 20, 19, 0, 0]);
    });
});
