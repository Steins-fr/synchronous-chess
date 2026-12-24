import { afterEach, describe, expect, test, vi } from 'vitest';
import { Letter } from '../contacts/player-envelopes';
import { envelopeKey, seal, SealedEnvelope } from '../contacts/sealed-envelope';
import { KeyRing } from './key-ring';

const JOURNAL: string = 'a'.repeat(64);

describe('KeyRing', () => {
    async function letter(context: string): Promise<Letter> {
        return { context, author: 0, recipients: [1], envelope: await seal(JOURNAL, context, 0, [{ player: 1, pairKey: 7n }], `the text of ${ context }`) };
    }

    const keyOf = ({ context, envelope }: Letter): Promise<string> => envelopeKey(JOURNAL, context, envelope.nonce);

    afterEach(() => vi.restoreAllMocks());

    test('should open the envelopes whose keys it got, whatever their order', async () => {
        const [first, second, other] = [await letter('first'), await letter('second'), await letter('other')];
        const ring = new KeyRing();
        await ring.add([await keyOf(second), 'b'.repeat(64)]);
        await ring.add([await keyOf(first)]);

        expect([await ring.open(first), await ring.open(second), await ring.open(other)]).toEqual(['the text of first', 'the text of second', undefined]);
        expect([ring.keyOf(first), ring.keyOf(other)]).toEqual([await keyOf(first), undefined]);
    });

    test('should not open an envelope sealed for something else', async () => {
        const first: Letter = await letter('first');
        const ring = new KeyRing();
        await ring.add([await keyOf(first)]);
        const damaged: SealedEnvelope = { ...first.envelope, data: '' };
        expect([await ring.open({ ...first, context: 'second' }), await ring.open({ ...first, envelope: damaged })]).toEqual([undefined, undefined]);
    });

    test('should tell a list of keys from anything else', () => {
        expect([[], [JOURNAL]].map((keys: unknown) => KeyRing.areKeys(keys))).toEqual([true, true]);
        [null, JOURNAL, [1], ['key'], [JOURNAL.toUpperCase()], Array.from({ length: 4001 }, () => JOURNAL)]
            .forEach((keys: unknown) => expect(KeyRing.areKeys(keys)).toBe(false));
    });
});
