import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ChainClock } from './chain-clock';

const NOW: number = 100_000;

describe('ChainClock', () => {
    const message: AppMessage = { from: 'alice', type: 'move', payload: {} };
    let clock: ChainClock;

    /** A message of a block of a time of the chain, received now */
    function receive(time: number | undefined, sequencer: string = 'alice', history: boolean = false): void {
        clock.observe({ isHistory: () => history, sequencedBy: () => sequencer, sequencedAt: () => time }, message);
    }

    beforeEach(() => {
        vi.useFakeTimers({ now: NOW });
        clock = new ChainClock();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test('should follow the clock of the page until a block received live tells more, the history telling nothing', () => {
        receive(NOW - 60_000, 'alice', true);
        expect([clock.offset(), clock.now()]).toEqual([null, NOW]);
    });

    test('should keep the shortest delay of the blocks of a sequencer', () => {
        receive(NOW - 300);
        expect([clock.offset(), clock.now()]).toEqual([300, NOW - 300]);

        receive(NOW - 100);
        receive(NOW - 200);
        expect([clock.offset(), clock.now()]).toEqual([100, NOW - 100]);
    });

    test('should start again with another sequencer, or another room', () => {
        receive(NOW - 100);
        receive(NOW - 900, 'bob');
        expect(clock.offset()).toBe(900);

        clock.reset();
        expect(clock.offset()).toBeNull();
        receive(NOW - 1000, 'bob');
        expect(clock.offset()).toBe(1000);
    });

    test('should start again once the clock of the page is set, ahead or late', () => {
        receive(NOW - 100);
        const performanceNow: number = performance.now();
        vi.spyOn(performance, 'now').mockReturnValue(performanceNow);

        vi.setSystemTime(NOW + 60_000);
        receive(NOW - 200);
        expect(clock.offset()).toBe(60_200);
        receive(NOW - 100);
        expect(clock.offset()).toBe(60_100);
    });

    test('should take a block without time as received at once', () => {
        receive(undefined);
        expect(clock.offset()).toBe(0);
    });
});
