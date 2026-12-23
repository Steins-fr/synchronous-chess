import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Sign } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { beforeEach, describe, expect, test } from 'vitest';
import { Apple } from '../../classes/rules/eden-rules';
import { EdenBasketComponent } from './eden-basket.component';

describe('EdenBasketComponent', () => {
    let fixture: ComponentFixture<EdenBasketComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string => host().querySelector(selector)?.textContent?.replaceAll(/\s+/g, ' ').trim() ?? '';
    const names = (): string[] => Array.from(host().querySelectorAll('li'), (apple: Element) => apple.textContent?.trim() ?? '');

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(EdenBasketComponent);
        await show({ apple: Apple.RED, players: 5 });
    });

    test('should show empty, its place kept for the apple of every player', () => {
        expect(host().id).toEqual('basket-red');
        expect(text('h3')).toEqual('Red0');
        expect(names()).toEqual([]);
        expect(host().querySelector('.badge')).toBeNull();
        expect(host().querySelector('ul')?.style.getPropertyValue('--players')).toEqual('5');
        expect(host().classList).not.toContain('opacity-85');
    });

    test('should name the players of its apples, the lone one ringed once it is counted', async () => {
        // When
        await show({ fallen: [{ player: 2, name: 'carol', lone: true }] });

        // Then
        expect(text('h3')).toEqual('Red1');
        expect(names()).toEqual(['carol']);
        expect(host().querySelector('.lone')).toBeNull();

        // When
        await show({ gain: { sign: Sign.MINUS, amount: 1000 } });

        // Then the amount alone shows, the whole one read aloud
        expect(host().querySelector('.lone')?.textContent?.trim()).toEqual('carol');
        expect([text('.badge-loss [aria-hidden]'), text('.badge-loss .sr-only')]).toEqual(['−1,000', '−1,000 million']);
    });

    test.each([
        [Sign.PLUS, 200, 'badge-win', '+200'],
        [Sign.ZERO, 0, 'badge-draw', '0'],
    ])('should tell the gain of its apples, %s, faded once the next round is voted', async (sign: Sign, amount: number, badge: string, shown: string) => {
        // When
        await show({ fallen: [{ player: 0, name: 'alice', lone: false }], gain: { sign, amount }, past: true });

        // Then
        expect(text(`.${ badge } [aria-hidden]`)).toEqual(shown);
        expect(host().querySelector('.lone')).toBeNull();
        expect(host().classList).toContain('opacity-85');
    });
});
