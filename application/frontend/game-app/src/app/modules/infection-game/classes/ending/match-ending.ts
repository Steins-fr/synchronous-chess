import { CryptoHelper } from '@app/helpers/crypto.helper';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { MultiPowers } from '@app/modules/mental-poker/classes/fast-powers';
import { ProvenShare } from '@app/modules/mental-poker/classes/threshold-key';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { ContactLedger } from '../contacts/contact-ledger';
import { InfectionDraw } from '../draw/infection-draw';
import { EnvelopeComplaint, IGGameSessionType, InfectionDiscloseMessage } from '../game-sessions/infection-messages';
import { Audit, MatchAudit } from './audit';
import { KeyRing } from './key-ring';

/** The secret of the envelopes of a player, as its page derives it */
const JOURNAL: RegExp = /^[0-9a-f]{64}$/;

/**
 * The end of a match, alike on every page. The players disclose their journals first, which open every envelope, then a
 * majority of them decrypts the draw, a single cipher text hiding the rank of the real world: nobody changes what it
 * tells knowing the result. Every page checks the contacts then.
 */
export class MatchEnding {
    public readonly journals = new Map<number, string>();
    /** The messages they came in */
    public readonly messages = new Map<number, AppMessage>();
    public readonly ring = new KeyRing();
    /** The envelopes some players were given a wrong key of, as they tell them */
    public readonly complaints = new Map<number, ReadonlyArray<Partial<EnvelopeComplaint> | null>>();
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
    public async disclose(player: number, message: AppMessage<IGGameSessionType.DISCLOSE, InfectionDiscloseMessage>): Promise<boolean> {
        const { journal, keys, complaints }: InfectionDiscloseMessage = message.payload;
        if (typeof journal !== 'string' || !JOURNAL.test(journal) || await CryptoHelper.sha256(journal) !== this.draw.journals.get(player) || !KeyRing.areKeys(keys)
            || !Array.isArray(complaints)) {
            return false;
        }
        this.journals.set(player, journal);
        this.messages.set(player, message);
        this.complaints.set(player, complaints);
        await this.ring.add(keys);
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

    /** The rank of the real world, undefined until enough players opened it */
    public world(): number | undefined {
        if (this.shares.size < this.draw.thresholdKey.threshold) {
            return undefined;
        }
        // The rotations are proven: the draw holds a single world
        return this.draw.thresholdKey.decrypt(this.rank, this.shares, this.ledger.worlds.length - 1) as number;
    }

    /** @param world the rank of the real world */
    public audit(world: number): Promise<Audit> {
        return new MatchAudit(this.draw, this.ledger, this, world).run();
    }

    private get cipher(): ExponentialElGamal {
        return this.draw.options.cipher;
    }

    private context(player: number): string {
        return this.draw.context('open', player);
    }
}
