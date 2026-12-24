import { BlockChainRouting } from '@app/services/room-manager/classes/room/block-room/block-room';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { AppMessagesOf } from '@app/services/room-manager/classes/webrtc/messages/room-message';

export enum MentalDeckMessageType {
    /** A player encrypted every card of the deck with its shuffle key, then shuffled it */
    SHUFFLE = 'MP_shuffle',
    /** A player replaced its shuffle key with a key of its own for each card */
    LOCK = 'MP_lock',
    /** A player gives its keys of some cards, to deal or open them */
    KEYS = 'MP_keys',
    /** A player gives all its keys, once the game is over, for every participant to check the deck */
    DISCLOSE = 'MP_disclose',
    /** A player tells the time of the player the deck waits for is over */
    TIMEOUT = 'MP_timeout',
}

/** The deck as a player leaves it, its cards in hexadecimal */
export interface DeckStepMessage {
    deck: string;
    cards: ReadonlyArray<string>;
}

export interface CardKey {
    position: number;
    /** The key decrypting the card, in hexadecimal */
    key: string;
}

export interface CardKeysMessage {
    deck: string;
    keys: ReadonlyArray<Readonly<CardKey>>;
}

export interface DiscloseMessage {
    deck: string;
    /** The key the player encrypted the deck with before shuffling it, in hexadecimal */
    shuffleKey: string;
    /** The key decrypting each card, by position, in hexadecimal */
    cardKeys: ReadonlyArray<string>;
}

/** What the deck waited for once the time was over: a timeout crossing the step, or the next wait, is void */
export interface DeckTimeoutMessage {
    deck: string;
    /** The shuffles and the locks of the deck in the chain */
    step: number;
    /** The index of the deal or of the opening waiting for the keys */
    wait: number;
}

export interface MentalDeckPayloads {
    [MentalDeckMessageType.SHUFFLE]: DeckStepMessage;
    [MentalDeckMessageType.LOCK]: DeckStepMessage;
    [MentalDeckMessageType.KEYS]: CardKeysMessage;
    [MentalDeckMessageType.DISCLOSE]: DiscloseMessage;
    [MentalDeckMessageType.TIMEOUT]: DeckTimeoutMessage;
}

export type MentalDeckMessage = AppMessagesOf<MentalDeckPayloads>;

/**
 * The deck goes through the chain of its game: its messages are ordered with the ones of the game, which deal the cards
 */
export function mentalDeckBlockChains(chain: BlockChainName): BlockChainRouting<MentalDeckPayloads> {
    return {
        [MentalDeckMessageType.SHUFFLE]: chain,
        [MentalDeckMessageType.LOCK]: chain,
        [MentalDeckMessageType.KEYS]: chain,
        [MentalDeckMessageType.DISCLOSE]: chain,
        [MentalDeckMessageType.TIMEOUT]: chain,
    };
}
