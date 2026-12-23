import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { ContrabandMoneyComponent } from './contraband-money.component';

describe('ContrabandMoneyComponent', () => {
    let fixture: ComponentFixture<ContrabandMoneyComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const piles = (): string[] => Array.from(host().querySelectorAll<HTMLElement>('.pile'), (pile: HTMLElement) => pile.dataset['bundles'] as string);

    beforeEach(() => {
        fixture = TestBed.createComponent(ContrabandMoneyComponent);
    });

    test.each([
        { amount: 0, bundles: [], loose: 0 },
        { amount: 0.5, bundles: [], loose: 1 },
        { amount: 40, bundles: ['4'], loose: 0 },
        { amount: 100, bundles: ['5', '5'], loose: 0 },
        { amount: 245, bundles: ['5', '5', '5', '5', '4'], loose: 1 },
    ])('should pile the banknotes of $amount million', async ({ amount, bundles, loose }) => {
        // When
        fixture.componentRef.setInput('amount', amount);
        await fixture.whenStable();

        // Then
        expect(host().getAttribute('aria-hidden')).toEqual('true');
        expect(piles()).toEqual(bundles);
        expect(host().querySelectorAll('.banknote-loose')).toHaveLength(loose);
        expect(host().querySelector('.ingot')).toBeNull();
    });

    test('should show a gold bar rather than banknotes', async () => {
        // When
        fixture.componentRef.setInput('amount', 100);
        fixture.componentRef.setInput('gold', true);
        await fixture.whenStable();

        // Then
        expect(host().querySelector('.ingot')?.classList).toContain('ingot-gold');
        expect(piles()).toEqual([]);
    });
});
