import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Team } from '../../classes/rules/contraband-rules';
import { ContrabandSeatComponent, CustomsRole } from './contraband-seat.component';

describe('ContrabandSeatComponent', () => {
    let fixture: ComponentFixture<ContrabandSeatComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    /** What the seat shows, each part apart: the parts of its money too */
    const shown = (): string[] => Array.from(host().children).flatMap((child: Element) => child.querySelector('span') === null ? [child] : Array.from(child.children))
        .map((part: Element) => part.textContent?.trim() ?? '').filter((part: string) => part !== '');
    const button = (label: string): HTMLButtonElement | undefined =>
        Array.from(host().querySelectorAll<HTMLButtonElement>('button')).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(ContrabandSeatComponent);
        await show({ seat: 5, team: Team.SOUTH, name: null });
    });

    test('should show a free seat, in the color of its country, taken by a click', async () => {
        // Given
        const take = vi.fn();
        fixture.componentInstance.take.subscribe(take);
        await show({ canTake: true });

        // When
        button('Sit here')?.click();

        // Then
        expect(host().id).toEqual('seat-5');
        expect(shown()).toEqual(['Free seat', 'Sit here']);
        expect(take).toHaveBeenCalledOnce();
        expect(host().classList).toContain('border-l-app-country-south');
        expect(host().querySelector('app-contraband-money')).toBeNull();
    });

    test('should show its player ready for the match, until it withdraws', async () => {
        // When
        await show({ name: 'bob', ready: true });

        // Then
        expect(host().querySelector('.ready')?.textContent).toEqual('Ready');

        // When
        await show({ ready: false });

        // Then
        expect(host().querySelector('.ready')).toBeNull();
    });

    test('should show its player, its part in the game and its money', async () => {
        // When
        await show({ seat: 1, team: Team.NORTH, name: 'bob', awaited: true, absent: true, role: CustomsRole.SMUGGLER, atm: 260, account: 112.5 });

        // Then
        expect(shown()).toEqual(['bob', 'Late', 'Smuggler', 'ATM: 260 million', 'Account: 112.5 million']);
        expect(host().classList).toContain('outline-2');
        expect(host().classList).toContain('action-pulse');
        expect(host().classList).toContain('border-l-app-country-north');
        expect(host().querySelector('app-contraband-money')).toBeNull();

        // When
        await show({ role: CustomsRole.INSPECTOR, absent: false, awaited: false });

        // Then
        expect(shown()).toEqual(['bob', 'Inspector', 'ATM: 260 million', 'Account: 112.5 million']);
        // Its banknotes, the seat no longer telling it is late
        expect(Array.from(host().querySelectorAll<HTMLElement>('app-contraband-money .pile'), (pile: HTMLElement) => pile.dataset['bundles'])).toEqual(['5', '5', '5', '5', '5', '1']);
        expect(host().classList).not.toContain('outline-2');
        expect(host().classList).not.toContain('action-pulse');
    });

    test.each([
        { balance: 75, badge: 'badge-win', text: '+75 million' },
        { balance: -12.5, badge: 'badge-loss', text: '−12.5 million' },
        { balance: 0, badge: 'badge-draw', text: '0 million' },
    ])('should show the balance of its player at the end, $text', async ({ balance, badge, text }) => {
        // When
        await show({ name: 'bob', atm: 0, account: 300, balance });

        // Then
        expect(host().querySelector(`.${ badge }`)?.textContent?.trim()).toEqual(text);
    });

    test('should let its player leave, or another one free it', async () => {
        // Given
        const leave = vi.fn();
        const release = vi.fn();
        fixture.componentInstance.leave.subscribe(leave);
        fixture.componentInstance.release.subscribe(release);
        await show({ name: 'bob', atm: 300, account: 100, canLeave: true, canRelease: true });

        // When
        button('Leave')?.click();
        button('Free the seat')?.click();

        // Then
        expect(host().querySelector('app-contraband-money')).toBeNull();
        expect(leave).toHaveBeenCalledOnce();
        expect(release).toHaveBeenCalledOnce();
    });
});
