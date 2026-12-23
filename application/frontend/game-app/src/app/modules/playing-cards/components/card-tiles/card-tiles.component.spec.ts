import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CardRank, CardSuit } from '@app/modules/playing-cards/types/playing-card';
import { beforeEach, describe, expect, test } from 'vitest';
import { CardTilesComponent } from './card-tiles.component';

describe('CardTilesComponent', () => {
    let fixture: ComponentFixture<CardTilesComponent>;
    const tiles = (): HTMLElement[] => [...fixture.nativeElement.querySelectorAll('[role="img"]')];

    beforeEach(async () => {
        fixture = TestBed.createComponent(CardTilesComponent);
        fixture.componentRef.setInput('cards', [
            { id: 'one', card: { rank: CardRank.TEN, suit: CardSuit.HEARTS } },
            { id: 'two', card: { rank: CardRank.ACE, suit: CardSuit.SPADES } },
        ]);
        await fixture.whenStable();
    });

    test('should show each card by its rank, in the color of its suit, named for a screen reader', () => {
        // Then
        expect(tiles().map((tile: HTMLElement) => [tile.getAttribute('aria-label'), tile.textContent.trim()])).toEqual([['Ten of hearts', '10'], ['Ace of spades', 'A']]);
        expect(tiles().map((tile: HTMLElement) => tile.classList.contains('text-app-card-red'))).toEqual([true, false]);
        expect(tiles().some((tile: HTMLElement) => tile.classList.contains('outline-2'))).toBe(false);
    });

    test('should ring the cards highlighted', async () => {
        // When
        fixture.componentRef.setInput('highlighted', ['two']);
        await fixture.whenStable();

        // Then
        expect(tiles().map((tile: HTMLElement) => tile.classList.contains('outline-2'))).toEqual([false, true]);
    });
});
