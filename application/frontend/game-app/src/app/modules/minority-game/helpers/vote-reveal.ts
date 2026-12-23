import { InjectionToken } from '@angular/core';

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
