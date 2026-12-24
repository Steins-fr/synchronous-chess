import { effect, Signal, signal, untracked } from '@angular/core';
import { InfectionSession } from '../classes/game-sessions/infection-session';
import { InfectionGameState, InfectionPhase } from '../classes/rules/infection-game-state';

const CLOCK_TICK: number = 1000;
/** A page claims the end of the match again after it, while the chain did not close it */
export const CLAIM_RETRY: number = 5000;

/** The time of the chain a match ends at, in milliseconds */
function endOf(game: InfectionGameState): number {
    return game.startedAt + game.setup.length * 1000;
}

/**
 * The time of the chain while the players meet, read every second: the match, its requests and the check room run on it, a
 * page reloaded included. The chain closes the match with the first message coming after its end: the pages of the players
 * send one then. Called in an injection context
 */
export function hallClock(session: Signal<InfectionSession>): Signal<number> {
    const now = signal<number>(0);

    effect((onCleanup: (cleanup: () => void) => void): void => {
        const current: InfectionSession = session();
        const game: InfectionGameState | null = current.game();
        if (game?.phase() !== InfectionPhase.PLAYING) {
            return;
        }
        let claimedAt: number = Number.NEGATIVE_INFINITY;
        const tick = (): void => {
            const time: number = current.clock.now();
            now.set(time);
            if (time >= endOf(game) && time - claimedAt >= CLAIM_RETRY && current.myIndex() !== null) {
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

/** The seconds left of a time started on the chain, none less than 0 */
export function secondsLeft(since: number, seconds: number, now: number): number {
    return Math.max(0, Math.ceil(seconds - (now - since) / 1000));
}
