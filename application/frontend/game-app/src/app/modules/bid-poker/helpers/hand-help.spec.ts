import { suitedCards } from '@testing/playing-cards.helper';
import { translated } from '@testing/translatable-text.helper';
import { describe, expect, test } from 'vitest';
import { HandHelp, handHelp } from './hand-help';

describe('handHelp', () => {
    test.each([
        { cards: 'KS KH KD', text: '2 cards missing' },
        { cards: 'KS KH KD 2C', text: '1 card missing' },
    ])('should tell the cards $cards lack for a hand', ({ cards, text }) => {
        // When
        const help: HandHelp = handHelp(suitedCards(cards));

        // Then
        expect(help.best).toBeNull();
        expect(translated(help.text)).toEqual(text);
        expect(help.picked).toEqual([]);
    });

    test('should tell a hand of 5 cards, its cards needing no telling', () => {
        // When
        const help: HandHelp = handHelp(suitedCards('KS KH KD 2C 2S'));

        // Then
        expect(translated(help.text)).toEqual('Full house');
        expect(help.picked).toEqual([]);
    });

    test('should pick the best 5 cards out of more', () => {
        // When
        const help: HandHelp = handHelp(suitedCards('9S KH 2C KD KS 2S'));

        // Then
        expect(translated(help.text)).toEqual('Full house');
        expect(help.picked).toEqual(suitedCards('KS KH KD 2S 2C'));
    });
});
