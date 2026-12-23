import { computed, effect, inject, InjectionToken, linkedSignal, Signal, signal, untracked, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { map, switchMap } from 'rxjs';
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

/** The count the table reveals */
interface Reveal {
    readonly count: Readonly<CountedEvent>;
    /** The players whose apples fall together, one group after the other */
    readonly groups: ReadonlyArray<ReadonlyArray<number>>;
    /** The groups fallen */
    readonly fallen: number;
    readonly verdict: boolean;
}

/** The events of a game the page told already: a count after them is to reveal */
interface ToldEvents {
    readonly session: EdenSession;
    readonly game: EdenGameState | null;
    readonly events: number;
}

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
    const pageVisibility: PageVisibilityService = inject(PageVisibilityService);
    const reducedMotion: ReducedMotionService = inject(ReducedMotionService);

    const game: Signal<EdenGameState | null> = computed((): EdenGameState | null => session().game());
    const events: Signal<ReadonlyArray<Readonly<EdenEvent>>> = computed((): ReadonlyArray<Readonly<EdenEvent>> => game()?.events() ?? []);
    /** Nothing told until the session caught up with the history of the room, which reveals nothing */
    const told = signal<Readonly<ToldEvents> | null>(null);
    const tell = (count: number): void => told.set({ session: session(), game: game(), events: count });

    /** The last count the page did not tell yet: a new game, or another room, lets it go */
    const untold: Signal<Readonly<CountedEvent> | null> = computed((): Readonly<CountedEvent> | null => {
        const known: Readonly<ToldEvents> | null = told();
        if (known?.session !== session() || !pageVisibility.visible()) {
            return null;
        }
        const last: Readonly<CountedEvent> | null = lastCounted(events().slice(known.game === game() ? known.events : 0));
        return last === null || last.votes.length === 0 ? null : last;
    });
    const reveal: WritableSignal<Readonly<Reveal> | null> = linkedSignal({
        source: untold,
        computation: (count: Readonly<CountedEvent> | null): Reveal | null => {
            if (count === null) {
                return null;
            }
            const groups: ReadonlyArray<ReadonlyArray<number>> = falls(count);
            const still: boolean = untracked(() => reducedMotion.reduced());
            return { count, groups, fallen: still ? groups.length : 0, verdict: still };
        },
    });

    /** The time the step of the count revealed lasts */
    const waitOf = ({ fallen, verdict }: Readonly<Reveal>): number => {
        if (verdict) {
            return times.stay;
        }
        return fallen === 0 ? times.lead : times.fall;
    };
    /** The next apples fall, then the verdict, then the game shows as it is */
    const next = (current: Readonly<Reveal>): void => {
        // Let go as its time was over: writing its next step would hold the table for good
        if (untold() !== current.count) {
            return;
        }
        if (current.verdict) {
            tell(toldWith(current.count));
        } else {
            reveal.set(current.fallen < current.groups.length ? { ...current, fallen: current.fallen + 1 } : { ...current, verdict: true });
        }
    };
    /** The events told with the verdict of a count: up to it, and the players it puts out of paradise */
    const toldWith = (count: Readonly<CountedEvent>): number => {
        const after: number = events().indexOf(count) + 1;
        return events()[after]?.kind === EdenEventKind.OUT ? after + 1 : after;
    };

    toObservable(session).pipe(
        switchMap((current: EdenSession) => current.caughtUp.pipe(map(() => current))),
        takeUntilDestroyed(),
    ).subscribe(() => tell(events().length));

    effect((onCleanup: (cleanup: () => void) => void) => {
        const current: Readonly<Reveal> | null = reveal();
        if (current !== null) {
            const timer = setTimeout(() => next(current), waitOf(current));
            onCleanup(() => clearTimeout(timer));
        }
    });

    // A page hidden tells the game as it is: shown again, it reveals the next counts only
    effect(() => {
        const count: number = events().length;
        if (!pageVisibility.visible() && untracked(told)?.session === session()) {
            untracked(() => tell(count));
        }
    });

    return {
        count: computed((): Readonly<CountedEvent> | null => reveal()?.count ?? null),
        fallen: computed((): ReadonlyArray<number> => {
            const current: Readonly<Reveal> | null = reveal();
            return current === null ? [] : current.groups.slice(0, current.fallen).flat();
        }),
        pending: computed((): boolean => reveal()?.verdict === false),
        events: computed((): ReadonlyArray<Readonly<EdenEvent>> => {
            const current: Readonly<Reveal> | null = reveal();
            if (current === null) {
                return events();
            }
            return events().slice(0, current.verdict ? toldWith(current.count) : events().indexOf(current.count));
        }),
    };
}
