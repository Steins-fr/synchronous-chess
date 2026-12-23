import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { Bar, ContrabandTrunkComponent } from './contraband-trunk.component';

describe('ContrabandTrunkComponent', () => {
    let fixture: ComponentFixture<ContrabandTrunkComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const chips = (): string[] => Array.from(host().querySelectorAll<HTMLElement>('.chip'), (chip: HTMLElement) => chip.dataset['value'] as string);

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(ContrabandTrunkComponent);
        await fixture.whenStable();
    });

    test('should show shut and empty, unseen by a screen reader', () => {
        expect(host().getAttribute('aria-hidden')).toEqual('true');
        expect(host().classList).not.toContain('open');
        expect(host().classList).not.toContain('opening');
        expect(chips()).toEqual([]);
    });

    test('should open on its chips, for the time of its opening', async () => {
        // When
        await show({ open: true, opening: true, amount: 41 });

        // Then
        expect(host().classList).toContain('open');
        expect(host().classList).toContain('opening');
        expect(host().style.getPropertyValue('--opening')).toEqual('1500ms');
        expect(chips()).toEqual(['25', '5', '5', '5', '1']);
    });

    test('should drop the chips typed in it', async () => {
        // Given
        await show({ open: true, filling: true, amount: 5 });

        // When
        await show({ amount: 30 });

        // Then
        expect(chips()).toEqual(['25', '5']);
        expect(host().querySelector('app-chip-stack')?.classList).not.toContain('still');
    });

    test.each([
        { bar: Bar.GOLD, color: 'bg-app-apple-gold' },
        { bar: Bar.IRON, color: 'bg-app-steel-light' },
    ])('should show its $bar bar rather than chips', async ({ bar, color }) => {
        // When
        await show({ open: true, bar, amount: 100 });

        // Then
        expect(host().querySelector('.bar')?.classList).toContain(color);
        expect(host().querySelector('app-chip-stack')).toBeNull();
    });
});
