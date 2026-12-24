import { SraGroup } from './sra-cipher';

/** The bits of an exponent read at once: a table holds 2^WINDOW - 1 powers for each window */
const WINDOW: number = 5;
const DIGITS: number = 1 << WINDOW;
const DIGIT_MASK: bigint = BigInt(DIGITS - 1);

/** The digits of an exponent, the least significant first */
function digitsOf(exponent: bigint): ReadonlyArray<number> {
    const digits: number[] = [];
    for (let rest = exponent; rest > 0n; rest >>= BigInt(WINDOW)) {
        digits.push(Number(rest & DIGIT_MASK));
    }
    return digits;
}

/** value^0 to value^(DIGITS - 1) */
function smallPowers(value: bigint, prime: bigint): ReadonlyArray<bigint> {
    const powers: bigint[] = [1n];
    for (let digit = 1; digit < DIGITS; digit++) {
        powers.push(powers[digit - 1] * value % prime);
    }
    return powers;
}

/**
 * The powers of a value of the group raised many times, the generator or a public key: a table computed once gives each
 * power with multiplications only, about 8 times faster than `modPow` on the 2048-bit group. The table takes a few
 * exponentiations to compute, and a few megabytes
 */
export class FixedBasePowers {
    /** For each digit of an exponent, the powers of the base it gives */
    private readonly table: ReadonlyArray<ReadonlyArray<bigint>>;

    /** @param base a square modulo the prime: its exponents count modulo the order of the group */
    public constructor(public readonly base: bigint, private readonly group: SraGroup) {
        const table: Array<ReadonlyArray<bigint>> = [];
        let value: bigint = base;
        for (let rest = group.order; rest > 0n; rest >>= BigInt(WINDOW)) {
            const powers: ReadonlyArray<bigint> = smallPowers(value, group.prime);
            table.push(powers);
            value = powers[DIGITS - 1] * value % group.prime;
        }
        this.table = table;
    }

    /** base^exponent, the exponent 0 or more */
    public power(exponent: bigint): bigint {
        return digitsOf(exponent % this.group.order)
            .reduce((result: bigint, digit: number, index: number) => digit === 0 ? result : result * this.table[index][digit] % this.group.prime, 1n);
    }
}

/**
 * The product of the powers of several values, whose squarings are shared (Straus): the values keep their tables from
 * a product to the next one, each one giving them other exponents
 */
export class MultiPowers {
    private readonly tables: ReadonlyArray<ReadonlyArray<bigint>>;

    public constructor(bases: ReadonlyArray<bigint>, private readonly prime: bigint) {
        this.tables = bases.map((base: bigint) => smallPowers(base, prime));
    }

    /** bases[0]^exponents[0] × bases[1]^exponents[1]..., an exponent for each value, 0 or more */
    public product(exponents: ReadonlyArray<bigint>): bigint {
        const digits: ReadonlyArray<ReadonlyArray<number>> = exponents.map((exponent: bigint) => digitsOf(exponent));
        const length: number = Math.max(0, ...digits.map(({ length: count }: ReadonlyArray<number>) => count));
        let result: bigint = 1n;

        for (let index = length - 1; index >= 0; index--) {
            for (let square = 0; square < WINDOW; square++) {
                result = result * result % this.prime;
            }
            for (const [base, table] of this.tables.entries()) {
                const digit: number = digits[base][index] ?? 0;
                if (digit !== 0) {
                    result = result * table[digit] % this.prime;
                }
            }
        }
        return result;
    }
}
