import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { MinoritySeatComponent } from './minority-seat.component';

describe('MinoritySeatComponent', () => {
    let fixture: ComponentFixture<MinoritySeatComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const text = (): string => host().textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const shown = (): string[] => Array.from(host().children, (child: Element) => child.textContent?.trim() ?? '');
    const button = (label: string): HTMLButtonElement | undefined =>
        Array.from(host().querySelectorAll<HTMLButtonElement>('button')).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(MinoritySeatComponent);
        await show({ seat: 3, name: null });
    });

    test('should show a free seat, taken by a click', async () => {
        // Given
        const take = vi.fn();
        fixture.componentInstance.take.subscribe(take);
        await show({ canTake: true });

        // When
        button('Sit here')?.click();

        // Then
        expect(host().id).toEqual('seat-3');
        expect(text()).toContain('Free seat');
        expect(take).toHaveBeenCalledOnce();
    });

    test('should tell its player is ready for the next game', async () => {
        // When
        await show({ name: 'bob' });

        // Then
        expect(host().querySelector('.ready')).toBeNull();

        // When
        await show({ ready: true });

        // Then
        expect(host().querySelector('.ready')?.textContent).toEqual('Ready');
    });

    test('should show its player, the asker, and what the last question gave it', async () => {
        // When
        await show({ name: 'bob', awaited: true, asker: true, points: 7, gain: 3 });

        // Then
        expect(shown()).toEqual(['bob', 'Asks', '7 points+3']);
        expect(host().querySelector('.badge-win')?.textContent?.trim()).toEqual('+3');
        expect(host().classList).toContain('outline-2');

        // When it withheld its vote
        await show({ awaited: false, asker: false, points: 4, gain: -3 });

        // Then
        expect(shown()).toEqual(['bob', '4 points−3']);
        expect(host().querySelector('.badge-loss')?.textContent?.trim()).toEqual('−3');
        expect(host().classList).not.toContain('outline-2');
    });

    test('should tell a single state: the place at the end, else out, its vote sealed, or late', async () => {
        const states: string[] = [];
        const state = async (inputs: Record<string, unknown>): Promise<void> => {
            await show(inputs);
            states.push(host().querySelector('.badge')?.textContent?.trim() ?? '');
        };

        // When
        await show({ name: 'carol' });
        await state({ absent: true });
        await state({ sealed: true });
        await state({ eliminated: true });
        await state({ standing: { key: 'minority.table.result.place', params: { place: 3 } } });
        await state({ standing: { key: 'minority.table.result.winner' }, winning: true });

        // Then
        expect(states).toEqual(['Skipped', 'Sealed', 'Eliminated', 'Place 3', 'Winner']);
        expect(host().querySelectorAll('.badge')).toHaveLength(1);
        expect(host().querySelector('.badge')?.classList).toContain('badge-win');
        expect(host().querySelector('.opacity-50')?.textContent?.trim()).toEqual('carol');
    });

    test('should let its player leave it, and another player free it', async () => {
        // Given
        const leave = vi.fn();
        const release = vi.fn();
        fixture.componentInstance.leave.subscribe(leave);
        fixture.componentInstance.release.subscribe(release);
        await show({ name: 'bob', canLeave: true, canRelease: true });

        // When
        button('Leave')?.click();
        button('Free the seat')?.click();

        // Then
        expect([leave, release].map((output) => output.mock.calls.length)).toEqual([1, 1]);
    });
});
