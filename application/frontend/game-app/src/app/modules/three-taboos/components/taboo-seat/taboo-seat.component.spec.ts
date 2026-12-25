import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TableSeat } from '@app/helpers/seat-pair.helper';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { TabooRole, TabooSeatComponent } from './taboo-seat.component';

describe('TabooSeatComponent', () => {
    let fixture: ComponentFixture<TabooSeatComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const button = (label: string): HTMLButtonElement | undefined =>
        [...host().querySelectorAll('button')].find((candidate: HTMLButtonElement) => candidate.textContent.trim() === label);
    /** The outs, as read, then the pips filled */
    const outs = (): [string | null | undefined, boolean[]] => {
        const told: Element | null = host().querySelector('.outs[role="img"]');
        return [told?.getAttribute('aria-label'), Array.from(told?.children ?? [], (pip: Element) => pip.classList.contains('bg-app-loss'))];
    };

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(TabooSeatComponent);
        await show({ side: TableSeat.ONE, name: null });
    });

    test('should show a free seat, without money nor button for who may not take it', () => {
        expect(host().textContent.trim()).toEqual('Free seat');
        expect(host().querySelector('button')).toBeNull();
        expect(host().querySelector('[data-place="money"]')).toBeNull();
    });

    test('should be told by its color and its shape', async () => {
        // Then
        expect(host().classList).toContain('border-l-app-side-red');
        expect(host().classList).not.toContain('border-l-app-side-blue');
        expect(host().querySelector('.shape')?.classList).toContain('diamond');

        // When
        await show({ side: TableSeat.TWO });

        // Then
        expect(host().classList).toContain('border-l-app-side-blue');
        expect(host().classList).not.toContain('border-l-app-side-red');
        expect(host().querySelector('.shape')?.classList).not.toContain('diamond');
    });

    test('should be taken, left and freed by its buttons', async () => {
        // Given
        const [take, leave, release] = [vi.fn(), vi.fn(), vi.fn()];
        fixture.componentInstance.take.subscribe(take);
        fixture.componentInstance.leave.subscribe(leave);
        fixture.componentInstance.release.subscribe(release);

        // When
        await show({ canTake: true });
        button('Sit here')?.click();

        // Then
        expect([take, leave, release].map((spy) => spy.mock.calls.length)).toEqual([1, 0, 0]);

        // When
        await show({ name: 'alice', canTake: false, canLeave: true });
        button('Leave')?.click();

        // Then
        expect(button('Sit here')).toBeUndefined();
        expect([take, leave, release].map((spy) => spy.mock.calls.length)).toEqual([1, 1, 0]);

        // When
        await show({ name: 'bob', canLeave: false, canRelease: true });
        button('Free the seat')?.click();

        // Then
        expect(button('Leave')).toBeUndefined();
        expect([take, leave, release].map((spy) => spy.mock.calls.length)).toEqual([1, 1, 1]);
    });

    test('should tell its player ready for the next match', async () => {
        // When
        await show({ name: 'bob', ready: true });

        // Then
        expect(host().querySelector('.ready')?.textContent).toEqual('Ready');

        // When
        await show({ ready: false });

        // Then
        expect(host().querySelector('.ready')).toBeNull();
    });

    test('should show its player, its part in the attack and its money, outlined while the table waits for it', async () => {
        // When
        await show({ name: 'bob', role: TabooRole.ATTACKER, money: 130, awaited: true });

        // Then
        expect(host().textContent).toContain('bob');
        expect(host().querySelector('.role')?.textContent).toEqual('Attacks');
        expect(host().querySelector('.money')?.textContent).toEqual('130 million');
        expect(host().querySelector('app-banknotes')).not.toBeNull();
        expect(['outline-2', 'outline-app-accent-text', 'action-pulse'].every((name: string) => host().classList.contains(name))).toEqual(true);

        // When
        await show({ role: TabooRole.DEFENDER, money: 0, awaited: false });

        // Then: a player without any money left keeps its line
        expect(host().querySelector('.role')?.textContent).toEqual('Defends');
        expect(host().querySelector('.money')?.textContent).toEqual('0 million');
        expect(['outline-2', 'outline-app-accent-text', 'action-pulse'].some((name: string) => host().classList.contains(name))).toEqual(false);

        // When: the match over
        await show({ role: null });

        // Then
        expect(host().querySelector('.role')).toBeNull();
    });

    test.each([
        { count: 0, label: '0 outs of 2', filled: [false, false] },
        { count: 1, label: '1 out of 2', filled: [true, false] },
        { count: 2, label: '2 outs of 2', filled: [true, true] },
    ])('should count its outs: $label', async ({ count, label, filled }) => {
        // When
        await show({ name: 'bob', money: 100, outs: count });

        // Then
        expect(outs()).toEqual([label, filled]);
    });

    test('should show what an out gave its player or took from it, in place of what it said', async () => {
        // Given
        await show({ name: 'bob', money: 200, said: 'Open the left one', gain: 100 });

        // Then
        expect(host().querySelector('.gain')?.textContent).toEqual('+100 million');
        expect(host().querySelector('.gain')?.classList).toContain('badge-win');
        expect(host().querySelector('.gain')?.classList).not.toContain('badge-loss');
        expect(host().querySelector('.said')).toBeNull();

        // When
        await show({ gain: -40 });

        // Then
        expect(host().querySelector('.gain')?.textContent).toEqual('−40 million');
        expect(host().querySelector('.gain')?.classList).toContain('badge-loss');
        expect(host().querySelector('.gain')?.classList).not.toContain('badge-win');
    });

    test('should show what its player said last, the chat telling it to a screen reader already', async () => {
        // When
        await show({ name: 'bob', money: 100, said: '<b>Take it all</b>' });

        // Then: the text of a player, never html
        expect(host().querySelector('.said')?.textContent).toEqual('<b>Take it all</b>');
        expect(host().querySelector('.said')?.closest('[aria-hidden="true"]')).not.toBeNull();
        expect(host().querySelector('.gain')).toBeNull();

        // When
        await show({ said: null });

        // Then
        expect(host().querySelector('.said')).toBeNull();
    });
});
