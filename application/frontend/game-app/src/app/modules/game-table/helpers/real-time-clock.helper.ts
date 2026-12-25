import { computed, effect, Signal, signal, untracked } from '@angular/core';

const CLOCK_TICK: number = 1000;
/** A page claims a time over again after it, while the chain did not see it */
export const CLAIM_RETRY: number = 5000;

/** What the clock of a phase played in real time reads of its session */
export interface RealTimeSession {
    /** The time of the chain, by the clock of this page */
    readonly clock: { now(): number };
    readonly myIndex: Signal<number | null>;
    claimTimeout(): void;
}

export interface RealTimeClockOptions<Session extends RealTimeSession> {
    /** A phase played in real time is in progress */
    readonly running: (session: Session) => boolean;
    /** The time of the chain what is in progress ends at, in milliseconds: null when nothing ends by itself */
    readonly end: (session: Session) => number | null;
}

/**
 * The time of the chain while a phase is played in real time, read every second, a page reloaded included. The chain closes
 * what is over with the first message coming after its time only: the pages of the players send one then. Called in an
 * injection context
 */
export function realTimeClock<Session extends RealTimeSession>(session: Signal<Session>, options: RealTimeClockOptions<Session>): Signal<number> {
    const now = signal<number>(0);
    // The end moves meanwhile: read at each tick, it does not start the clock again, nor the wait of a claim
    const running: Signal<Session | null> = computed((): Session | null => options.running(session()) ? session() : null);

    effect((onCleanup: (cleanup: () => void) => void): void => {
        const current: Session | null = running();
        if (current === null) {
            return;
        }
        let claimedAt: number = Number.NEGATIVE_INFINITY;
        const tick = (): void => {
            const time: number = current.clock.now();
            now.set(time);
            // The match may be over, or another one cleared the table, before the effect stops the clock
            const end: number | null = options.running(current) ? options.end(current) : null;
            if (end !== null && time >= end && time - claimedAt >= CLAIM_RETRY && current.myIndex() !== null) {
                claimedAt = time;
                current.claimTimeout();
            }
        };
        untracked(tick);
        const clock: ReturnType<typeof setInterval> = setInterval(tick, CLOCK_TICK);
        onCleanup(() => clearInterval(clock));
    });

    return now.asReadonly();
}

/** The seconds left of a time started on the chain, from the whole of it to 0: the clock of a page may be behind the chain */
export function secondsLeft(since: number, seconds: number, now: number): number {
    return Math.min(seconds, Math.max(0, Math.ceil(seconds - (now - since) / 1000)));
}
