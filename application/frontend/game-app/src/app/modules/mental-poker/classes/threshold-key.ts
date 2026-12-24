import { DerivedSecrets } from './derived-secrets';
import { ElGamalCipherText, ExponentialElGamal } from './exponential-elgamal';
import { MultiPowers } from './fast-powers';
import { modInverse, modPow } from './sra-cipher';
import { EqualLogsProof, proveEqualLogs, verifyEqualLogs } from './zk-proofs';

/** The players needed to decrypt: a majority, so a match goes on once a few of them left, and no minority reads anything */
export function thresholdOf(players: number): number {
    return Math.floor(players / 2) + 1;
}

/** Where the polynomials give the share of a player: from 1, their value at 0 being the secret */
function pointOf(player: number): bigint {
    return BigInt(player) + 1n;
}

/** 1, point, point²... */
function powersOf(point: bigint, length: number): ReadonlyArray<bigint> {
    return Array.from({ length }, (_, power: number) => point ** BigInt(power));
}

/** A share of a decryption with the proof it is made with the share of the key of its player */
export interface ProvenShare {
    readonly share: bigint;
    readonly proof: EqualLogsProof;
}

/**
 * The part of the key a player draws, a polynomial whose value at 0 is its secret (Feldman): it gives each player a value
 * of it, and publishes the commitments of its coefficients, which let each one check the value received
 */
export class KeyDeal {
    /** g^coefficient, the one of the secret first */
    public readonly commitments: ReadonlyArray<bigint>;

    /** @param coefficients the secret first, as many as the players needed to decrypt */
    public constructor(private readonly cipher: ExponentialElGamal, private readonly coefficients: ReadonlyArray<bigint>) {
        this.commitments = coefficients.map((coefficient: bigint) => cipher.power(coefficient));
    }

    /** The value of the polynomial a player receives */
    public shareFor(player: number): bigint {
        const { order } = this.cipher.group;
        return powersOf(pointOf(player), this.coefficients.length)
            .reduce((sum: bigint, power: bigint, index: number) => (sum + power * this.coefficients[index]) % order, 0n);
    }

    /** The player knows its secret: a part made from the ones of the others would give it the key alone */
    public prove(context: string): Promise<EqualLogsProof> {
        return proveEqualLogs(this.cipher, context, [this.cipher.generator], [this.commitments[0]], this.coefficients[0]);
    }
}

/**
 * Whether a deal is one of a game of so many players, its secret proven known by its dealer. A longer or a shorter one
 * would give shares nobody could decrypt with, the players giving them taken for the cheats
 * @param commitments read with `parseValue`
 */
export async function verifyDeal(
    cipher: ExponentialElGamal, context: string, players: number, commitments: ReadonlyArray<bigint>, proof: unknown,
): Promise<boolean> {
    return commitments.length === thresholdOf(players) && await verifyEqualLogs(cipher, context, [cipher.generator], [commitments[0]], proof);
}

/** Whether the value a player received is the one of the polynomial committed to, its deal verified */
export function isDealtShare(cipher: ExponentialElGamal, commitments: ReadonlyArray<bigint>, player: number, share: bigint): boolean {
    return cipher.power(share) === new MultiPowers(commitments, cipher.group.prime).product(powersOf(pointOf(player), commitments.length));
}

/**
 * The mask of a value dealt from a player to another one, from the key both share, g^(e1 × e2): published on the chain,
 * the value is read by its recipient only. The recipient of a wrong one publishes the key shared, proven with
 * `proveEqualLogs`, for every page to judge its dealer. It shows the values dealt both ways with it: the deal starts
 * again with new keys, and this key hides nothing else
 * @param context unique to the value: the same mask would hide two values otherwise
 */
async function maskOf(cipher: ExponentialElGamal, pairKey: bigint, context: string): Promise<bigint> {
    return new DerivedSecrets(pairKey.toString(16)).below(context, cipher.group.order);
}

export async function maskShare(cipher: ExponentialElGamal, pairKey: bigint, context: string, share: bigint): Promise<bigint> {
    return (share + await maskOf(cipher, pairKey, context)) % cipher.group.order;
}

export async function unmaskShare(cipher: ExponentialElGamal, pairKey: bigint, context: string, masked: bigint): Promise<bigint> {
    const { order } = cipher.group;
    return (masked + order - await maskOf(cipher, pairKey, context)) % order;
}

/**
 * A key of the exponential ElGamal no one holds: each player has a share of it, and any `threshold` of them decrypt
 * together. The shares lie on the sum of the polynomials the players dealt, so nobody knows its value at 0, the key
 */
export class ThresholdKey {
    /** The public key: the product of the secrets committed to */
    public readonly key: bigint;
    public readonly threshold: number;
    /** The commitments to the sum of the polynomials */
    private readonly commitments: ReadonlyArray<bigint>;
    /** g^share of each player */
    private readonly publicShares: ReadonlyArray<bigint>;

    /**
     * @param deals the commitments of each player, in the order of the players, already verified
     * @throws Error when the length of one of them is not the threshold of these players
     */
    public constructor(private readonly cipher: ExponentialElGamal, deals: ReadonlyArray<ReadonlyArray<bigint>>) {
        this.threshold = thresholdOf(deals.length);
        if (deals.some((commitments: ReadonlyArray<bigint>) => commitments.length !== this.threshold)) {
            throw new Error(`A deal is not of ${ this.threshold } commitments`);
        }
        this.commitments = Array.from({ length: this.threshold }, (_, power: number) =>
            cipher.multiplyValues(deals.map((commitments: ReadonlyArray<bigint>) => commitments[power])));
        this.key = this.commitments[0];
        const powers = new MultiPowers(this.commitments, cipher.group.prime);
        this.publicShares = deals.map((_, player: number) => powers.product(powersOf(pointOf(player), this.threshold)));
    }

    /** The share of the key of a player: the sum of the values it received, its own included */
    public static secretShare(cipher: ExponentialElGamal, received: ReadonlyArray<bigint>): bigint {
        return received.reduce((sum: bigint, share: bigint) => (sum + share) % cipher.group.order, 0n);
    }

    /**
     * The share of a player of value^key, with its proof
     * @param value the first part of a cipher text, blinded or not
     */
    public async proveShare(context: string, value: bigint, player: number, secretShare: bigint): Promise<ProvenShare> {
        const share: bigint = modPow(value, secretShare, this.cipher.group.prime);
        const proof: EqualLogsProof = await proveEqualLogs(this.cipher, context, [this.cipher.generator, value], [this.publicShares[player], share], secretShare);
        return { share, proof };
    }

    /** @param share read with `parseValue`, as the value it is a share of when it comes from a player */
    public verifyShare(context: string, value: bigint, player: number, share: bigint, proof: unknown): Promise<boolean> {
        return verifyEqualLogs(this.cipher, context, [this.cipher.generator, value], [this.publicShares[player], share], proof);
    }

    /**
     * value^key, from the shares of its players, the first `threshold` ones used (Lagrange at 0, in the exponent)
     * @param shares by player, already verified: a wrong one gives another value
     * @throws Error when they are not enough
     */
    public combine(shares: ReadonlyMap<number, bigint>): bigint {
        const used: ReadonlyArray<[number, bigint]> = [...shares].slice(0, this.threshold);
        if (used.length < this.threshold) {
            throw new Error(`${ used.length } shares, ${ this.threshold } needed`);
        }
        const points: ReadonlyArray<bigint> = used.map(([player]: [number, bigint]) => pointOf(player));
        return new MultiPowers(used.map(([, share]: [number, bigint]) => share), this.cipher.group.prime)
            .product(points.map((point: bigint) => this.weightOf(point, points)));
    }

    /** The count of a cipher text decrypted before everyone from shares already verified, undefined above the greatest one */
    public decrypt(cipherText: ElGamalCipherText, shares: ReadonlyMap<number, bigint>, maxCount: number): number | undefined {
        const { prime } = this.cipher.group;
        return this.cipher.count(cipherText.c2 * modInverse(this.combine(shares), prime) % prime, maxCount);
    }

    /** The weight of the share at a point: the product of other / (other - point), modulo the order */
    private weightOf(point: bigint, points: ReadonlyArray<bigint>): bigint {
        const { order } = this.cipher.group;
        const others: ReadonlyArray<bigint> = points.filter((other: bigint) => other !== point);
        const numerator: bigint = others.reduce((product: bigint, other: bigint) => product * other, 1n);
        const denominator: bigint = others.reduce((product: bigint, other: bigint) => product * (other - point), 1n);
        // The denominator may be negative: modInverse takes it modulo the order
        return numerator * modInverse(denominator, order) % order;
    }
}
