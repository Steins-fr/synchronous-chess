import { computed, inject, InjectionToken, Signal } from '@angular/core';
import { HeldReveal, heldReveal } from '@app/modules/commit-reveal/helpers/held-reveal.helper';
import { MinoritySession } from '../classes/game-sessions/minority-session';
import { MinorityEvent, MinorityGameState } from '../classes/rules/minority-game-state';
import { CountedEvent, lastCounted } from './minority-texts.helper';

/** How long the votes revealed hold the table, in milliseconds */
export interface VoteReveal {
    /** The urn opens, before the first ballot */
    readonly lead: number;
    /** Each ballot leaves the urn for its camp, the verdict after the last one */
    readonly ballot: number;
    /** The time to read the verdict, before the next question */
    readonly stay: number;
}

/** 3 seconds for 3 votes, 4.5 for 8 */
export const VOTE_REVEAL = new InjectionToken<Readonly<VoteReveal>>('VOTE_REVEAL', { factory: (): VoteReveal => ({ lead: 600, ballot: 300, stay: 1500 }) });

/** The votes counted the table reveals: the ballots leave the urn one after the other, then comes the verdict */
export interface Tally {
    readonly event: Readonly<CountedEvent>;
    /** The ballots out of the urn */
    readonly drawn: number;
    /** The verdict is told */
    readonly verdict: boolean;
}

/**
 * The last count applied live holds the table while its ballots leave the urn, until its verdict was read: null when
 * nothing is held. A question without any vote counted reveals nothing. A page hidden, which nobody reads, tells the counts
 * at once; one asking for no motion shows the ballots and the verdict at once, the time to read them kept. Called in an
 * injection context
 */
export function voteTally(session: Signal<MinoritySession>): Signal<Readonly<Tally> | null> {
    const times: Readonly<VoteReveal> = inject(VOTE_REVEAL);
    // Its step is the ballots drawn, then the verdict
    const held: Signal<Readonly<HeldReveal<Readonly<CountedEvent>>> | null> = heldReveal(session, {
        items: (game: MinorityGameState): ReadonlyArray<Readonly<MinorityEvent>> => game.events(),
        subject: (untold: ReadonlyArray<Readonly<MinorityEvent>>): Readonly<CountedEvent> | null | undefined => {
            const last: Readonly<CountedEvent> | undefined = lastCounted(untold);
            return last?.votes.length === 0 ? null : last;
        },
        steps: ({ votes }: Readonly<CountedEvent>) => votes.length + 1,
        waitOf: ({ step, last }: Readonly<HeldReveal<Readonly<CountedEvent>>>): number => {
            if (last) {
                return times.stay;
            }
            return step === 0 ? times.lead : times.ballot;
        },
    });

    return computed((): Readonly<Tally> | null => {
        const current: Readonly<HeldReveal<Readonly<CountedEvent>>> | null = held();
        return current === null ? null : { event: current.subject, drawn: Math.min(current.step, current.subject.votes.length), verdict: current.last };
    });
}
