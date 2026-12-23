import { expect, vi } from 'vitest';

/** The step of a reveal waiting for its time to be over */
export interface RunningStep {
    readonly delay: number;
    /** Its time is over, the step let go meanwhile or not */
    readonly over: () => void;
}

/** The timer of the results a table reveals: the specs run it, whatever the time the steps take */
export interface RevealTimer {
    /** The step waiting, null without any */
    readonly running: Readonly<RunningStep> | null;
    /** The time of each step is over, one after the other */
    elapse(...delays: ReadonlyArray<number>): Promise<void>;
}

/**
 * Takes over the timers of the steps, told apart from the other ones by their delays, until `vi.restoreAllMocks()`
 * @param stable awaits the page showing the next step
 */
export function revealTimer(delays: ReadonlyArray<number>, stable: () => Promise<unknown>): RevealTimer {
    let running: Readonly<RunningStep> & { readonly id: unknown } | null = null;
    const [setTimer, clearTimer] = [globalThis.setTimeout, globalThis.clearTimeout];

    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, delay: number = 0): unknown => {
        if (!delays.includes(delay)) {
            return setTimer(callback, delay);
        }
        running = { id: Symbol('reveal'), delay, over: callback };
        return running.id;
    }) as typeof setTimeout);
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation((id: unknown): void => {
        if (running !== null && id === running.id) {
            running = null;
            return;
        }
        clearTimer(id as number);
    });

    return {
        get running(): Readonly<RunningStep> | null {
            return running;
        },
        async elapse(...times: ReadonlyArray<number>): Promise<void> {
            for (const time of times) {
                const elapsed: typeof running = running;
                expect(elapsed?.delay).toEqual(time);
                running = null;
                elapsed?.over();
                await stable();
            }
        },
    };
}
