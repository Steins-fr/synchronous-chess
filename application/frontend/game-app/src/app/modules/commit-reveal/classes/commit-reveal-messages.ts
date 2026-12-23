import { ReadyMessage } from '@app/modules/game-table/classes/match-start';
import { SeatPayloads } from '@app/modules/game-table/classes/table-seats';

/** The game of a message, a match of the Contraband: a message of another one is void */
export interface GameRound {
    /** The index of the game in the room */
    game: number;
    /** The draws of the game: a draw timing out starts again */
    attempt: number;
}

/** A commitment of a player to its random part of the draw, or a random part revealed */
export interface DrawMessage extends GameRound {
    commitment?: string;
    part?: string;
}

export interface TimeoutMessage extends GameRound {
    /** The step the claim waited at: a move applied meanwhile voids it */
    step: number;
}

export interface RematchMessage {
    /** The index of the new game in the room */
    game: number;
}

/** The types of the messages every game committing then revealing its moves sends, beside its own moves */
export interface CommitRevealTypes {
    readonly seat: string;
    readonly unseat: string;
    /** None for a game without settings */
    readonly setup?: string;
    readonly ready: string;
    readonly draw: string;
    readonly timeout: string;
    readonly rematch: string;
}

/** The messages every game committing then revealing its moves sends, by their types: the settings are the ones of the game */
export type CommitRevealPayloads<Types extends CommitRevealTypes> = SeatPayloads<Types['seat'], Types['unseat']> & Record<Types['ready'], ReadyMessage>
    & Record<Types['draw'], DrawMessage> & Record<Types['timeout'], TimeoutMessage> & Record<Types['rematch'], RematchMessage>;
