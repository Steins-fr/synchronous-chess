import { CommitRevealTypes, DrawMessage } from '@app/modules/commit-reveal/classes/commit-reveal-messages';
import { GameRound, RematchMessage, TimeoutMessage } from '@app/modules/game-table/classes/match-messages';
import { ReadyMessage } from '@app/modules/game-table/classes/match-start';
import { SeatMessage, UnseatMessage } from '@app/modules/game-table/classes/table-seats';
import { BlockChainRouting } from '@app/services/room-manager/classes/room/block-room/block-room';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';

export enum BPGameSessionType {
    /** A participant takes a seat, or leaves its seat */
    SEAT = 'BP_seat',
    /** A player frees the seat of another one, away while the seats are open */
    UNSEAT = 'BP_unseat',
    /** A player is ready to play, or withdraws: the game starts once every seated player is */
    READY = 'BP_ready',
    /** A player commits to its random part of the draw of the deck, or reveals it */
    DRAW = 'BP_draw',
    /** A player commits to its bid on the lot, or to its discards */
    COMMIT = 'BP_commit',
    /** A player reveals its bid on the lot, once the bidding closed */
    REVEAL = 'BP_reveal',
    /** A player reveals its discards, once the discarding closed */
    DISCARD = 'BP_discard',
    /** A player tells the time of the phase is over: the players it waits for act with no bid or no discard */
    TIMEOUT = 'BP_timeout',
    /** A player starts a new game, once the former one is over */
    REMATCH = 'BP_rematch',
}

export interface BidCommitMessage extends GameRound {
    /** 0 the dealing session, then the change sessions */
    session: number;
    /** The index of the lot in the session, null for the discards */
    lot: number | null;
    commitment: string;
}

export interface BidRevealMessage extends GameRound {
    session: number;
    lot: number;
    amount: number;
    salt: string;
}

export interface BidDiscardMessage extends GameRound {
    session: number;
    /** The indexes of the cards in the deck, in the order of the discards */
    cards: ReadonlyArray<number>;
    salt: string;
}

/** The types of the messages the Bid Poker shares with the other games committing then revealing their moves */
export const BID_POKER_TYPES = {
    seat: BPGameSessionType.SEAT,
    unseat: BPGameSessionType.UNSEAT,
    ready: BPGameSessionType.READY,
    draw: BPGameSessionType.DRAW,
    timeout: BPGameSessionType.TIMEOUT,
    rematch: BPGameSessionType.REMATCH,
} as const satisfies CommitRevealTypes;

export interface BidPokerPayloads {
    [BPGameSessionType.SEAT]: SeatMessage;
    [BPGameSessionType.UNSEAT]: UnseatMessage;
    [BPGameSessionType.READY]: ReadyMessage;
    [BPGameSessionType.DRAW]: DrawMessage;
    [BPGameSessionType.COMMIT]: BidCommitMessage;
    [BPGameSessionType.REVEAL]: BidRevealMessage;
    [BPGameSessionType.DISCARD]: BidDiscardMessage;
    [BPGameSessionType.TIMEOUT]: TimeoutMessage;
    [BPGameSessionType.REMATCH]: RematchMessage;
}

export type BidPokerMessage = {
    [Type in keyof BidPokerPayloads]: AppMessage<Type, BidPokerPayloads[Type]>;
}[keyof BidPokerPayloads];

export const bidPokerBlockChains: BlockChainRouting<BidPokerPayloads> = {
    [BPGameSessionType.SEAT]: BlockChainName.BID_POKER,
    [BPGameSessionType.UNSEAT]: BlockChainName.BID_POKER,
    [BPGameSessionType.READY]: BlockChainName.BID_POKER,
    [BPGameSessionType.DRAW]: BlockChainName.BID_POKER,
    [BPGameSessionType.COMMIT]: BlockChainName.BID_POKER,
    [BPGameSessionType.REVEAL]: BlockChainName.BID_POKER,
    [BPGameSessionType.DISCARD]: BlockChainName.BID_POKER,
    [BPGameSessionType.TIMEOUT]: BlockChainName.BID_POKER,
    [BPGameSessionType.REMATCH]: BlockChainName.BID_POKER,
};
