import { Signal } from '@angular/core';
import { realTimeClock } from '@app/modules/game-table/helpers/real-time-clock.helper';
import { InfectionSession } from '../classes/game-sessions/infection-session';
import { InfectionGameState, InfectionPhase } from '../classes/rules/infection-game-state';
import { Stay } from '../classes/rules/isolated-rooms';

/** The time of the chain the match, or a closed room before it, ends at, in milliseconds */
function nextEnd({ startedAt, setup, rooms }: InfectionGameState, roomTime: number): number {
    const closed: ReadonlyArray<Stay> = rooms.stays().filter(({ endedAt }: Stay) => endedAt === null);
    return Math.min(startedAt + setup.length * 1000, ...closed.map(({ closedAt }: Stay) => closedAt + roomTime * 1000));
}

/**
 * The time of the chain while the players meet: the match, its requests and the check room run on it. The pages of the
 * players claim the end of the match, and the one of a closed room. Called in an injection context
 */
export function hallClock(session: Signal<InfectionSession>): Signal<number> {
    return realTimeClock(session, {
        running: (current: InfectionSession) => current.game()?.phase() === InfectionPhase.PLAYING,
        end: (current: InfectionSession) => nextEnd(current.game() as InfectionGameState, current.rules.roomTime),
    });
}
