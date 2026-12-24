import { GameRound, MatchPayloads, MatchTypes } from '@app/modules/game-table/classes/match-messages';

/** A commitment of a player to its random part of the draw, or a random part revealed */
export interface DrawMessage extends GameRound {
    commitment?: string;
    part?: string;
}

/** The types of the messages every game committing then revealing its moves sends, beside its own moves */
export interface CommitRevealTypes extends MatchTypes {
    readonly draw: string;
}

/** The messages every game committing then revealing its moves sends, by their types: the settings are the ones of the game */
export type CommitRevealPayloads<Types extends CommitRevealTypes> = MatchPayloads<Types> & Record<Types['draw'], DrawMessage>;
