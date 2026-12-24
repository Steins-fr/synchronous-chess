import { ReadyMessage } from './match-start';
import { SeatPayloads } from './table-seats';

/** The game of a message, a match of the Contraband: a message of another one is void */
export interface GameRound {
    /** The index of the game in the room */
    game: number;
    /** The openings of the game: one timing out starts again */
    attempt: number;
}

export interface TimeoutMessage extends GameRound {
    /** The step the claim waited at: a move applied meanwhile voids it */
    step: number;
}

export interface RematchMessage {
    /** The index of the new game in the room */
    game: number;
}

/** The types of the messages every match sends, beside the ones of its opening and its own moves */
export interface MatchTypes {
    readonly seat: string;
    readonly unseat: string;
    /** None for a game without settings */
    readonly setup?: string;
    readonly ready: string;
    readonly timeout: string;
    readonly rematch: string;
}

/** The messages every match sends, by their types: the settings are the ones of the game */
export type MatchPayloads<Types extends MatchTypes> = SeatPayloads<Types['seat'], Types['unseat']> & Record<Types['ready'], ReadyMessage>
    & Record<Types['timeout'], TimeoutMessage> & Record<Types['rematch'], RematchMessage>;
