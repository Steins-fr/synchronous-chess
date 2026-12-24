import { DrawPlayer, SealingKeys } from '../draw/draw-player';
import { ProvenPairKey } from '../game-sessions/infection-messages';
import { envelopeKey, isKeyOf, open, receivedKey, seal, SealedEnvelope } from './sealed-envelope';

/** An envelope on the chain, with what it was sealed for */
export interface Letter {
    readonly context: string;
    readonly author: number;
    /** The players who open it, in the order of its keys */
    readonly recipients: ReadonlyArray<number>;
    readonly envelope: SealedEnvelope;
}

/** The key of an envelope for one of its recipients, undefined when its author gave it a wrong one */
export async function recipientKey({ context, author, recipients, envelope }: Letter, player: number, pairKey: bigint): Promise<string | undefined> {
    const key: string = await receivedKey(context, author, { player, pairKey }, recipients.indexOf(player), envelope);
    return await isKeyOf(key, envelope) ? key : undefined;
}

/** The envelopes the local player seals, and the ones it opens. Undefined comes for everything once its secrets are lost */
export class PlayerEnvelopes {
    /** The keys received, by the tag of their envelope */
    private readonly received = new Map<string, string>();

    /** @param player the index of the local player */
    public constructor(private readonly drawPlayer: DrawPlayer, public readonly player: number) {}

    /** The page lost the secrets of its player */
    public get lost(): boolean {
        return this.drawPlayer.lost();
    }

    public async seal(context: string, recipients: ReadonlyArray<number>, text: string): Promise<SealedEnvelope | undefined> {
        const journal: string | undefined = await this.drawPlayer.journal();
        if (journal === undefined) {
            return undefined;
        }
        const keys: ReadonlyArray<{ readonly player: number; readonly pairKey: bigint }> = await Promise.all(recipients.map(async (player: number) =>
            ({ player, pairKey: (await this.drawPlayer.sealingKeys(player) as SealingKeys).pairKey })));
        return seal(journal, context, this.player, keys, text);
    }

    /** The text of an envelope the local player sealed, or received */
    public async open(letter: Letter): Promise<string | undefined> {
        const key: string | undefined = await this.keyOf(letter);
        return key === undefined ? undefined : open(key, letter.context, letter.envelope);
    }

    /** The key of an envelope the local player sealed, or received: undefined when its author gave a wrong one */
    public async keyOf(letter: Letter): Promise<string | undefined> {
        const { context, author, envelope }: Letter = letter;
        if (author === this.player) {
            const journal: string | undefined = await this.drawPlayer.journal();
            return journal === undefined ? undefined : envelopeKey(journal, context, envelope.nonce);
        }
        const keys: SealingKeys | undefined = await this.drawPlayer.sealingKeys(author);
        const key: string | undefined = keys && await recipientKey(letter, this.player, keys.pairKey);
        if (key !== undefined) {
            this.received.set(envelope.tag, key);
        }
        return key;
    }

    /** What proves to every page the author of an envelope gave the local player a wrong key */
    public proofAgainst(author: number): Promise<ProvenPairKey | undefined> {
        return this.drawPlayer.provenPairKey(author);
    }

    /** The keys of the envelopes it opened: disclosed in the end, they open the ones of a player gone */
    public receivedKeys(): ReadonlyArray<string> {
        return [...this.received.values()];
    }
}
