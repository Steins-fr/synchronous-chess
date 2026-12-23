import { computed, inject, InjectionToken, Signal } from '@angular/core';
import { HeldReveal, heldReveal } from '@app/modules/commit-reveal/helpers/held-reveal.helper';
import { EdenSession } from '../classes/game-sessions/eden-session';
import { CastApple } from '../classes/rules/apple-count';
import { EdenEvent, EdenEventKind, EdenGameState } from '../classes/rules/eden-game-state';
import { Apple } from '../classes/rules/eden-rules';
import { CountedEvent, lastCounted } from './eden-texts.helper';

/** How long the apples counted hold the table, in milliseconds */
export interface AppleRevealTimes {
    /** The tree shivers, before the first apples fall */
    readonly lead: number;
    /** From the apples fallen to the next ones, or to the verdict */
    readonly fall: number;
    /** The time to read the verdict, before the next round */
    readonly stay: number;
}

/** 2.4 seconds for apples of a color but red, 3.3 for 4 red ones, 4.5 for 8 */
export const APPLE_REVEAL = new InjectionToken<Readonly<AppleRevealTimes>>('APPLE_REVEAL', {
    factory: (): AppleRevealTimes => ({ lead: 600, fall: 300, stay: 1500 }),
});

/** What the table shows of the game while its apples are revealed */
export interface AppleReveal {
    /** The count revealed, holding the table until it was read: no form, no clock, no seat to take, no end of the game */
    readonly count: Signal<Readonly<CountedEvent> | null>;
    /** The players whose apple fell, the ones of the count revealed */
    readonly fallen: Signal<ReadonlyArray<number>>;
    /** The count revealed waits for its verdict: its gains, and the players it puts out of paradise, are not told */
    readonly pending: Signal<boolean>;
    /** The events of the game the table told: the count revealed with its verdict */
    readonly events: Signal<ReadonlyArray<Readonly<EdenEvent>>>;
}

/** The apples of a count in the order they fall: the gold ones together, the silver ones, then the red ones one by one */
export function falls({ votes }: Readonly<CountedEvent>): ReadonlyArray<ReadonlyArray<number>> {
    const of = (apple: Apple): number[] => votes.filter((cast: Readonly<CastApple>) => cast.apple === apple).map(({ player }: Readonly<CastApple>) => player);
    return [of(Apple.GOLD), of(Apple.SILVER), ...of(Apple.RED).map((player: number) => [player])].filter((group: number[]) => group.length > 0);
}

/**
 * Each count applied live holds the table while its apples fall, until its verdict was read. The game is on its next round
 * meanwhile, or over: the table tells the round of the count, from its event. A round without any apple counted reveals
 * nothing. A page hidden, which nobody reads, tells the counts at once; one asking for no motion shows the apples and the
 * verdict together, the time to read them kept. Called in an injection context
 */
export function appleReveal(session: Signal<EdenSession>): AppleReveal {
    const times: Readonly<AppleRevealTimes> = inject(APPLE_REVEAL);
    const events: Signal<ReadonlyArray<Readonly<EdenEvent>>> = computed((): ReadonlyArray<Readonly<EdenEvent>> => session().game()?.events() ?? []);
    /** The events told with the verdict of a count: up to it, and the players it puts out of paradise */
    const toldWith = (count: Readonly<CountedEvent>, all: ReadonlyArray<Readonly<EdenEvent>>): number => {
        const after: number = all.indexOf(count) + 1;
        return all[after]?.kind === EdenEventKind.OUT ? after + 1 : after;
    };
    // Its step is the groups fallen, then the verdict
    const held: Signal<Readonly<HeldReveal<Readonly<CountedEvent>>> | null> = heldReveal(session, {
        items: (game: EdenGameState): ReadonlyArray<Readonly<EdenEvent>> => game.events(),
        subject: (untold: ReadonlyArray<Readonly<EdenEvent>>): Readonly<CountedEvent> | null => {
            const last: Readonly<CountedEvent> | null = lastCounted(untold);
            return last?.votes.length === 0 ? null : last;
        },
        steps: (count: Readonly<CountedEvent>) => falls(count).length + 1,
        waitOf: ({ step, last }: Readonly<HeldReveal<Readonly<CountedEvent>>>): number => {
            if (last) {
                return times.stay;
            }
            return step === 0 ? times.lead : times.fall;
        },
        told: toldWith,
    });

    return {
        count: computed((): Readonly<CountedEvent> | null => held()?.subject ?? null),
        fallen: computed((): ReadonlyArray<number> => {
            const current: Readonly<HeldReveal<Readonly<CountedEvent>>> | null = held();
            return current === null ? [] : falls(current.subject).slice(0, current.step).flat();
        }),
        pending: computed((): boolean => held()?.last === false),
        events: computed((): ReadonlyArray<Readonly<EdenEvent>> => {
            const current: Readonly<HeldReveal<Readonly<CountedEvent>>> | null = held();
            if (current === null) {
                return events();
            }
            return events().slice(0, current.last ? toldWith(current.subject, events()) : events().indexOf(current.subject));
        }),
    };
}
