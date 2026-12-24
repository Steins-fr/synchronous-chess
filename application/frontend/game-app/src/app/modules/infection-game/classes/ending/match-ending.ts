import { CryptoHelper } from '@app/helpers/crypto.helper';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { MultiPowers } from '@app/modules/mental-poker/classes/fast-powers';
import { ProvenShare } from '@app/modules/mental-poker/classes/threshold-key';
import { ContactLedger } from '../contacts/contact-ledger';
import { InfectionDraw } from '../draw/infection-draw';
import { World } from '../rules/worlds';
import { Audit, ContactAudit, Disclosure } from './audit';

const KEY: RegExp = /^[0-9a-f]{64}$/;

/**
 * The end of a match, alike on every page. The players disclose their journals first, which open every envelope, then a
 * majority of them decrypts the draw, a single cipher text hiding the rank of the real world: nobody changes what it
 * tells knowing the result. Every page checks the contacts then.
 */
export class MatchEnding {
    private readonly disclosures = new Map<number, Disclosure>();
    private readonly shares = new Map<number, bigint>();
    /** ∏ E_w^w: the rank of the only world whose cipher text hides 1 */
    private readonly rank: ElGamalCipherText;

    public constructor(private readonly draw: InfectionDraw, private readonly ledger: ContactLedger) {
        const { prime } = this.cipher.group;
        const ranks: ReadonlyArray<bigint> = draw.list.map((_, world: number) => BigInt(world));
        this.rank = {
            c1: new MultiPowers(draw.list.map(({ c1 }: ElGamalCipherText) => c1), prime).product(ranks),
            c2: new MultiPowers(draw.list.map(({ c2 }: ElGamalCipherText) => c2), prime).product(ranks),
        };
    }

    /** @returns whether the journal is the one the player committed to before the match */
    public async disclose(player: number, journal: unknown, keys: unknown): Promise<boolean> {
        if (typeof journal !== 'string' || await CryptoHelper.sha256(journal) !== this.draw.journals.get(player) || !Array.isArray(keys) || keys.length > this.ledger.made.length
            || !keys.every((entry: unknown) => Array.isArray(entry) && typeof entry[1] === 'string' && KEY.test(entry[1]))) {
            return false;
        }
        this.disclosures.set(player, { journal, keys: new Map(keys as ReadonlyArray<readonly [number, string]>) });
        return true;
    }

    /** @returns whether the share is made with the share of the key of the player */
    public async open(player: number, value: unknown, proof: unknown): Promise<boolean> {
        const share: bigint | undefined = this.cipher.parseValue(value);
        if (share === undefined || !await this.draw.thresholdKey.verifyShare(this.context(player), this.rank.c1, player, share, proof)) {
            return false;
        }
        this.shares.set(player, share);
        return true;
    }

    /** The share of the local player, made with its share of the key */
    public shareOf(player: number, keyShare: bigint): Promise<ProvenShare> {
        return this.draw.thresholdKey.proveShare(this.context(player), this.rank.c1, player, keyShare);
    }

    /** The real world, undefined until enough players opened it */
    public world(): World | undefined {
        if (this.shares.size < this.draw.thresholdKey.threshold) {
            return undefined;
        }
        // The rotations are proven: the draw holds a single world
        return this.ledger.worlds[this.draw.thresholdKey.decrypt(this.rank, this.shares, this.ledger.worlds.length - 1) as number];
    }

    public audit(): Promise<Audit> {
        return new ContactAudit(this.draw, this.ledger, this.disclosures).run();
    }

    private get cipher(): ExponentialElGamal {
        return this.draw.options.cipher;
    }

    private context(player: number): string {
        return this.draw.context('open', player);
    }
}
