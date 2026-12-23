import { computed, effect, inject, InjectionToken, linkedSignal, Signal, signal, untracked, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { map, switchMap } from 'rxjs';
import { BidPokerSession } from '../classes/game-sessions/bid-poker-session';
import { Bid, BidEvent, BidEventKind, BidPokerGame, BidPokerView, ClosedLot } from '../classes/rules/bid-poker-game';

/** How long a lot closed holds the table, in milliseconds */
export interface AuctionRevealTimes {
    /** The envelopes, all sealed, before the first one opens */
    readonly lead: number;
    /** From an envelope opened to the next one */
    readonly opening: number;
    /** The time to read a lot sold, from the envelope of its winner opened with the hammer */
    readonly stay: number;
    /** A lot unsold, its envelopes opened at once */
    readonly unsold: number;
}

/** A lot sold holds the table 1.8 seconds for a lone bid, 2.7 seconds for 4 bids, 3.9 for 8 */
export const AUCTION_REVEAL = new InjectionToken<Readonly<AuctionRevealTimes>>('AUCTION_REVEAL', {
    factory: (): AuctionRevealTimes => ({ lead: 500, opening: 300, stay: 1300, unsold: 1000 }),
});

/** The lot closed the table reveals */
interface Reveal {
    readonly closed: Readonly<ClosedLot>;
    /** The players whose envelopes open together, one group after the other */
    readonly groups: ReadonlyArray<ReadonlyArray<number>>;
    /** The groups opened: the hammer falls with the last one */
    readonly opened: number;
}

/** The lots of a game the page told already: one closed after them is to reveal */
interface ToldLots {
    readonly session: BidPokerSession;
    readonly game: BidPokerGame | null;
    readonly lots: number;
}

/** What the table shows of the game while its lots are revealed */
export interface AuctionReveal {
    /** The lot revealed holds the table: no form, no clock, no seat to take, no end of the game */
    readonly busy: Signal<boolean>;
    /** The lot revealed, null once it was read */
    readonly closed: Signal<Readonly<ClosedLot> | null>;
    /** The players whose envelope is open */
    readonly opened: Signal<ReadonlyArray<number>>;
    /** The lot revealed is sold, or unsold: its cards and its coins moved */
    readonly hammered: Signal<boolean>;
    /** The game as the table shows it, null before the game */
    readonly view: Signal<Readonly<BidPokerView> | null>;
    /** The events of the game the table told, the lot revealed told with the hammer */
    readonly events: Signal<ReadonlyArray<Readonly<BidEvent>>>;
}

/**
 * The envelopes of a lot in the order they open: the ones without a bid or not counted together, then the bids from the
 * lowest, the winner last, the first bid made being the last one opened among equal ones. Every one at once for a lot
 * unsold
 */
export function openings({ event, bids, before }: Readonly<ClosedLot>): ReadonlyArray<ReadonlyArray<number>> {
    if (event.kind === BidEventKind.UNSOLD) {
        return [before.committed];
    }
    const raised: ReadonlyArray<Readonly<Bid>> = bids.filter((bid: Readonly<Bid>) => bid.amount > 0);
    const others: ReadonlyArray<number> = before.committed.filter((player: number) => !raised.some((bid: Readonly<Bid>) => bid.player === player));
    // Reversed first: a stable sort keeps the first bid made last among equal ones
    const rising: number[][] = [...raised].reverse()
        .sort((one: Readonly<Bid>, other: Readonly<Bid>) => one.amount - other.amount)
        .map(({ player }: Readonly<Bid>) => [player]);
    return others.length === 0 ? rising : [others, ...rising];
}

/**
 * Each lot closed live holds the table while its envelopes open, until the lot sold was read. The game is on its next lot
 * meanwhile, or on its next session, or over: the table shows the one before the lot, then after it. A page hidden, which
 * nobody reads, tells the lots at once; one asking for no motion opens every envelope at once, the time to read them kept.
 * Called in an injection context
 * @param sold called as the hammer falls on a lot whose envelopes opened one by one, the table showing it unsold yet
 */
export function auctionReveal(session: Signal<BidPokerSession>, sold: (closed: Readonly<ClosedLot>) => void): AuctionReveal {
    const times: Readonly<AuctionRevealTimes> = inject(AUCTION_REVEAL);
    const pageVisibility: PageVisibilityService = inject(PageVisibilityService);
    const reducedMotion: ReducedMotionService = inject(ReducedMotionService);

    const game: Signal<BidPokerGame | null> = computed((): BidPokerGame | null => session().game());
    const lots: Signal<ReadonlyArray<Readonly<ClosedLot>>> = computed((): ReadonlyArray<Readonly<ClosedLot>> => game()?.closed() ?? []);
    /** Nothing told until the session caught up with the history of the room, which reveals nothing */
    const told = signal<Readonly<ToldLots> | null>(null);
    const tell = (count: number): void => told.set({ session: session(), game: game(), lots: count });

    /** The last lot closed the page did not tell yet: a new game, or another room, lets it go */
    const untold: Signal<Readonly<ClosedLot> | null> = computed((): Readonly<ClosedLot> | null => {
        const known: Readonly<ToldLots> | null = told();
        if (known?.session !== session() || !pageVisibility.visible()) {
            return null;
        }
        const first: number = known.game === game() ? known.lots : 0;
        return lots().slice(first).at(-1) ?? null;
    });
    const reveal: WritableSignal<Readonly<Reveal> | null> = linkedSignal({
        source: untold,
        computation: (closed: Readonly<ClosedLot> | null): Reveal | null => {
            if (closed === null) {
                return null;
            }
            const groups: ReadonlyArray<ReadonlyArray<number>> = openings(closed);
            const atOnce: boolean = closed.event.kind === BidEventKind.UNSOLD || untracked(() => reducedMotion.reduced());
            return { closed, groups, opened: atOnce ? groups.length : 0 };
        },
    });
    const hammered: Signal<boolean> = computed((): boolean => {
        const current: Readonly<Reveal> | null = reveal();
        return current !== null && current.opened === current.groups.length;
    });

    /** The time the step of the lot revealed lasts */
    const waitOf = ({ closed, groups, opened }: Readonly<Reveal>): number => {
        if (opened === groups.length) {
            return closed.event.kind === BidEventKind.UNSOLD ? times.unsold : times.stay;
        }
        return opened === 0 ? times.lead : times.opening;
    };
    /** The next envelopes open, then the game shows as it is */
    const next = ({ closed, groups, opened }: Readonly<Reveal>): void => {
        // Let go as its time was over: writing its next step would hold the table for good
        if (untold() !== closed) {
            return;
        }
        if (opened === groups.length) {
            tell(lots().indexOf(closed) + 1);
            return;
        }
        if (opened + 1 === groups.length) {
            sold(closed);
        }
        reveal.set({ closed, groups, opened: opened + 1 });
    };

    toObservable(session).pipe(
        switchMap((current: BidPokerSession) => current.caughtUp.pipe(map(() => current))),
        takeUntilDestroyed(),
    ).subscribe(() => tell(lots().length));

    effect((onCleanup: (cleanup: () => void) => void) => {
        const current: Readonly<Reveal> | null = reveal();
        if (current !== null) {
            const timer = setTimeout(() => next(current), waitOf(current));
            onCleanup(() => clearTimeout(timer));
        }
    });

    // A page hidden tells the game as it is: shown again, it reveals the next lots only
    effect(() => {
        const count: number = lots().length;
        if (!pageVisibility.visible() && untracked(told)?.session === session()) {
            untracked(() => tell(count));
        }
    });

    return {
        busy: computed((): boolean => reveal() !== null),
        closed: computed((): Readonly<ClosedLot> | null => reveal()?.closed ?? null),
        opened: computed((): ReadonlyArray<number> => {
            const current: Readonly<Reveal> | null = reveal();
            return current === null ? [] : current.groups.slice(0, current.opened).flat();
        }),
        hammered,
        view: computed((): Readonly<BidPokerView> | null => {
            const closed: Readonly<ClosedLot> | undefined = reveal()?.closed;
            if (closed === undefined) {
                return game()?.view() ?? null;
            }
            return hammered() ? closed.after : closed.before;
        }),
        events: computed((): ReadonlyArray<Readonly<BidEvent>> => {
            const events: ReadonlyArray<Readonly<BidEvent>> = game()?.events() ?? [];
            const closed: Readonly<ClosedLot> | undefined = reveal()?.closed;
            if (closed === undefined) {
                return events;
            }
            const before: number = events.indexOf(closed.event);
            return events.slice(0, hammered() ? before + 1 : before);
        }),
    };
}
