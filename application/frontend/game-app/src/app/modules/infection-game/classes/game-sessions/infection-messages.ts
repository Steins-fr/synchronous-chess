import { GameRound, MatchTypes, RematchMessage, TimeoutMessage } from '@app/modules/game-table/classes/match-messages';
import { ReadyMessage } from '@app/modules/game-table/classes/match-start';
import { SeatMessage, UnseatMessage } from '@app/modules/game-table/classes/table-seats';
import { ElGamalCipherTextHex } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { RotationProof } from '@app/modules/mental-poker/classes/list-rotation';
import { EqualLogsProof } from '@app/modules/mental-poker/classes/zk-proofs';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { BlockChainRouting } from '@app/services/room-manager/classes/room/block-room/block-room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { SealedEnvelope } from '../contacts/sealed-envelope';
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
    /** A player asks another one for a contact, its former request withdrawn, or withdraws it */
    ASK = 'IG_ask',
    /** The player asked refuses the contact */
    REFUSE = 'IG_refuse',
    /** The player asked accepts the contact: its page gives the opening of its device, sealed for the player asking */
    ACCEPT = 'IG_accept',
    /** The page of the player asking gives the new states of both devices, their opening sealed for the other player */
    CONCLUDE = 'IG_conclude',
    /** The page of the player asked checked the new states: the contact is made */
    CONFIRM = 'IG_confirm',
    /** A player uses a vaccine */
    HEAL = 'IG_heal',
    /** A player enters the check room */
    ENTER = 'IG_enter',
    /** The page of the player in the check room asks the other ones to decrypt its state, blinded */
    BLIND = 'IG_blind',
    /** A page answers the player in the check room */
    SHARE = 'IG_share',
    /** A player leaves the check room */
    LEAVE = 'IG_leave',
    /** A player enters an isolated room, or goes back to the hall */
    MOVE = 'IG_move',
    /** A player closes its isolated room */
    CLOSE = 'IG_close',
    /** What a player of a closed room does, sealed for the other ones */
    SEALED = 'IG_sealed',
    /** The page of a player out of a closed room gives its device, veiled again */
    PUBLISH = 'IG_publish',
    /** The page of another player of the room vouches for it */
    VOUCH = 'IG_vouch',
    /** Nobody vouched for it in time: the page of the player opens the stay to everyone */
    OPEN_STAY = 'IG_openStay',
    /** A player agrees to end the match, or changes its mind */
    FINISH = 'IG_finish',
    /** The meetings are over: a player discloses its journal, which opens its envelopes */
    DISCLOSE = 'IG_disclose',
    /** A player opens the draw of the first infected with the other ones */
    OPEN = 'IG_open',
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

/** The key a player shares with another one, told with its proof: it lets every page judge what this one masked with it */
export interface ProvenPairKey {
    pairKey: string;
    proof: EqualLogsProof;
}

/** The value of a dealer is not the one it committed to */
export interface DealComplaint extends ProvenPairKey {
    dealer: number;
}

/** An envelope of a closed room, by its rank, whose author gave the player a wrong key: its page followed the room no more */
export interface EnvelopeComplaint extends ProvenPairKey {
    stay: number;
    envelope: number;
}

export interface InfectionVerdictMessage extends GameRound {
    /** None when every value received is right */
    complaint: DealComplaint | null;
}

export interface InfectionRotateMessage extends GameRound {
    list: ReadonlyArray<ElGamalCipherTextHex>;
    proof: RotationProof;
}

/** The players are told by their index in the match */
export interface InfectionAskMessage extends GameRound {
    /** None to withdraw the request */
    to: number | null;
}

/** A contact is told by its rank among the ones asked in the match */
export interface InfectionContactMessage extends GameRound {
    contact: number;
}

export interface InfectionAcceptMessage extends InfectionContactMessage {
    seal: SealedEnvelope;
}

export interface InfectionConcludeMessage extends InfectionContactMessage {
    seal: SealedEnvelope;
    /** The new states, the one of the player asking first */
    states: readonly [ElGamalCipherTextHex, ElGamalCipherTextHex];
}

/** A stay in the check room is told by its rank in the match */
export interface InfectionBlindMessage extends GameRound {
    visit: number;
    blinded: string;
    proof: EqualLogsProof;
}

export interface InfectionShareMessage extends GameRound {
    visit: number;
    share: string;
    proof: EqualLogsProof;
}

export interface InfectionDiscloseMessage extends GameRound {
    journal: string;
    /** The keys of the envelopes it received: they open the ones of a player gone */
    keys: ReadonlyArray<string>;
    complaints: ReadonlyArray<EnvelopeComplaint>;
}

export interface InfectionRoomMessage extends GameRound {
    /** None for the hall */
    room: number | null;
}

export interface InfectionCloseMessage extends GameRound {
    /** The players in the room, as the page of the player sees them: another one entering meanwhile, it stays open */
    players: ReadonlyArray<number>;
}

/** A stay in a closed room is told by its rank in the match */
export interface InfectionSealedMessage extends GameRound {
    stay: number;
    seal: SealedEnvelope;
}

export interface InfectionPublishMessage extends InfectionSealedMessage {
    state: ElGamalCipherTextHex;
}

export interface InfectionVouchMessage extends GameRound {
    stay: number;
    /** The player whose device is right */
    player: number;
}

export interface InfectionOpenStayMessage extends GameRound {
    stay: number;
    /** The keys of the envelopes of the room, then the one of the device of the player */
    keys: ReadonlyArray<string>;
}

export interface InfectionOpenMessage extends GameRound {
    share: string;
    proof: EqualLogsProof;
}

export interface InfectionFinishMessage extends GameRound {
    agreed: boolean;
    /** The players away, as the page of the player sees them */
    away: ReadonlyArray<number>;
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

/** The messages of the match, once the first infected are drawn */
export interface InfectionMovePayloads {
    [IGGameSessionType.ASK]: InfectionAskMessage;
    [IGGameSessionType.REFUSE]: InfectionContactMessage;
    [IGGameSessionType.ACCEPT]: InfectionAcceptMessage;
    [IGGameSessionType.CONCLUDE]: InfectionConcludeMessage;
    [IGGameSessionType.CONFIRM]: InfectionContactMessage;
    [IGGameSessionType.HEAL]: GameRound;
    [IGGameSessionType.ENTER]: GameRound;
    [IGGameSessionType.BLIND]: InfectionBlindMessage;
    [IGGameSessionType.SHARE]: InfectionShareMessage;
    [IGGameSessionType.LEAVE]: GameRound;
    [IGGameSessionType.MOVE]: InfectionRoomMessage;
    [IGGameSessionType.CLOSE]: InfectionCloseMessage;
    [IGGameSessionType.SEALED]: InfectionSealedMessage;
    [IGGameSessionType.PUBLISH]: InfectionPublishMessage;
    [IGGameSessionType.VOUCH]: InfectionVouchMessage;
    [IGGameSessionType.OPEN_STAY]: InfectionOpenStayMessage;
    [IGGameSessionType.FINISH]: InfectionFinishMessage;
    [IGGameSessionType.DISCLOSE]: InfectionDiscloseMessage;
    [IGGameSessionType.OPEN]: InfectionOpenMessage;
}

export interface InfectionPayloads extends InfectionDrawPayloads, InfectionMovePayloads {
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

export type InfectionMoveMessage = {
    [Type in keyof InfectionMovePayloads]: AppMessage<Type, InfectionMovePayloads[Type]>;
}[keyof InfectionMovePayloads];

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
    [IGGameSessionType.ASK]: BlockChainName.INFECTION,
    [IGGameSessionType.REFUSE]: BlockChainName.INFECTION,
    [IGGameSessionType.ACCEPT]: BlockChainName.INFECTION,
    [IGGameSessionType.CONCLUDE]: BlockChainName.INFECTION,
    [IGGameSessionType.CONFIRM]: BlockChainName.INFECTION,
    [IGGameSessionType.HEAL]: BlockChainName.INFECTION,
    [IGGameSessionType.ENTER]: BlockChainName.INFECTION,
    [IGGameSessionType.BLIND]: BlockChainName.INFECTION,
    [IGGameSessionType.SHARE]: BlockChainName.INFECTION,
    [IGGameSessionType.LEAVE]: BlockChainName.INFECTION,
    [IGGameSessionType.MOVE]: BlockChainName.INFECTION,
    [IGGameSessionType.CLOSE]: BlockChainName.INFECTION,
    [IGGameSessionType.SEALED]: BlockChainName.INFECTION,
    [IGGameSessionType.PUBLISH]: BlockChainName.INFECTION,
    [IGGameSessionType.VOUCH]: BlockChainName.INFECTION,
    [IGGameSessionType.OPEN_STAY]: BlockChainName.INFECTION,
    [IGGameSessionType.FINISH]: BlockChainName.INFECTION,
    [IGGameSessionType.DISCLOSE]: BlockChainName.INFECTION,
    [IGGameSessionType.OPEN]: BlockChainName.INFECTION,
    [IGGameSessionType.TIMEOUT]: BlockChainName.INFECTION,
    [IGGameSessionType.REMATCH]: BlockChainName.INFECTION,
};
