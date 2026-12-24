import { CryptoHelper } from '@app/helpers/crypto.helper';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { FixedBasePowers, MultiPowers } from '@app/modules/mental-poker/classes/fast-powers';
import { maxStateOf, WorldStates } from '../rules/worlds';

/** What a veiled state hides: the state in each world, which one is real staying unknown to its owner too */
export interface Opening {
    readonly states: WorldStates;
    /** The randomness of the cipher text, on 256 bits */
    readonly randomness: bigint;
    /** The vaccines its player used since its last contact, as it tells it: the veiled state does not hold them */
    readonly healings: number;
}

/**
 * An opening as it is sealed: a hexadecimal digit for each world, one for the healings, then the randomness, always as
 * long
 */
const RANDOMNESS_DIGITS: number = 64;
const SHIFT: RegExp = /^[+-][0-9a-f]{64}$/;

function hexOf(randomness: bigint): string {
    return randomness.toString(16).padStart(RANDOMNESS_DIGITS, '0');
}

/**
 * The states of the devices, veiled: the state of a player is a cipher text every page holds, made from the draw of the
 * first infected, ∏ E_w^f(w) × Enc(0), where f(w) is the state of the player in the world w. As E hides 1 for the real
 * world and 0 for the others, it hides the real state, which nobody knows, not even the player: its page knows f only.
 *
 * It binds its player: finding another f for the same cipher text takes every offset and randomness of the draw.
 */
export class Veils {
    private readonly first: MultiPowers;
    private readonly second: MultiPowers;
    private readonly generator: FixedBasePowers;
    private readonly key: FixedBasePowers;
    private readonly maxState: number;
    private readonly maxHealings: number;

    /**
     * @param draw a cipher text for each world, a single one hiding 1
     * @param key the key of the draw
     */
    public constructor(private readonly cipher: ExponentialElGamal, private readonly draw: ReadonlyArray<ElGamalCipherText>, key: bigint, players: number) {
        const { prime } = cipher.group;
        this.first = new MultiPowers(draw.map(({ c1 }: ElGamalCipherText) => c1), prime);
        this.second = new MultiPowers(draw.map(({ c2 }: ElGamalCipherText) => c2), prime);
        this.generator = new FixedBasePowers(cipher.generator, cipher.group);
        this.key = new FixedBasePowers(key, cipher.group);
        this.maxState = maxStateOf(players);
        this.maxHealings = players - 1;
    }

    /** A new randomness: a state veiled twice with the same one would tell what changed */
    public static randomness(): bigint {
        return BigInt(`0x${ CryptoHelper.randomHex(RANDOMNESS_DIGITS / 2) }`);
    }

    /** From a randomness to another one: what veils a state again, telling nothing of it */
    public static shift(from: bigint, to: bigint): string {
        return to < from ? `-${ hexOf(from - to) }` : `+${ hexOf(to - from) }`;
    }

    /** The randomness of a state veiled again */
    public static shifted(randomness: bigint, shift: string): bigint {
        const difference: bigint = BigInt(`0x${ shift.slice(1) }`);
        return shift.startsWith('-') ? randomness - difference : randomness + difference;
    }

    public veil({ states, randomness }: Pick<Opening, 'states' | 'randomness'>): ElGamalCipherText {
        const { prime } = this.cipher.group;
        const exponents: ReadonlyArray<bigint> = states.map(BigInt);
        return {
            c1: this.first.product(exponents) * this.generator.power(randomness) % prime,
            c2: this.second.product(exponents) * this.key.power(randomness) % prime,
        };
    }

    public isOpening(veiled: ElGamalCipherText, opening: Opening): boolean {
        const { c1, c2 }: ElGamalCipherText = this.veil(opening);
        return c1 === veiled.c1 && c2 === veiled.c2;
    }

    /** Whether a veiled state is another one veiled again: both hide the same state */
    public isShifted(former: ElGamalCipherText, state: ElGamalCipherText, shift: string | undefined): boolean {
        if (shift === undefined || !SHIFT.test(shift)) {
            return false;
        }
        const { prime } = this.cipher.group;
        const [from, to]: ReadonlyArray<ElGamalCipherText> = shift.startsWith('-') ? [state, former] : [former, state];
        const randomness: bigint = Veils.shifted(0n, `+${ shift.slice(1) }`);
        return from.c1 * this.generator.power(randomness) % prime === to.c1 && from.c2 * this.key.power(randomness) % prime === to.c2;
    }

    public write({ states, randomness, healings }: Opening): string {
        return [...states, healings].map((digit: number) => digit.toString(16)).join('') + hexOf(randomness);
    }

    /** An opening received from a player, undefined when it is not of the form expected, or holds a state no device reaches */
    public read(text: unknown): Opening | undefined {
        const worlds: number = this.draw.length;
        if (typeof text !== 'string' || text.length !== worlds + 1 + RANDOMNESS_DIGITS || !/^[0-9a-f]+$/.test(text)) {
            return undefined;
        }
        const states: WorldStates = Array.from(text.slice(0, worlds), (digit: string) => Number.parseInt(digit, 16));
        const healings: number = Number.parseInt(text[worlds], 16);
        return states.some((state: number) => state > this.maxState) || healings > this.maxHealings
            ? undefined
            : { states, healings, randomness: BigInt(`0x${ text.slice(worlds + 1) }`) };
    }
}
