import { CryptoHelper } from '@app/helpers/crypto.helper';
import { DerivedSecrets } from '@app/modules/mental-poker/classes/derived-secrets';
import { ElGamalCipherText, ElGamalCipherTextHex, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { KeyDeal, thresholdOf } from '@app/modules/mental-poker/classes/threshold-key';

/** The rotation of the draw by a player */
export interface SecretRotation {
    readonly offset: number;
    readonly randomness: ReadonlyArray<bigint>;
}

/**
 * The secrets of the local player in a match, all from a seed kept in its tab: a page reloaded finds them again. They
 * serve a single match, whose seed is drawn for it
 */
export class InfectionSecrets {
    private readonly derived: DerivedSecrets;

    public constructor(private readonly cipher: ExponentialElGamal, seed: string) {
        this.derived = new DerivedSecrets(seed);
    }

    /** The secret of the key the player exchanges secrets with */
    public exchangeSecret(): Promise<bigint> {
        return this.derived.scalar('exchange', this.cipher.group.order);
    }

    /** What the messages of the player are sealed with */
    public journal(): Promise<string> {
        return this.derived.hex('journal');
    }

    /** What a veiled state is blinded with: another one for another state, which would tell the difference of both else */
    public async blinding(visit: number, veiled: ElGamalCipherText): Promise<bigint> {
        const digest: string = await CryptoHelper.sha256(ExponentialElGamal.toHex(veiled).join('|'));
        return this.derived.scalar(`blinding:${ visit }:${ digest }`, this.cipher.group.order);
    }

    /** The part of the key of the draw the player deals */
    public async deal(players: number): Promise<KeyDeal> {
        const coefficients: ReadonlyArray<bigint> = await Promise.all(Array.from({ length: thresholdOf(players) }, (_, power: number) =>
            this.derived.scalar(`deal:${ power }`, this.cipher.group.order)));
        return new KeyDeal(this.cipher, coefficients);
    }

    /** The rotation of a list, other secrets for another list */
    public async rotation(input: ReadonlyArray<ElGamalCipherText>): Promise<SecretRotation> {
        const digest: string = await CryptoHelper.sha256(input.map((cipherText: ElGamalCipherText): ElGamalCipherTextHex => ExponentialElGamal.toHex(cipherText)).join('|'));
        return {
            offset: Number(await this.derived.below(`offset:${ digest }`, BigInt(input.length))),
            randomness: await Promise.all(input.map((_, index: number) => this.derived.scalar(`rotation:${ digest }:${ index }`, this.cipher.group.order))),
        };
    }
}
