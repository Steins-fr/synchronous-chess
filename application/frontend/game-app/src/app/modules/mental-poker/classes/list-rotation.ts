import { CryptoHelper } from '@app/helpers/crypto.helper';
import { ElGamalCipherText, ExponentialElGamal } from './exponential-elgamal';
import { FixedBasePowers, MultiPowers } from './fast-powers';
import { modInverse, parseHex } from './sra-cipher';

/** The bits of the weights and of the challenges: a false proof passes with a chance of about 1 in 2^128 */
const CHALLENGE_BITS: number = 128;
const CHALLENGES: bigint = 1n << BigInt(CHALLENGE_BITS);

/** A proof of a rotation: a challenge and a response for each offset, in hexadecimal */
export interface RotationProof {
    readonly challenges: ReadonlyArray<string>;
    readonly responses: ReadonlyArray<string>;
}

/** The first 128 bits of a digest */
async function shortHash(text: string): Promise<bigint> {
    return BigInt(`0x${ (await CryptoHelper.sha256(text)).slice(0, CHALLENGE_BITS / 4) }`);
}

function parseChallenge(hex: unknown): bigint | undefined {
    const challenge: bigint | undefined = parseHex(hex);
    return challenge !== undefined && challenge < CHALLENGES ? challenge : undefined;
}

/** The values of a list received from a peer, undefined when one of them is malformed or missing */
function parseAll(values: unknown, length: number, parse: (value: unknown) => bigint | undefined): ReadonlyArray<bigint> | undefined {
    if (!Array.isArray(values) || values.length !== length) {
        return undefined;
    }
    const parsed: Array<bigint | undefined> = values.map((value: unknown) => parse(value));
    return parsed.includes(undefined) ? undefined : parsed as ReadonlyArray<bigint>;
}

/**
 * A secret draw no player knows: a list of cipher texts, one of them hiding 1, the others 0, which each player in turn
 * rotates by an offset of its own and re-randomizes. The index of the 1 is then unknown as long as one of them keeps its
 * offset secret.
 *
 * Each rotation is proven at once: every page knows the list it starts from holds a single 1, so a player could give a new
 * list instead, whose 1 it placed itself, and no decryption would ever tell it from a rotation.
 *
 * The proof: the quotient of the output by the input rotated by d hides only 0 when d is the offset. Weighted by random
 * exponents then multiplied together, the quotients of the whole list give a single cipher text for each d, hiding 0
 * for the true one. The player proves one of them hides 0, without telling which (Cramer, Damgård and Schoenmakers).
 */
export class ListRotation {
    private readonly generator: FixedBasePowers;
    private readonly key: FixedBasePowers;

    /**
     * @param key the public key of the list
     * @param pause awaited between two steps of the computation, to yield to the browser: see `timeSlices`
     */
    public constructor(private readonly cipher: ExponentialElGamal, key: bigint, private readonly pause: () => Promise<void> = () => Promise.resolve()) {
        this.generator = new FixedBasePowers(cipher.generator, cipher.group);
        this.key = new FixedBasePowers(key, cipher.group);
    }

    /** The list the first player rotates, which every page makes alike: the 1 is the first one, not hidden yet */
    public static start(cipher: ExponentialElGamal, length: number): ReadonlyArray<ElGamalCipherText> {
        return Array.from({ length }, (_, index: number) => ({ c1: 1n, c2: index === 0 ? cipher.generator : 1n }));
    }

    /**
     * The list from the offset on, then its start, each cipher text under another randomness
     * @param randomness an exponent for each cipher text, never used for another list: the quotient of both outputs would
     * tell the offset. Derived from a seed, the label holds the digest of the input
     */
    public async rotate(input: ReadonlyArray<ElGamalCipherText>, offset: number, randomness: ReadonlyArray<bigint>): Promise<ReadonlyArray<ElGamalCipherText>> {
        const output: ElGamalCipherText[] = [];
        for (const [index, exponent] of randomness.entries()) {
            output.push(this.cipher.multiply(input[(index + offset) % input.length], this.zero(exponent)));
            await this.pause();
        }
        return output;
    }

    public async prove(
        context: string, input: ReadonlyArray<ElGamalCipherText>, output: ReadonlyArray<ElGamalCipherText>, offset: number, randomness: ReadonlyArray<bigint>,
    ): Promise<RotationProof> {
        const { order } = this.cipher.group;
        const statement: string = await this.statementOf(context, input, output);
        const weights: ReadonlyArray<bigint> = await this.weightsOf(statement, input.length);
        const quotients: ReadonlyArray<ElGamalCipherText> = await this.quotientsOf(input, output, weights);
        const nonce: bigint = this.cipher.randomScalar();

        // The other offsets are simulated, their challenges and responses drawn first
        const challenges: bigint[] = quotients.map(() => CryptoHelper.randomBigInt(CHALLENGES));
        const responses: bigint[] = quotients.map(() => this.cipher.randomScalar());
        const commitments: ElGamalCipherText[] = [];
        for (const [index, quotient] of quotients.entries()) {
            commitments.push(index === offset ? this.zero(nonce) : this.commitmentOf(quotient, challenges[index], responses[index]));
            await this.pause();
        }

        const others: bigint = challenges.reduce((sum: bigint, challenge: bigint, index: number) => index === offset ? sum : sum + challenge, 0n);
        const total: bigint = await this.challengeOf(statement, commitments);
        challenges[offset] = ((total - others) % CHALLENGES + CHALLENGES) % CHALLENGES;
        const secret: bigint = weights.reduce((sum: bigint, weight: bigint, index: number) => (sum + weight * randomness[index]) % order, 0n);
        responses[offset] = (nonce + challenges[offset] * secret) % order;

        return {
            challenges: challenges.map((challenge: bigint) => challenge.toString(16)),
            responses: responses.map((response: bigint) => response.toString(16)),
        };
    }

    /**
     * Whether the output is the input rotated and re-randomized
     * @param output its values read with `parseCipherText`: a value out of the squares is not refused here
     */
    public async verify(context: string, input: ReadonlyArray<ElGamalCipherText>, output: ReadonlyArray<ElGamalCipherText>, proof: unknown): Promise<boolean> {
        const { challenges, responses } = (proof ?? {}) as Partial<Record<keyof RotationProof, unknown>>;
        const challengeValues: ReadonlyArray<bigint> | undefined = parseAll(challenges, input.length, parseChallenge);
        const responseValues: ReadonlyArray<bigint> | undefined = parseAll(responses, input.length, (value: unknown) => this.cipher.parseScalar(value));
        if (output.length !== input.length || challengeValues === undefined || responseValues === undefined) {
            return false;
        }

        const statement: string = await this.statementOf(context, input, output);
        const quotients: ReadonlyArray<ElGamalCipherText> = await this.quotientsOf(input, output, await this.weightsOf(statement, input.length));
        const commitments: ElGamalCipherText[] = [];
        for (const [index, quotient] of quotients.entries()) {
            commitments.push(this.commitmentOf(quotient, challengeValues[index], responseValues[index]));
            await this.pause();
        }

        const sum: bigint = challengeValues.reduce((total: bigint, challenge: bigint) => total + challenge, 0n);
        return sum % CHALLENGES === await this.challengeOf(statement, commitments);
    }

    /** A cipher text hiding 0 */
    private zero(randomness: bigint): ElGamalCipherText {
        return { c1: this.generator.power(randomness), c2: this.key.power(randomness) };
    }

    /** The commitment a response gives back: (g^response, h^response) / quotient^challenge */
    private commitmentOf(quotient: ElGamalCipherText, challenge: bigint, response: bigint): ElGamalCipherText {
        const { prime } = this.cipher.group;
        const zero: ElGamalCipherText = this.zero(response);
        const divide = (value: bigint, divisor: bigint): bigint => value * modInverse(new MultiPowers([divisor], prime).product([challenge]), prime) % prime;
        return { c1: divide(zero.c1, quotient.c1), c2: divide(zero.c2, quotient.c2) };
    }

    /** For each offset, the product of the output / the input rotated by it, each one raised to its weight */
    private async quotientsOf(
        input: ReadonlyArray<ElGamalCipherText>, output: ReadonlyArray<ElGamalCipherText>, weights: ReadonlyArray<bigint>,
    ): Promise<ReadonlyArray<ElGamalCipherText>> {
        const { prime } = this.cipher.group;
        const parts: bigint[][] = [];
        for (const part of ['c1', 'c2'] as const) {
            const valuesOf = (list: ReadonlyArray<ElGamalCipherText>): MultiPowers =>
                new MultiPowers(list.map((cipherText: ElGamalCipherText) => cipherText[part]), prime);
            const weighted: bigint = valuesOf(output).product(weights);
            const inputs: MultiPowers = valuesOf(input);
            const quotients: bigint[] = [];
            for (let offset = 0; offset < input.length; offset++) {
                // The input at index + offset has the weight of the output at index
                const rotated: bigint = inputs.product(input.map((_, index: number) => weights[(index - offset + input.length) % input.length]));
                quotients.push(weighted * modInverse(rotated, prime) % prime);
                await this.pause();
            }
            parts.push(quotients);
        }
        return parts[0].map((c1: bigint, offset: number) => ({ c1, c2: parts[1][offset] }));
    }

    /** What the proof binds: the group, the key, the context and both lists */
    private statementOf(context: string, input: ReadonlyArray<ElGamalCipherText>, output: ReadonlyArray<ElGamalCipherText>): Promise<string> {
        const values: ReadonlyArray<bigint> = [
            this.cipher.group.prime, this.cipher.generator, this.key.base, ...[...input, ...output].flatMap(({ c1, c2 }: ElGamalCipherText) => [c1, c2]),
        ];
        return CryptoHelper.sha256([context, ...values.map((value: bigint) => value.toString(16))].join('|'));
    }

    /** The weights of the quotients, which the lists fix: chosen before them, a list could be made to cancel out */
    private weightsOf(statement: string, length: number): Promise<ReadonlyArray<bigint>> {
        return Promise.all(Array.from({ length }, (_, index: number) => shortHash(`${ statement }|weight|${ index }`)));
    }

    private challengeOf(statement: string, commitments: ReadonlyArray<ElGamalCipherText>): Promise<bigint> {
        return shortHash([statement, 'challenge', ...commitments.flatMap(({ c1, c2 }: ElGamalCipherText) => [c1.toString(16), c2.toString(16)])].join('|'));
    }
}
