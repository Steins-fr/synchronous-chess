import { CryptoHelper } from '@app/helpers/crypto.helper';
import { DerivedSecrets } from '@app/modules/mental-poker/classes/derived-secrets';

/** A message sealed for some players, as it travels on the chain before everyone: in hexadecimal, its data in base64 */
export interface SealedEnvelope {
    /** Drawn for the envelope: its key serves once */
    readonly nonce: string;
    /** The digest of the key: AES-GCM is not bound to its key, a text could open otherwise under another one */
    readonly tag: string;
    readonly data: string;
    /** The key, masked for each recipient */
    readonly keys: ReadonlyArray<string>;
}

/** A recipient, with the key it shares with the author */
export interface EnvelopeRecipient {
    readonly player: number;
    readonly pairKey: bigint;
}

/** The bytes of the initialization vector of AES-GCM */
const NONCE_BYTES: number = 12;
const NONCE: RegExp = /^[0-9a-f]{24}$/;
const KEY: RegExp = /^[0-9a-f]{64}$/;
/** An envelope holds the opening of a device, or a line of a talk: longer, no page of the game made it */
const MAX_DATA_LENGTH: number = 4096;

function utf8(text: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(text);
}

/** One key masked by another one, or unmasked, both of 256 bits */
function xor(first: string, second: string): string {
    return (BigInt(`0x${ first }`) ^ BigInt(`0x${ second }`)).toString(16).padStart(first.length, '0');
}

function aesKey(key: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', CryptoHelper.fromHex(key), 'AES-GCM', false, [usage]);
}

/** What the key of an envelope is masked with, for one of its recipients */
function maskOf(context: string, nonce: string, author: number, { player, pairKey }: EnvelopeRecipient): Promise<string> {
    return new DerivedSecrets(pairKey.toString(16)).hex([context, nonce, author, player].join('|'));
}

/** Whether a value received from a peer has the form of an envelope: what it holds is known by its recipients only */
export function isEnvelope(value: unknown, recipients: number): value is SealedEnvelope {
    const { nonce, tag, data, keys } = (value ?? {}) as Partial<Record<keyof SealedEnvelope, unknown>>;
    return typeof nonce === 'string' && NONCE.test(nonce) && typeof tag === 'string' && KEY.test(tag)
        && typeof data === 'string' && data.length <= MAX_DATA_LENGTH
        && Array.isArray(keys) && keys.length === recipients && keys.every((key: unknown) => typeof key === 'string' && KEY.test(key));
}

/**
 * Seals a text for some players. The key of an envelope derives from the journal of its author: the author reads its own
 * ones again after a reload, and every page does once the journals are disclosed, at the end of the match
 *
 * @param journal the secret of the author its messages are sealed with
 * @param context the match and the message: an envelope copied elsewhere does not open
 */
export async function seal(journal: string, context: string, author: number, recipients: ReadonlyArray<EnvelopeRecipient>, text: string): Promise<SealedEnvelope> {
    const nonce: string = CryptoHelper.randomHex(NONCE_BYTES);
    const key: string = await envelopeKey(journal, context, nonce);
    const data: ArrayBuffer = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: CryptoHelper.fromHex(nonce), additionalData: utf8(context) }, await aesKey(key, 'encrypt'), utf8(text),
    );
    return {
        nonce,
        tag: await CryptoHelper.sha256(key),
        data: CryptoHelper.toBase64(new Uint8Array(data)),
        keys: await Promise.all(recipients.map(async (recipient: EnvelopeRecipient) => xor(key, await maskOf(context, nonce, author, recipient)))),
    };
}

/** The key of an envelope, from the journal of its author */
export function envelopeKey(journal: string, context: string, nonce: string): Promise<string> {
    return new DerivedSecrets(journal).hex([context, nonce].join('|'));
}

/**
 * The key of an envelope, for one of its recipients
 * @param index the rank of the recipient among the ones of the envelope
 */
export async function receivedKey(context: string, author: number, recipient: EnvelopeRecipient, index: number, { nonce, keys }: SealedEnvelope): Promise<string> {
    return xor(keys[index], await maskOf(context, nonce, author, recipient));
}

/** Whether a key is the one the author of an envelope committed to */
export async function isKeyOf(key: string, { tag }: SealedEnvelope): Promise<boolean> {
    return await CryptoHelper.sha256(key) === tag;
}

/** The text of an envelope, undefined when the key is not the one its author committed to, or does not open it */
export async function open(key: string, context: string, envelope: SealedEnvelope): Promise<string | undefined> {
    const { nonce, data }: SealedEnvelope = envelope;
    if (!await isKeyOf(key, envelope)) {
        return undefined;
    }
    try {
        const text: ArrayBuffer = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: CryptoHelper.fromHex(nonce), additionalData: utf8(context) },
            await aesKey(key, 'decrypt'),
            CryptoHelper.fromBase64(data) as Uint8Array<ArrayBuffer>,
        );
        return new TextDecoder('utf-8', { fatal: true }).decode(text);
    } catch {
        return undefined;
    }
}
