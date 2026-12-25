import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { VaultAlarmComponent } from './vault-alarm.component';

describe('VaultAlarmComponent', () => {
    let fixture: ComponentFixture<VaultAlarmComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const doubt = (): Element | null => host().querySelector('.doubt');
    /** What the beacons do */
    const states = (): ReadonlyArray<string> => ['tense', 'alarm'].filter((name: string) => host().classList.contains(name));

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(VaultAlarmComponent);
        await fixture.whenStable();
    });

    test('should doubt again each time a taboo is broken', async () => {
        // Then
        expect([doubt(), states(), host().getAttribute('aria-hidden')]).toEqual([null, [], 'true']);

        // When
        await show({ doubts: 1 });

        // Then
        const first: Element | null = doubt();
        expect(first).not.toBeNull();

        // When
        await show({ doubts: 2 });

        // Then its light is another one
        expect(doubt()).not.toBeNull();
        expect(doubt()).not.toBe(first);
    });

    test('should wait for the envelope, then stamp the player out', async () => {
        // When
        await show({ tense: true });

        // Then
        expect([states(), host().querySelector('.stamped')]).toEqual([['tense'], null]);

        // When
        await show({ tense: false, out: 'bob' });

        // Then
        expect(states()).toEqual(['alarm']);
        expect(host().querySelector('.stamped b')?.textContent).toEqual('Out');
        expect(host().querySelector('.stamped .name')?.textContent).toEqual('bob');
        expect([host().querySelectorAll('.beam').length, host().querySelectorAll('.flash').length]).toEqual([2, 1]);
    });
});
