import { getTestBed } from '@angular/core/testing';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { afterAll } from 'vitest';

// Initialize Angular testing environment
// Guard against multiple calls (e.g. when vitest re-runs setup across workers)
try {
    getTestBed().initTestEnvironment(
        BrowserTestingModule,
        platformBrowserTesting(),
    )
} catch {
    // initTestEnvironment throws if called more than once — safe to ignore
}

// jsdom has no matchMedia, read by ThemeService for the color scheme of the system: no media matches. The specs of the
// theme replace it to change the scheme
globalThis.matchMedia ??= (query: string): MediaQueryList =>
    Object.assign(new EventTarget(), { matches: false, media: query }) as unknown as MediaQueryList;

// jsdom has no ResizeObserver, which the roulette table observes to place its revolver again: nothing is resized. Its
// spec replaces it to resize the table
globalThis.ResizeObserver ??= class {
    public observe(): void {
        // Nothing is resized
    }

    public unobserve(): void {
        // Nothing is resized
    }

    public disconnect(): void {
        // Nothing is resized
    }
};

// Fails a spec file leaving an interval running: it would keep firing, and logging, during the next spec files of the
// worker, and a log still pending when the worker closes fails the run (EnvironmentTeardownError) on another spec.
// The native functions are kept on the global object: the setup runs again for each spec file of the worker
const timers = globalThis as typeof globalThis & { nativeSetInterval?: typeof setInterval; nativeClearInterval?: typeof clearInterval };
timers.nativeSetInterval ??= globalThis.setInterval;
timers.nativeClearInterval ??= globalThis.clearInterval;
const nativeSetInterval: typeof setInterval = timers.nativeSetInterval;
const nativeClearInterval: typeof clearInterval = timers.nativeClearInterval;
const runningIntervals = new Map<ReturnType<typeof setInterval>, string>();

globalThis.setInterval = ((...args: Parameters<typeof setInterval>): ReturnType<typeof setInterval> => {
    const id = nativeSetInterval(...args);
    runningIntervals.set(id, new Error('Interval started').stack ?? '');
    return id;
}) as typeof setInterval;

globalThis.clearInterval = ((id?: ReturnType<typeof setInterval>): void => {
    runningIntervals.delete(id as ReturnType<typeof setInterval>);
    nativeClearInterval(id);
}) as typeof clearInterval;

afterAll(async () => {
    // A one-off delay of RxJS ends by itself, the 50 ms the sidenav of Material waits after its animation for one: only
    // an interval still running after it is left
    if (runningIntervals.size > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }

    const stacks: string[] = [...runningIntervals.values()];
    runningIntervals.forEach((_stack: string, id: ReturnType<typeof setInterval>) => nativeClearInterval(id));
    runningIntervals.clear();

    if (stacks.length > 0) {
        throw new Error(`${ stacks.length } interval(s) left running, to clear in the spec:\n${ stacks.join('\n\n') }`);
    }
});
