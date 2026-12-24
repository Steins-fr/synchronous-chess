import { CryptoHelper } from '@app/helpers/crypto.helper';
import { Letter } from '../contacts/player-envelopes';
import { open } from '../contacts/sealed-envelope';

const KEY: RegExp = /^[0-9a-f]{64}$/;
/** No player receives as many envelopes in a match, the ones of the closed rooms being limited: they travel in one message */
const MAX_KEYS: number = 4000;

/** The keys of some envelopes, disclosed by the players who received them, each one found by the tag of its envelope */
export class KeyRing {
    private readonly keys = new Map<string, string>();

    /** Whether a value received from a peer is a list of keys */
    public static areKeys(value: unknown): value is ReadonlyArray<string> {
        return Array.isArray(value) && value.length <= MAX_KEYS && value.every((key: unknown) => typeof key === 'string' && KEY.test(key));
    }

    public async add(keys: ReadonlyArray<string>): Promise<void> {
        for (const key of keys) {
            this.keys.set(await CryptoHelper.sha256(key), key);
        }
    }

    /** The key of an envelope, undefined when nobody gave it */
    public keyOf({ envelope }: Letter): string | undefined {
        return this.keys.get(envelope.tag);
    }

    /** The text of an envelope, undefined when nobody gave its key, or when the key does not open it */
    public async open(letter: Letter): Promise<string | undefined> {
        const key: string | undefined = this.keyOf(letter);
        return key === undefined ? undefined : open(key, letter.context, letter.envelope);
    }
}
