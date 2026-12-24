import { GameRound, MatchTypes, RematchMessage, TimeoutMessage } from '@app/modules/game-table/classes/match-messages';
import { ReadyMessage } from '@app/modules/game-table/classes/match-start';
import { SeatMessage, UnseatMessage } from '@app/modules/game-table/classes/table-seats';
import { ElGamalCipherTextHex } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { RotationProof } from '@app/modules/mental-poker/classes/list-rotation';
import { EqualLogsProof } from '@app/modules/mental-poker/classes/zk-proofs';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { BlockChainRouting } from '@app/services/room-manager/classes/room/block-room/block-room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { InfectionSetup } from '../rules/infection-rules';

export enum IGGameSessionType {
    /** A participant takes a seat, or leaves its seat */
    SEAT = 'IG_seat',
    /** A player frees the seat of another one, away while the seats are open */
    UNSEAT = 'IG_unseat',
    /** The first player seated picks the settings of the match */
    SETUP = 'IG_setup',
    /** A player is ready to play, or withdraws: the match starts once every seated player is */
    READY = 'IG_ready',
    /** A player gives its key of the match, to exchange secrets with the other ones, and the digest of its journal */
    KEY = 'IG_key',
    /** A player deals its part of the key of the draw */
    DEAL = 'IG_deal',
    /** A player accepts the parts it was dealt, or proves one of them is wrong */
    VERDICT = 'IG_verdict',
    /** A player rotates the draw of the first infected by a secret offset */
    ROTATE = 'IG_rotate',
    /** A player tells the time of the phase is over: the players it waits for missed it */
    TIMEOUT = 'IG_timeout',
    /** A player starts a new match, once the former one is over */
    REMATCH = 'IG_rematch',
}

/** The numbers are in hexadecimal */
export interface InfectionKeyMessage extends GameRound {
    key: string;
    proof: EqualLogsProof;
    /** The digest of the secret its messages are sealed with: disclosed in the end, it opens them to every page */
    journal: string;
}

export interface InfectionDealMessage extends GameRound {
    commitments: ReadonlyArray<string>;
    proof: EqualLogsProof;
    /** The value of each player, masked for it alone: none for the dealer */
    shares: ReadonlyArray<string | null>;
}

/** The value of a dealer is not the one it committed to: the key shared with it lets every page judge */
export interface DealComplaint {
    dealer: number;
    pairKey: string;
    proof: EqualLogsProof;
}

export interface InfectionVerdictMessage extends GameRound {
    /** None when every value received is right */
    complaint: DealComplaint | null;
}

export interface InfectionRotateMessage extends GameRound {
    list: ReadonlyArray<ElGamalCipherTextHex>;
    proof: RotationProof;
}

/** The types of the messages the Infection Game shares with the other games of a table */
export const INFECTION_TYPES = {
    seat: IGGameSessionType.SEAT,
    unseat: IGGameSessionType.UNSEAT,
    setup: IGGameSessionType.SETUP,
    ready: IGGameSessionType.READY,
    timeout: IGGameSessionType.TIMEOUT,
    rematch: IGGameSessionType.REMATCH,
} as const satisfies MatchTypes;

/** The messages of the draw of the first infected, before the match */
export interface InfectionDrawPayloads {
    [IGGameSessionType.KEY]: InfectionKeyMessage;
    [IGGameSessionType.DEAL]: InfectionDealMessage;
    [IGGameSessionType.VERDICT]: InfectionVerdictMessage;
    [IGGameSessionType.ROTATE]: InfectionRotateMessage;
}

export interface InfectionPayloads extends InfectionDrawPayloads {
    [IGGameSessionType.SEAT]: SeatMessage;
    [IGGameSessionType.UNSEAT]: UnseatMessage;
    [IGGameSessionType.SETUP]: InfectionSetup;
    [IGGameSessionType.READY]: ReadyMessage;
    [IGGameSessionType.TIMEOUT]: TimeoutMessage;
    [IGGameSessionType.REMATCH]: RematchMessage;
}

export type InfectionDrawMessage = {
    [Type in keyof InfectionDrawPayloads]: AppMessage<Type, InfectionDrawPayloads[Type]>;
}[keyof InfectionDrawPayloads];

export type InfectionMessage = {
    [Type in keyof InfectionPayloads]: AppMessage<Type, InfectionPayloads[Type]>;
}[keyof InfectionPayloads];

export const infectionBlockChains: BlockChainRouting<InfectionPayloads> = {
    [IGGameSessionType.SEAT]: BlockChainName.INFECTION,
    [IGGameSessionType.UNSEAT]: BlockChainName.INFECTION,
    [IGGameSessionType.SETUP]: BlockChainName.INFECTION,
    [IGGameSessionType.READY]: BlockChainName.INFECTION,
    [IGGameSessionType.KEY]: BlockChainName.INFECTION,
    [IGGameSessionType.DEAL]: BlockChainName.INFECTION,
    [IGGameSessionType.VERDICT]: BlockChainName.INFECTION,
    [IGGameSessionType.ROTATE]: BlockChainName.INFECTION,
    [IGGameSessionType.TIMEOUT]: BlockChainName.INFECTION,
    [IGGameSessionType.REMATCH]: BlockChainName.INFECTION,
};
