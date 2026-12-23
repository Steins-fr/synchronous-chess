import { PieceColor } from '../../enums/piece-color.enum';
import { PieceType } from '../../enums/piece-type.enum';
import Move from '../../interfaces/move';

export enum SealedActionKind {
    MOVE = 'move',
    PROMOTION = 'promotion',
}

/** What a player does in a turn */
export type SealedAction =
    | { kind: SealedActionKind.MOVE; move: Move | null }
    | { kind: SealedActionKind.PROMOTION; pieceType: PieceType };

/** An action the local player committed to, with what it needs to reveal it */
export interface StoredTurn {
    /** The index of its game in the room */
    game: number;
    turn: number;
    /** The colors playing the turn */
    colors: ReadonlyArray<PieceColor>;
    action: SealedAction;
    salt: string;
}

/** The action of the local player, revealed once every player of its turn is committed */
export interface SealedTurn extends StoredTurn {
    revealed: boolean;
}
