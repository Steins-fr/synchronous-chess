import { CryptoHelper } from '@app/helpers/crypto.helper';

/** The bits of a digest of SHA-256 */
const DIGEST_BITS: number = 256;
/** The bits drawn beyond the ones of the bound: the remainder is then as good as uniform */
const EXTRA_BITS: number = 128;

/**
 * The secrets of a player in a game, all derived from a single seed (HMAC-SHA-256), kept in its tab: a page reloaded
 * makes the same steps again. Two labels give unrelated secrets. A step made from what the others sent has the digest of
 * it in its label: the same secrets used for two inputs would give themselves away
 */
export class DerivedSecrets {
    private key?: Promise<CryptoKey>;

    /** @param seed random bytes, in hexadecimal */
    public constructor(private readonly seed: string) {
    }

    public static drawSeed(): string {
        return CryptoHelper.randomHex(DIGEST_BITS / 8);
    }

    /** 256 bits, in hexadecimal */
    public async hex(label: string): Promise<string> {
        this.key ??= crypto.subtle.importKey('raw', new TextEncoder().encode(this.seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        return CryptoHelper.toHex(new Uint8Array(await crypto.subtle.sign('HMAC', await this.key, new TextEncoder().encode(label))));
    }

    /** An integer from 0 to an excluded bound */
    public async below(label: string, bound: bigint): Promise<bigint> {
        const blocks: number = Math.ceil((bound.toString(2).length + EXTRA_BITS) / DIGEST_BITS);
        const digests: ReadonlyArray<string> = await Promise.all(Array.from({ length: blocks }, (_, index: number) => this.hex(`${ label }#${ index }`)));
        return BigInt(`0x${ digests.join('') }`) % bound;
    }

    /** A secret exponent, from 1 to order - 1 */
    public async scalar(label: string, order: bigint): Promise<bigint> {
        return await this.below(label, order - 1n) + 1n;
    }
}
