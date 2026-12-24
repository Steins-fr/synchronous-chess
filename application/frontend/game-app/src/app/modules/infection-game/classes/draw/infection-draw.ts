import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { ListRotation } from '@app/modules/mental-poker/classes/list-rotation';
import { modPow } from '@app/modules/mental-poker/classes/sra-cipher';
import { isDealtShare, ThresholdKey, thresholdOf, unmaskShare, verifyDeal } from '@app/modules/mental-poker/classes/threshold-key';
import { verifyEqualLogs } from '@app/modules/mental-poker/classes/zk-proofs';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import {
    DealComplaint, IGGameSessionType, InfectionDealMessage, InfectionDrawMessage, InfectionKeyMessage, InfectionRotateMessage, InfectionVerdictMessage,
    ProvenPairKey,
} from '../game-sessions/infection-messages';

export enum DrawStep {
    /** Each player gives a key, to exchange secrets with the other ones */
    KEYS = 0,
    /** Each player deals a part of the key of the draw */
    DEALS = 1,
    /** Each player checks the values it was dealt */
    VERDICTS = 2,
    /** The players rotate the draw in turn, a step each */
    ROTATIONS = 3,
}

/** The message of a player who did not follow the protocol: the draw starts again without it */
export interface DrawFault {
    readonly message: AppMessage;
    readonly reason: CheatReason;
}

export interface InfectionDrawOptions {
    /** Unique to the match and to its attempt: no proof of another one is a proof of this one */
    readonly id: string;
    /** The number of players */
    readonly players: number;
    /** The possible draws of the first infected */
    readonly worlds: number;
    readonly cipher: ExponentialElGamal;
    /** Awaited between two steps of a computation, to yield to the browser */
    readonly pause: () => Promise<void>;
}

/** What a player was dealt by another one, as the chain holds it */
interface Deal {
    readonly message: AppMessage;
    readonly commitments: ReadonlyArray<bigint>;
    readonly shares: ReadonlyArray<bigint | null>;
}

const SHA256: RegExp = /^[0-9a-f]{64}$/;

/** The values of an array received from a peer, undefined when one of them is not of the form expected */
function parseEach<T>(values: unknown, length: number, parse: (value: unknown, index: number) => T | undefined): ReadonlyArray<T> | undefined {
    if (!Array.isArray(values) || values.length !== length) {
        return undefined;
    }
    const parsed: Array<T | undefined> = values.map((value: unknown, index: number) => parse(value, index));
    return parsed.includes(undefined) ? undefined : parsed as ReadonlyArray<T>;
}

/**
 * The draw of the first infected, as every page follows it on the chain: nobody knows its result, the players included.
 *
 * The players make a key together, a majority of them decrypting (`ThresholdKey`): each one deals a part of it, and
 * gives each other player its value of it, masked with a key only both know. Then a list of cipher texts, a single one of
 * them hiding 1, is rotated by as many players as it takes to decrypt it: the draw is the place of the 1. It is unknown as
 * long as one of them keeps its offset secret, and enough players to read them all could decrypt the list anyway.
 *
 * Every message carries its proof, checked by every page before the next one applies. The first message not following the
 * protocol names its player, and the draw starts again without it, with new keys.
 */
export class InfectionDraw {
    /** The keys the players exchange secrets with, by player */
    public readonly keys = new Map<number, bigint>();
    /** The digests of their journals, by player */
    public readonly journals = new Map<number, string>();
    private readonly deals = new Map<number, Deal>();
    private readonly accepted = new Set<number>();
    private rotated: number = 0;
    private _list: ReadonlyArray<ElGamalCipherText>;
    private _thresholdKey?: ThresholdKey;
    private _rotation?: ListRotation;

    public constructor(public readonly options: InfectionDrawOptions) {
        this._list = ListRotation.start(options.cipher, options.worlds);
    }

    /** The step in progress, a rotation each one */
    public get step(): number {
        if (this.keys.size < this.options.players) {
            return DrawStep.KEYS;
        }
        if (this.deals.size < this.options.players) {
            return DrawStep.DEALS;
        }
        return this.accepted.size < this.options.players ? DrawStep.VERDICTS : DrawStep.ROTATIONS + this.rotated;
    }

    /** The first infected are drawn */
    public get done(): boolean {
        return this.rotated === thresholdOf(this.options.players);
    }

    /** The players the step waits for */
    public get waitingFor(): ReadonlyArray<number> {
        const missing = (given: { has(player: number): boolean }): ReadonlyArray<number> =>
            Array.from({ length: this.options.players }, (_, player: number) => player).filter((player: number) => !given.has(player));

        switch (this.step) {
            case DrawStep.KEYS:
                return missing(this.keys);
            case DrawStep.DEALS:
                return missing(this.deals);
            case DrawStep.VERDICTS:
                return missing(this.accepted);
            default:
                return this.done ? [] : [this.rotated];
        }
    }

    /** The draw as rotated so far: once done, a cipher text for each world, 1 in the real one */
    public get list(): ReadonlyArray<ElGamalCipherText> {
        return this._list;
    }

    /** The key of the draw, once every player dealt its part */
    public get thresholdKey(): ThresholdKey {
        this._thresholdKey ??= new ThresholdKey(this.options.cipher, this.everyDeal().map(({ commitments }: Deal) => commitments));
        return this._thresholdKey;
    }

    public get rotation(): ListRotation {
        this._rotation ??= new ListRotation(this.options.cipher, this.thresholdKey.key, this.options.pause);
        return this._rotation;
    }

    /** What a proof, or a mask, is made for */
    public context(...parts: ReadonlyArray<string | number>): string {
        return [this.options.id, ...parts].join('|');
    }

    /**
     * The value a player was dealt, unmasked with the key it shares with the dealer, undefined when it is not the one the
     * dealer committed to
     */
    public async dealtShare(dealer: number, player: number, pairKey: bigint): Promise<bigint | undefined> {
        const { cipher } = this.options;
        const { commitments, shares }: Deal = this.deals.get(dealer) as Deal;
        const share: bigint = await unmaskShare(cipher, pairKey, this.context('share', dealer, player), shares[player] as bigint);
        return isDealtShare(cipher, commitments, player, share) ? share : undefined;
    }

    /** The key a player shares with another one, as it tells it: undefined when it does not prove it */
    public async provenPairKey(player: number, other: number, told: Partial<ProvenPairKey> | undefined): Promise<bigint | undefined> {
        const { cipher } = this.options;
        const pairKey: bigint | undefined = cipher.parseValue(told?.pairKey);
        const isProven: boolean = pairKey !== undefined && await verifyEqualLogs(cipher, this.context('verdict', player, other),
            [cipher.generator, this.keys.get(other) as bigint], [this.keys.get(player) as bigint, pairKey], told?.proof);
        return isProven ? pairKey : undefined;
    }

    /**
     * Applies a message of a player of the match, in the order of the chain. One out of its step, or sent again, is ignored
     *
     * @returns the fault of a player, none most of the time
     */
    public async apply(player: number, message: InfectionDrawMessage): Promise<DrawFault | Applied> {
        if (!this.waitingFor.includes(player) || this.typeOfStep() !== message.type) {
            return Applied.IGNORED;
        }

        switch (message.type) {
            case IGGameSessionType.KEY:
                return await this.onKey(player, message.payload) ? Applied.APPLIED : { message, reason: CheatReason.INVALID_LOAD };
            case IGGameSessionType.DEAL:
                return await this.onDeal(player, message) ? Applied.APPLIED : { message, reason: CheatReason.INVALID_LOAD };
            case IGGameSessionType.VERDICT:
                return this.onVerdict(player, message);
            case IGGameSessionType.ROTATE:
                return await this.onRotate(player, message.payload) ? Applied.APPLIED : { message, reason: CheatReason.INVALID_SPIN };
        }
    }

    private typeOfStep(): IGGameSessionType {
        switch (this.step) {
            case DrawStep.KEYS:
                return IGGameSessionType.KEY;
            case DrawStep.DEALS:
                return IGGameSessionType.DEAL;
            case DrawStep.VERDICTS:
                return IGGameSessionType.VERDICT;
            default:
                return IGGameSessionType.ROTATE;
        }
    }

    private everyDeal(): ReadonlyArray<Deal> {
        return Array.from({ length: this.options.players }, (_, dealer: number) => this.deals.get(dealer) as Deal);
    }

    private async onKey(player: number, payload: InfectionKeyMessage): Promise<boolean> {
        const { cipher } = this.options;
        const key: bigint | undefined = cipher.parseValue(payload.key);

        if (key === undefined || typeof payload.journal !== 'string' || !SHA256.test(payload.journal)
            || !await verifyEqualLogs(cipher, this.context('key', player), [cipher.generator], [key], payload.proof)) {
            return false;
        }
        this.keys.set(player, key);
        this.journals.set(player, payload.journal);
        return true;
    }

    private async onDeal(player: number, message: AppMessage<IGGameSessionType.DEAL, InfectionDealMessage>): Promise<boolean> {
        const { cipher, players } = this.options;
        const { commitments: received, shares: masked, proof } = message.payload;
        const commitments: ReadonlyArray<bigint> | undefined = parseEach(received, thresholdOf(players), (value: unknown) => cipher.parseValue(value));
        const shares: ReadonlyArray<bigint | null> | undefined = parseEach(masked, players, (value: unknown, recipient: number) =>
            recipient === player ? null : cipher.parseScalar(value));

        if (commitments === undefined || shares === undefined || !await verifyDeal(cipher, this.context('deal', player), players, commitments, proof)) {
            return false;
        }
        this.deals.set(player, { message, commitments, shares });
        return true;
    }

    private async onVerdict(player: number, message: AppMessage<IGGameSessionType.VERDICT, InfectionVerdictMessage>): Promise<DrawFault | Applied> {
        const { complaint } = message.payload;

        if (complaint === null) {
            this.accepted.add(player);
            return Applied.APPLIED;
        }
        // A complaint names a faulty player for sure: the dealer, or the player complaining
        return await this.isFounded(player, complaint)
            ? { message: (this.deals.get(complaint.dealer) as Deal).message, reason: CheatReason.INVALID_SHARE }
            : { message, reason: CheatReason.INVALID_SHARE };
    }

    private async isFounded(player: number, complaint: Partial<DealComplaint> | undefined): Promise<boolean> {
        const dealer: number = complaint?.dealer ?? player;
        if (dealer === player || !this.deals.has(dealer)) {
            return false;
        }
        const pairKey: bigint | undefined = await this.provenPairKey(player, dealer, complaint);
        return pairKey !== undefined && await this.dealtShare(dealer, player, pairKey) === undefined;
    }

    private async onRotate(player: number, { list: received, proof }: InfectionRotateMessage): Promise<boolean> {
        const { cipher, worlds } = this.options;
        const list: ReadonlyArray<ElGamalCipherText> | undefined = parseEach(received, worlds, (value: unknown) => cipher.parseCipherText(value));

        if (list === undefined || !await this.rotation.verify(this.context('rotation', player), this._list, list, proof)) {
            return false;
        }
        this._list = list;
        this.rotated++;
        return true;
    }
}

/** The key two players share, from the secret of one and the key of the other: g^(e1 × e2) */
export function pairKeyOf(cipher: ExponentialElGamal, secret: bigint, otherKey: bigint): bigint {
    return modPow(otherKey, secret, cipher.group.prime);
}
