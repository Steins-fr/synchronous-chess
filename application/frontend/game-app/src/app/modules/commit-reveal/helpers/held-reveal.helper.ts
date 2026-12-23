import { afterRenderEffect, computed, effect, inject, linkedSignal, Signal, signal, untracked, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { map, Observable, switchMap } from 'rxjs';

/** What a reveal reads of the session of a game committing then revealing its moves */
export interface RevealingSession<Game> {
    readonly game: Signal<Game | null>;
    /** Emits once, right before the first live message applies */
    readonly caughtUp: Observable<void>;
}

/** The result the table reveals, holding the game back */
export interface HeldReveal<Subject> {
    readonly subject: Subject;
    /** The step shown, from 0 */
    readonly step: number;
    /** The last step shows: the result is told, and read */
    readonly last: boolean;
}

export interface HeldRevealOptions<Game, Item, Subject extends Item> {
    /** What a game tells as it goes: its events, or its lots */
    readonly items: (game: Game) => ReadonlyArray<Item>;
    /** The result to reveal among the items not told yet: the last one, none without any */
    readonly subject: (untold: ReadonlyArray<Item>) => Subject | null | undefined;
    /** The number of the last step of a result */
    readonly steps: (subject: Subject) => number;
    /** A result shown at its last step from the start, as every one on a page asking for no motion */
    readonly atOnce?: (subject: Subject) => boolean;
    /** The time a step lasts, in milliseconds: 0 goes on without waiting */
    readonly waitOf: (held: Readonly<HeldReveal<Subject>>) => number;
    /** The items told with a result, counted from the first one of the game: up to the result by default */
    readonly told?: (subject: Subject, items: ReadonlyArray<Item>) => number;
    /**
     * The last step of a result is reached, called once: right before it shows, the table showing the step before, or once
     * it is rendered when it is the first one shown (`atOnce`)
     */
    readonly reached?: (subject: Subject, atOnce: boolean) => void;
    /** The session caught up with the history of the room, its first live message not applied yet */
    readonly caughtUp?: () => void;
}

/** The items of a game the page told already: a result after them is to reveal */
interface ToldItems<Game> {
    readonly session: RevealingSession<Game>;
    readonly game: Game | null;
    readonly count: number;
}

/**
 * The result of a game holding its table while it is revealed, step by step, then read: null when nothing is held. The
 * game goes on meanwhile, the table shows it as it was. Only the results applied live are revealed, the last one of several
 * told together; the history of the room, a new game or another room hold nothing. A page hidden, which nobody reads, tells
 * the results at once; one asking for no motion shows their last step only, the time to read it kept. Called in an injection
 * context
 */
export function heldReveal<Game, Item, Subject extends Item>(
    session: Signal<RevealingSession<Game>>,
    options: HeldRevealOptions<Game, Item, Subject>,
): Signal<Readonly<HeldReveal<Subject>> | null> {
    const pageVisibility: PageVisibilityService = inject(PageVisibilityService);
    const reducedMotion: ReducedMotionService = inject(ReducedMotionService);

    const items: Signal<ReadonlyArray<Item>> = computed((): ReadonlyArray<Item> => {
        const game: Game | null = session().game();
        return game === null ? [] : options.items(game);
    });
    /** Nothing told until the session caught up with the history of the room, which reveals nothing */
    const told = signal<Readonly<ToldItems<Game>> | null>(null);
    const tell = (count: number): void => told.set({ session: session(), game: session().game(), count });

    /** The last result the page did not tell yet: a new game, or another room, lets it go */
    const untold: Signal<Subject | null> = computed((): Subject | null => {
        const known: Readonly<ToldItems<Game>> | null = told();
        if (known?.session !== session() || !pageVisibility.visible()) {
            return null;
        }
        return options.subject(items().slice(known.game === session().game() ? known.count : 0)) ?? null;
    });
    const step: WritableSignal<number> = linkedSignal({
        source: untold,
        computation: (subject: Subject | null): number =>
            subject !== null && (options.atOnce?.(subject) === true || untracked(() => reducedMotion.reduced())) ? options.steps(subject) : 0,
    });
    const held: Signal<Readonly<HeldReveal<Subject>> | null> = computed((): Readonly<HeldReveal<Subject>> | null => {
        const subject: Subject | null = untold();
        return subject === null ? null : { subject, step: step(), last: step() === options.steps(subject) };
    });

    /** The result whose last step was reached */
    let reached: Subject | null = null;
    const reach = (subject: Subject, atOnce: boolean): void => {
        reached = subject;
        options.reached?.(subject, atOnce);
    };
    /** The next step shows, then the game as it is */
    const next = (current: Readonly<HeldReveal<Subject>>): void => {
        const { subject } = current;
        // Let go as its time was over: its last step is not reached, and its next one would be written on the result replacing it
        if (untold() !== subject) {
            return;
        }
        if (current.last) {
            tell(options.told?.(subject, items()) ?? items().indexOf(subject) + 1);
            return;
        }
        if (current.step + 1 === options.steps(subject)) {
            reach(subject, false);
        }
        step.set(current.step + 1);
    };

    toObservable(session).pipe(
        switchMap((current: RevealingSession<Game>) => current.caughtUp.pipe(map(() => current))),
        takeUntilDestroyed(),
    ).subscribe(() => {
        tell(items().length);
        options.caughtUp?.();
    });

    // Once rendered, a step lasts its time
    afterRenderEffect((onCleanup: (cleanup: () => void) => void) => {
        const current: Readonly<HeldReveal<Subject>> | null = held();
        if (current === null) {
            return;
        }
        untracked(() => {
            if (current.last && reached !== current.subject) {
                reach(current.subject, true);
            }
            const wait: number = options.waitOf(current);
            if (wait === 0) {
                next(current);
                return;
            }
            const timer = setTimeout(() => next(current), wait);
            onCleanup(() => clearTimeout(timer));
        });
    });

    // A page hidden tells the game as it is: shown again, it reveals the next results only
    effect(() => {
        const count: number = items().length;
        if (!pageVisibility.visible() && untracked(told)?.session === session()) {
            untracked(() => tell(count));
        }
    });

    return held;
}
