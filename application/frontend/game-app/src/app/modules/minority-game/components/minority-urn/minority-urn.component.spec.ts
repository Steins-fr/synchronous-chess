import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { MinorityUrnComponent } from './minority-urn.component';

describe('MinorityUrnComponent', () => {
    let fixture: ComponentFixture<MinorityUrnComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const slips = (): Element[] => Array.from(host().querySelectorAll('.slip'));

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(MinorityUrnComponent);
        await fixture.whenStable();
    });

    test('should show shut and empty, unseen by a screen reader', () => {
        expect(host().getAttribute('aria-hidden')).toEqual('true');
        expect(host().classList).not.toContain('open');
        expect(slips()).toHaveLength(0);
    });

    test('should take a ballot for each vote sealed, the ones there staying, up to a full table', async () => {
        // Given
        await show({ ballots: 1 });
        const first: Element = slips()[0];

        // When
        await show({ ballots: 8 });

        // Then
        expect(slips()).toHaveLength(8);
        expect(slips()[0]).toBe(first);
    });

    test('should lift its lid as its ballots leave it', async () => {
        // When
        await show({ ballots: 3, open: true });

        // Then
        expect(host().classList).toContain('open');
        expect(slips()).toHaveLength(3);
    });
});
