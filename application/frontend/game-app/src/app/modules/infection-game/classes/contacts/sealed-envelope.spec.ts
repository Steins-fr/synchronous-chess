import { CryptoHelper } from '@app/helpers/crypto.helper';
import { describe, expect, test } from 'vitest';
import { EnvelopeRecipient, envelopeKey, isEnvelope, open, receivedKey, seal, SealedEnvelope } from './sealed-envelope';

const JOURNAL: string = 'ab'.repeat(32);
const BOB: EnvelopeRecipient = { player: 1, pairKey: 1234n };
const CAROL: EnvelopeRecipient = { player: 2, pairKey: 5678n };

describe('sealed envelopes', () => {
    const sealed = (text: string = 'hello'): Promise<SealedEnvelope> => seal(JOURNAL, 'context', 0, [BOB, CAROL], text);

    test('should open for each recipient, for its author, and nobody else', async () => {
        const envelope: SealedEnvelope = await sealed('héllo');

        expect(isEnvelope(envelope, 2)).toBe(true);
        expect(await open(await receivedKey('context', 0, BOB, 0, envelope), 'context', envelope)).toEqual('héllo');
        expect(await open(await receivedKey('context', 0, CAROL, 1, envelope), 'context', envelope)).toEqual('héllo');
        expect(await open(await envelopeKey(JOURNAL, 'context', envelope.nonce), 'context', envelope)).toEqual('héllo');
        // Another player, another slot, another author, another context
        expect(await open(await receivedKey('context', 0, { ...BOB, pairKey: 9n }, 0, envelope), 'context', envelope)).toBeUndefined();
        expect(await open(await receivedKey('context', 0, BOB, 1, envelope), 'context', envelope)).toBeUndefined();
        expect(await open(await receivedKey('context', 2, BOB, 0, envelope), 'context', envelope)).toBeUndefined();
        expect(await open(await receivedKey('elsewhere', 0, BOB, 0, envelope), 'elsewhere', envelope)).toBeUndefined();
        expect(await open(await envelopeKey(JOURNAL, 'context', envelope.nonce), 'elsewhere', envelope)).toBeUndefined();
    });

    test('should have a key of its own for each envelope', async () => {
        const [first, second] = [await sealed(), await sealed()];
        expect(first.tag).not.toEqual(second.tag);
        expect(first.data).not.toEqual(second.data);
    });

    test('should refuse a key which is not the one committed to, or a data changed', async () => {
        const envelope: SealedEnvelope = await sealed();
        const key: string = await envelopeKey(JOURNAL, 'context', envelope.nonce);

        expect(await open(key, 'context', { ...envelope, tag: await CryptoHelper.sha256('other') })).toBeUndefined();
        expect(await open(key, 'context', { ...envelope, data: CryptoHelper.toBase64(new Uint8Array(40)) })).toBeUndefined();
        expect(await open(key, 'context', { ...envelope, data: '!' })).toBeUndefined();
    });

    test('should tell the form of an envelope', async () => {
        const envelope: SealedEnvelope = await sealed();

        [
            undefined, null, 'envelope', {}, { ...envelope, nonce: 'zz' }, { ...envelope, nonce: 1 }, { ...envelope, tag: 'ab' }, { ...envelope, tag: 1 },
            { ...envelope, data: 1 }, { ...envelope, data: 'a'.repeat(4097) }, { ...envelope, keys: 'keys' }, { ...envelope, keys: [envelope.keys[0]] },
            { ...envelope, keys: [envelope.keys[0], 'ab'] }, { ...envelope, keys: [envelope.keys[0], 1] },
        ].forEach((value: unknown) => expect(isEnvelope(value, 2)).toBe(false));
    });
});
