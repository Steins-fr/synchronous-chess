import { computed, inject, InjectionToken, Signal } from '@angular/core';
import { HeldReveal, heldReveal } from '@app/modules/commit-reveal/helpers/held-reveal.helper';
import { InfectionSession } from '../classes/game-sessions/infection-session';
import { InfectionGameState, InfectionResult } from '../classes/rules/infection-game-state';

/** How long the devices opened hold the table, in milliseconds */
export interface StateRevealTimes {
    /** Before the first infected show */
    readonly lead: number;
    /** The first infected are read, before the devices open */
    readonly first: number;
    /** From a device open to the next one, or to the verdict */
    readonly device: number;
    /** The time to read the verdict, before a new match */
    readonly stay: number;
}

/** 5.4 seconds for 5 players, 6.3 for 8 */
export const STATE_REVEAL = new InjectionToken<Readonly<StateRevealTimes>>('STATE_REVEAL', {
    factory: (): StateRevealTimes => ({ lead: 600, first: 1800, device: 300, stay: 1500 }),
});

/** What the table shows of the end of the match while the devices open */
export interface StateReveal {
    /** The devices open: no new match yet */
    readonly busy: Signal<boolean>;
    /** The players infected first are told */
    readonly firstTold: Signal<boolean>;
    /** The number of devices open, in the order of the players */
    readonly opened: Signal<number>;
    /** The end of the match, once every device is open */
    readonly result: Signal<InfectionResult | null>;
}

/** The steps before the first device opens: the wait, then the first infected */
const LEADING_STEPS: number = 1;

/**
 * The end of a match, told live: the first infected, then each device, then the winners. A match nobody could open tells
 * its end at once, as a page hidden or the history of the room do; a page asking for no motion shows everything together.
 * Called in an injection context
 */
export function stateReveal(session: Signal<InfectionSession>): StateReveal {
    const times: Readonly<StateRevealTimes> = inject(STATE_REVEAL);
    const result: Signal<InfectionResult | null> = computed((): InfectionResult | null => session().game()?.result() ?? null);
    const players = (): number => session().players().length;

    const held: Signal<Readonly<HeldReveal<InfectionResult>> | null> = heldReveal(session, {
        items: (game: InfectionGameState): ReadonlyArray<InfectionResult> => {
            const end: InfectionResult | null = game.result();
            return end === null ? [] : [end];
        },
        subject: ([end]: ReadonlyArray<InfectionResult>): InfectionResult | null => end?.world ? end : null,
        // Its steps: the wait, the first infected, each device, the last one with the verdict
        steps: () => LEADING_STEPS + players() + 1,
        waitOf: ({ step, last }: Readonly<HeldReveal<InfectionResult>>): number => {
            if (last) {
                return times.stay;
            }
            return [times.lead, times.first][step] ?? times.device;
        },
    });

    return {
        busy: computed((): boolean => held() !== null),
        firstTold: computed((): boolean => result() !== null && (held()?.step ?? LEADING_STEPS) >= LEADING_STEPS),
        opened: computed((): number => {
            const step: number | undefined = held()?.step;
            if (result() === null) {
                return 0;
            }
            return step === undefined ? players() : Math.min(players(), Math.max(0, step - LEADING_STEPS));
        }),
        result: computed((): InfectionResult | null => held()?.last === false ? null : result()),
    };
}
