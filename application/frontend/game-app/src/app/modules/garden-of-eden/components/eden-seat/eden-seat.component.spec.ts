import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Sign } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ParadiseRisk } from '../../helpers/paradise-margin';
import { EdenSeatComponent } from './eden-seat.component';

describe('EdenSeatComponent', () => {
    let fixture: ComponentFixture<EdenSeatComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    /** What it shows, each part apart */
    const shown = (): string[] => Array.from(host().querySelectorAll('.player, .state, button, .money, .gain, .gauge'), (part: Element) => part.textContent?.trim() ?? '')
        .filter((part: string) => part !== '');
    /** The filled part of its gauge, null without one */
    const gauge = (): HTMLElement | null => host().querySelector<HTMLElement>('.gauge [aria-hidden]');
    const button = (label: string): HTMLButtonElement | undefined =>
        Array.from(host().querySelectorAll<HTMLButtonElement>('button')).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(EdenSeatComponent);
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
        expect(shown()).toEqual(['Free seat', 'Sit here']);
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

    test('should show its player, its balance, what the last round gave it and its margin over the loss of paradise', async () => {
        // When
        await show({
            name: 'bob', awaited: true, sealed: true, gain: { sign: Sign.PLUS, amount: 200 }, balance: { sign: Sign.PLUS, amount: 700 },
            margin: { amount: 1200, part: 0.8, risk: ParadiseRisk.NONE },
        });

        // Then
        expect(shown()).toEqual(['bob', 'Sealed', 'Balance: +700 million', '+200 million', '1,200 million before the loss of paradise']);
        expect(host().querySelector('.gain')?.classList).toContain('badge-win');
        expect(gauge()?.style.width).toEqual('80%');
        expect(gauge()?.classList).toContain('bg-app-win');
        expect(host().classList).toContain('outline-2');
    });

    test.each([
        [ParadiseRisk.LONE_RED, 'bg-app-eden-risk'],
        [ParadiseRisk.HIGH, 'bg-app-loss'],
    ])('should warn a balance close to the loss of paradise, %s, its player late', async (risk: ParadiseRisk, color: string) => {
        // When
        await show({ name: 'bob', absent: true, gain: { sign: Sign.MINUS, amount: 100 }, balance: { sign: Sign.MINUS, amount: 400 }, margin: { amount: 100, part: 0.1, risk } });

        // Then
        expect(shown()).toEqual(['bob', 'Late', 'Balance: −400 million', '−100 million', '100 million before the loss of paradise']);
        expect(host().querySelector('.gain')?.classList).toContain('badge-loss');
        expect(gauge()?.classList).toContain(color);
    });

    test('should fade a player out of paradise, without gauge, then tell its place at the end', async () => {
        // When
        await show({ name: 'carol', out: true, absent: true, balance: { sign: Sign.ZERO, amount: 0 } });

        // Then
        expect(shown()).toEqual(['carol', 'Out', 'Balance: 0 million']);
        expect(gauge()).toBeNull();
        expect(host().querySelector('.player')?.classList).toContain('opacity-50');

        // When
        await show({ standing: { key: 'eden.table.result.place', params: { place: 3 } } });

        // Then
        expect(shown()).toEqual(['carol', 'Place 3', 'Balance: 0 million']);
        expect(host().querySelector('.badge-draw')).not.toBeNull();

        // When
        await show({ standing: { key: 'eden.table.result.winner' }, winning: true });

        // Then
        expect(host().querySelector('.badge-win')?.textContent?.trim()).toEqual('Winner');
    });

    test('should let its player leave, and free the seat of a player away', async () => {
        // Given
        const leave = vi.fn();
        const release = vi.fn();
        fixture.componentInstance.leave.subscribe(leave);
        fixture.componentInstance.release.subscribe(release);

        // When
        await show({ name: 'bob', canLeave: true, canRelease: true });
        button('Leave')?.click();
        button('Free the seat')?.click();

        // Then
        expect([leave, release].map((spy) => spy.mock.calls.length)).toEqual([1, 1]);
    });
});
