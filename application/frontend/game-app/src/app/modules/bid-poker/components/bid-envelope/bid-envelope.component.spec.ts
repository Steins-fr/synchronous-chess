import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { BidEnvelopeComponent, EnvelopeState } from './bid-envelope.component';

describe('BidEnvelopeComponent', () => {
    let fixture: ComponentFixture<BidEnvelopeComponent>;
    const text = (selector: string): string | undefined => fixture.nativeElement.querySelector(selector)?.textContent.trim();

    beforeEach(() => {
        fixture = TestBed.createComponent(BidEnvelopeComponent);
        fixture.componentRef.setInput('name', 'alice');
    });

    test.each([
        { state: EnvelopeState.MISSING, slip: undefined, told: 'Not sealed yet' },
        { state: EnvelopeState.SEALED, slip: undefined, told: 'Sealed' },
        { state: EnvelopeState.NONE, slip: '–', told: 'No bid' },
        { state: EnvelopeState.BID, slip: '12', told: 'Bid: 12 coins' },
        { state: EnvelopeState.VOID, slip: '✕', told: 'Bid not counted' },
    ])('should show an envelope $state', async ({ state, slip, told }) => {
        // When
        fixture.componentRef.setInput('state', state);
        fixture.componentRef.setInput('amount', 12);
        await fixture.whenStable();

        // Then
        expect(text('.slip')).toEqual(slip);
        expect(text('.sr-only')).toEqual(told);
        expect(text('[title="alice"]')).toEqual('alice');
        expect(fixture.nativeElement.querySelector('.outline-3')).toBeNull();
    });

    test('should ring the envelope of the winner', async () => {
        // When
        fixture.componentRef.setInput('state', EnvelopeState.BID);
        fixture.componentRef.setInput('amount', 1);
        fixture.componentRef.setInput('winning', true);
        await fixture.whenStable();

        // Then
        expect(text('.sr-only')).toEqual('Bid: 1 coin');
        expect(fixture.nativeElement.querySelector('svg.outline-3 .gold')).not.toBeNull();
    });
});
