import { computed, inject, InjectionToken, Signal } from '@angular/core';
import { HeldReveal, heldReveal } from '@app/modules/commit-reveal/helpers/held-reveal.helper';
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
    const unsold = ({ event }: Readonly<ClosedLot>): boolean => event.kind === BidEventKind.UNSOLD;
    const game: Signal<BidPokerGame | null> = computed((): BidPokerGame | null => session().game());
    // Its step is the groups opened: the hammer falls with the last one
    const held: Signal<Readonly<HeldReveal<Readonly<ClosedLot>>> | null> = heldReveal(session, {
        items: (played: BidPokerGame): ReadonlyArray<Readonly<ClosedLot>> => played.closed(),
        subject: (untold: ReadonlyArray<Readonly<ClosedLot>>): Readonly<ClosedLot> | undefined => untold.at(-1),
        steps: (closed: Readonly<ClosedLot>) => openings(closed).length,
        atOnce: unsold,
        waitOf: ({ subject, step, last }: Readonly<HeldReveal<Readonly<ClosedLot>>>): number => {
            if (last) {
                return unsold(subject) ? times.unsold : times.stay;
            }
            return step === 0 ? times.lead : times.opening;
        },
        reached: (closed: Readonly<ClosedLot>, atOnce: boolean): void => {
            if (!atOnce) {
                sold(closed);
            }
        },
    });
    const hammered: Signal<boolean> = computed((): boolean => held()?.last === true);

    return {
        busy: computed((): boolean => held() !== null),
        closed: computed((): Readonly<ClosedLot> | null => held()?.subject ?? null),
        opened: computed((): ReadonlyArray<number> => {
            const current: Readonly<HeldReveal<Readonly<ClosedLot>>> | null = held();
            return current === null ? [] : openings(current.subject).slice(0, current.step).flat();
        }),
        hammered,
        view: computed((): Readonly<BidPokerView> | null => {
            const closed: Readonly<ClosedLot> | undefined = held()?.subject;
            if (closed === undefined) {
                return game()?.view() ?? null;
            }
            return hammered() ? closed.after : closed.before;
        }),
        events: computed((): ReadonlyArray<Readonly<BidEvent>> => {
            const events: ReadonlyArray<Readonly<BidEvent>> = game()?.events() ?? [];
            const closed: Readonly<ClosedLot> | undefined = held()?.subject;
            if (closed === undefined) {
                return events;
            }
            const before: number = events.indexOf(closed.event);
            return events.slice(0, hammered() ? before + 1 : before);
        }),
    };
}
