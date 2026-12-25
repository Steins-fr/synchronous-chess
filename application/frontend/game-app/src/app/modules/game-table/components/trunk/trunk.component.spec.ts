import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { Bar, TrunkComponent } from './trunk.component';

describe('TrunkComponent', () => {
    let fixture: ComponentFixture<TrunkComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    /** The bundles it shows, then its loose banknotes */
    const banknotes = (): number[] => ['.banknotes', '.banknote-loose'].map((selector: string) => host().querySelectorAll(selector).length);

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(TrunkComponent);
        await fixture.whenStable();
    });

    test('should show shut and empty, unseen by a screen reader', () => {
        expect(host().querySelector('.shell')?.getAttribute('aria-hidden')).toEqual('true');
        expect(host().classList).not.toContain('open');
        expect(host().classList).not.toContain('opening');
        expect(banknotes()).toEqual([0, 0]);
    });

    test('should open on its banknotes, for the time of its opening', async () => {
        // When
        await show({ open: true, opening: true, amount: 41 });

        // Then
        expect(host().classList).toContain('open');
        expect(host().classList).toContain('opening');
        expect(host().style.getPropertyValue('--opening')).toEqual('1500ms');
        expect(banknotes()).toEqual([4, 1]);
    });

    test('should fill with the money typed, a bundle already there staying', async () => {
        // Given
        await show({ open: true, amount: 15 });
        const bundle: Element | null = host().querySelector('.banknotes');

        // When
        await show({ amount: 100 });

        // Then
        expect(banknotes()).toEqual([10, 0]);
        expect(host().querySelector('.banknotes')).toBe(bundle);
    });

    test('should hold more than 100 million in larger bundles', async () => {
        // When
        await show({ open: true, amount: 130, bundle: 20 });

        // Then
        expect(banknotes()).toEqual([6, 1]);

        // When
        await show({ amount: 200 });

        // Then
        expect(banknotes()).toEqual([10, 0]);
    });

    test.each([
        { bar: Bar.GOLD, metal: 'ingot-gold' },
        { bar: Bar.IRON, metal: 'ingot-iron' },
    ])('should show its $bar bar rather than banknotes', async ({ bar, metal }) => {
        // When
        await show({ open: true, bar, amount: 100 });

        // Then
        expect(host().querySelector('.ingot')?.classList).toContain(metal);
        expect(banknotes()).toEqual([0, 0]);
    });
});
