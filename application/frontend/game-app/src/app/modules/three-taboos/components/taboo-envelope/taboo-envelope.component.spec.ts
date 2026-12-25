import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { SlipView } from '../../helpers/turn-view';
import { TabooEnvelopeComponent } from './taboo-envelope.component';

describe('TabooEnvelopeComponent', () => {
    let fixture: ComponentFixture<TabooEnvelopeComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const announced = (): string | undefined => host().querySelector('[aria-live="polite"] .sr-only')?.textContent;

    async function show(slip: SlipView | null): Promise<void> {
        fixture.componentRef.setInput('slip', slip);
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(TabooEnvelopeComponent);
        await fixture.whenStable();
    });

    test('should be sealed, its slip bare', () => {
        expect(host().textContent.trim()).toEqual('Envelope sealed: it tells which taboo is true');
        expect(host().classList).not.toContain('open');
        expect(host().querySelector('.slip')?.textContent.trim()).toEqual('');
        // The region is there before its text: a screen reader tells what comes in it
        expect(host().querySelector('.slip')?.getAttribute('aria-live')).toEqual('polite');
    });

    test.each([
        { slip: { text: { key: 'taboo.truth.number', params: { number: 2 } }, mark: '2' }, told: 'Taboo 2 was true' },
        { slip: { text: { key: 'taboo.truth.none' }, mark: '–' }, told: 'No taboo was true: a bluff' },
        { slip: { text: { key: 'taboo.truth.unknown' }, mark: '?' }, told: 'The true taboo stays unknown' },
    ])('should open on its slip: $told', async ({ slip, told }) => {
        // When
        await show(slip);

        // Then
        expect(host().classList).toContain('open');
        expect(host().querySelector('.mark')?.textContent).toEqual(slip.mark);
        expect(host().querySelector('.mark')?.getAttribute('aria-hidden')).toEqual('true');
        expect(announced()).toEqual(told);
        expect(host().textContent).not.toContain('Envelope sealed');

        // When: the envelope of the next attack
        await show(null);

        // Then
        expect(host().classList).not.toContain('open');
        expect(announced()).toBeUndefined();
        expect(host().textContent).toContain('Envelope sealed');
    });
});
