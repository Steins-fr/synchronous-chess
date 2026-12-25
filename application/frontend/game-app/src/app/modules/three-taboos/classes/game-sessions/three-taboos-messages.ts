import { ChatMessengerType, ChatPayloads } from '@app/modules/chat-page/components/chat/chat.component';
import { CommitRevealTypes, DrawMessage } from '@app/modules/commit-reveal/classes/commit-reveal-messages';
import { GameRound, RematchMessage, TimeoutMessage } from '@app/modules/game-table/classes/match-messages';
import { ReadyMessage } from '@app/modules/game-table/classes/match-start';
import { SeatMessage, UnseatMessage } from '@app/modules/game-table/classes/table-seats';
import { BlockChainRouting } from '@app/services/room-manager/classes/room/block-room/block-room';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { Trunk } from '../rules/attack';
import { Taboo } from '../rules/taboo';
import { Truth } from '../rules/three-taboos-game-state';
import { ThreeTaboosSetup } from '../rules/three-taboos-rules';

export enum TTGameSessionType {
    /** A participant takes a seat, or leaves its seat */
    SEAT = 'TT_seat',
    /** A player frees the seat of another one, away while the seats are open */
    UNSEAT = 'TT_unseat',
    /** The first player seated picks the settings of the match */
    SETUP = 'TT_setup',
    /** A player is ready to play, or withdraws: the match starts once every seated player is */
    READY = 'TT_ready',
    /** A player commits to its random part of the draw of the match, or reveals it */
    DRAW = 'TT_draw',
    /** The defender gives its card, and commits to the true taboo and to the split of its money */
    CARD = 'TT_card',
    /** The attacker opens a trunk */
    OPEN = 'TT_open',
    /** The attacker closes a trunk */
    CLOSE = 'TT_close',
    /** The attacker takes some money of an open trunk */
    TAKE = 'TT_take',
    /** The attacker ends its attack */
    FINISH = 'TT_finish',
    /** The page of the defender reveals the split of its money, a first trunk opening */
    SPLIT = 'TT_split',
    /** The page of the defender reveals the true taboo, broken or the attack over */
    REVEAL = 'TT_reveal',
    /** A player tells the time of the phase is over: the player it waits for missed it */
    TIMEOUT = 'TT_timeout',
    /** A player starts a new match, once the former one is over */
    REMATCH = 'TT_rematch',
}

/** The turn of the match of a message: a message of another one is void */
export interface TurnKey extends GameRound {
    /** The index of the attack in the match */
    turn: number;
}

/**
 * The card of the defender, public, with two commitments, each one salted apart: the split is revealed during the attack,
 * the few values of the true taboo would be tried with its salt
 */
export interface CardMessage extends TurnKey {
    taboos: ReadonlyArray<Taboo>;
    truth: string;
    split: string;
}

export interface TrunkMessage extends TurnKey {
    trunk: Trunk;
}

export interface TakeMessage extends TrunkMessage {
    /** In millions */
    amount: number;
}

export interface SplitMessage extends TurnKey {
    /** The money of the left trunk, in millions: the rest is in the right one */
    left: number;
    salt: string;
}

export interface RevealMessage extends TurnKey {
    /** The index of the true taboo of the card, null when none is */
    truth: Truth;
    salt: string;
}

/** The types of the messages The Three Taboos shares with the other games committing then revealing their moves */
export const THREE_TABOOS_TYPES = {
    seat: TTGameSessionType.SEAT,
    unseat: TTGameSessionType.UNSEAT,
    setup: TTGameSessionType.SETUP,
    ready: TTGameSessionType.READY,
    draw: TTGameSessionType.DRAW,
    timeout: TTGameSessionType.TIMEOUT,
    rematch: TTGameSessionType.REMATCH,
} as const satisfies CommitRevealTypes;

/** The messages of the game, and the ones of the chat of its room: the players break a taboo by what they write there */
export interface ThreeTaboosPayloads extends ChatPayloads {
    [TTGameSessionType.SEAT]: SeatMessage;
    [TTGameSessionType.UNSEAT]: UnseatMessage;
    [TTGameSessionType.SETUP]: ThreeTaboosSetup;
    [TTGameSessionType.READY]: ReadyMessage;
    [TTGameSessionType.DRAW]: DrawMessage;
    [TTGameSessionType.CARD]: CardMessage;
    [TTGameSessionType.OPEN]: TrunkMessage;
    [TTGameSessionType.CLOSE]: TrunkMessage;
    [TTGameSessionType.TAKE]: TakeMessage;
    [TTGameSessionType.FINISH]: TurnKey;
    [TTGameSessionType.SPLIT]: SplitMessage;
    [TTGameSessionType.REVEAL]: RevealMessage;
    [TTGameSessionType.TIMEOUT]: TimeoutMessage;
    [TTGameSessionType.REMATCH]: RematchMessage;
}

export type ThreeTaboosMessage = {
    [Type in keyof ThreeTaboosPayloads]: AppMessage<Type, ThreeTaboosPayloads[Type]>;
}[keyof ThreeTaboosPayloads];

/**
 * The chat of the room travels on the chain of the game, as its moderation, never on its own one: every page orders what
 * the players write among their acts, the first one breaking a taboo the same everywhere. A single routing, not merged
 * with the one of the chat: a type has one chain
 */
export const threeTaboosBlockChains: BlockChainRouting<ThreeTaboosPayloads> = {
    [ChatMessengerType.CHAT_MESSAGE]: BlockChainName.TABOO,
    [ChatMessengerType.MODERATION]: BlockChainName.TABOO,
    [TTGameSessionType.SEAT]: BlockChainName.TABOO,
    [TTGameSessionType.UNSEAT]: BlockChainName.TABOO,
    [TTGameSessionType.SETUP]: BlockChainName.TABOO,
    [TTGameSessionType.READY]: BlockChainName.TABOO,
    [TTGameSessionType.DRAW]: BlockChainName.TABOO,
    [TTGameSessionType.CARD]: BlockChainName.TABOO,
    [TTGameSessionType.OPEN]: BlockChainName.TABOO,
    [TTGameSessionType.CLOSE]: BlockChainName.TABOO,
    [TTGameSessionType.TAKE]: BlockChainName.TABOO,
    [TTGameSessionType.FINISH]: BlockChainName.TABOO,
    [TTGameSessionType.SPLIT]: BlockChainName.TABOO,
    [TTGameSessionType.REVEAL]: BlockChainName.TABOO,
    [TTGameSessionType.TIMEOUT]: BlockChainName.TABOO,
    [TTGameSessionType.REMATCH]: BlockChainName.TABOO,
};
