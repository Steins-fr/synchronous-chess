import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, test } from 'vitest';
import { CoinStackComponent } from './coin-stack.component';

describe('CoinStackComponent', () => {
    test.each([
        { amount: 0, piles: [] },
        { amount: 3, piles: [3] },
        { amount: 5, piles: [5] },
        { amount: 6, piles: [5, 1] },
        { amount: 100, piles: [5, 4] },
        { amount: 300, piles: [5, 5, 5] },
        { amount: 2400, piles: [5, 5, 5] },
    ])('should draw $amount coins as piles of $piles', async ({ amount, piles }) => {
        // Given
        const fixture: ComponentFixture<CoinStackComponent> = TestBed.createComponent(CoinStackComponent);

        // When
        fixture.componentRef.setInput('amount', amount);
        await fixture.whenStable();

        // Then
        expect([...fixture.nativeElement.querySelectorAll('.pile')].map((pile: HTMLElement) => pile.children.length)).toEqual(piles);
        expect(fixture.nativeElement.getAttribute('aria-hidden')).toEqual('true');
    });
});
