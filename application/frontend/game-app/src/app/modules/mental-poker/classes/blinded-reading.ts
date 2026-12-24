import { ElGamalCipherText, ExponentialElGamal } from './exponential-elgamal';
import { jacobi, modInverse, modPow } from './sra-cipher';
import { ThresholdKey } from './threshold-key';
import { EqualLogsProof, proveEqualLogs, verifyEqualLogs } from './zk-proofs';

/**
 * A cipher text read by a single player, with the help of the others: it publishes the first part blinded, c1 × g^t, the
 * others give their shares of the blinded one, before everyone, and only the player, knowing t, removes the blinding.
 *
 * - The proof of t is checked **before** giving a share: a value made from the cipher text of another player, or from a
 *   former blinding, would make the shares decrypt what the player may not read. The context of the proof names the
 *   reader and the reading: the proof binds it to the cipher text and to the blinded value.
 * - A t is never used twice: the quotient of both readings would tell everyone the difference of their counts.
 */
export interface Blinding {
    /** c1 × g^t */
    readonly blinded: bigint;
    readonly proof: EqualLogsProof;
}

/** blinded / c1 */
function blindingFactor(cipher: ExponentialElGamal, cipherText: ElGamalCipherText, blinded: bigint): bigint {
    const { prime } = cipher.group;
    return blinded * modInverse(cipherText.c1, prime) % prime;
}

/** What a proof binds: copied for another cipher text, whose reader does not know t, it proves nothing */
function contextOf(context: string, { c1, c2 }: ElGamalCipherText, blinded: bigint): string {
    return [context, ...[c1, c2, blinded].map((value: bigint) => value.toString(16))].join('|');
}

/**
 * @param context the game, the reader and the reading
 * @param secret t, from 1 to q - 1
 */
export async function blind(cipher: ExponentialElGamal, context: string, cipherText: ElGamalCipherText, secret: bigint): Promise<Blinding> {
    const factor: bigint = cipher.power(secret);
    const blinded: bigint = cipherText.c1 * factor % cipher.group.prime;
    return { blinded, proof: await proveEqualLogs(cipher, contextOf(context, cipherText, blinded), [cipher.generator], [factor], secret) };
}

/**
 * Whether a value is the cipher text blinded by its player, who knows t: not blinded at all, it is refused. So is a value
 * that is not a square, whose shares would tell a bit of the share of the key of each player
 */
export async function verifyBlinding(cipher: ExponentialElGamal, context: string, cipherText: ElGamalCipherText, blinded: bigint, proof: unknown): Promise<boolean> {
    if (jacobi(blinded, cipher.group.prime) !== 1) {
        return false;
    }
    const factor: bigint = blindingFactor(cipher, cipherText, blinded);
    return factor !== 1n && await verifyEqualLogs(cipher, contextOf(context, cipherText, blinded), [cipher.generator], [factor], proof);
}

/**
 * The count of the cipher text, for the player who blinded it
 * @param secret t
 * @param shares the shares of the blinded value, by player, already verified, the one of the reader included
 */
export function readBlinded(
    cipher: ExponentialElGamal, key: ThresholdKey, cipherText: ElGamalCipherText, secret: bigint, shares: ReadonlyMap<number, bigint>, maxCount: number,
): number | undefined {
    const { prime } = cipher.group;
    // blinded^x = c1^x × h^t: c2 × h^t / blinded^x = g^m
    const masked: bigint = cipherText.c2 * modPow(key.key, secret, prime) % prime;
    return cipher.count(masked * modInverse(key.combine(shares), prime) % prime, maxCount);
}
