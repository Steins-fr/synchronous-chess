import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CardRank, CardSuit } from '@app/modules/playing-cards/types/playing-card';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { BidSeatComponent } from './bid-seat.component';

describe('BidSeatComponent', () => {
    let fixture: ComponentFixture<BidSeatComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const text = (): string => host().textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const button = (label: string): HTMLButtonElement | undefined =>
        Array.from(host().querySelectorAll<HTMLButtonElement>('button')).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(BidSeatComponent);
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
        expect(host().querySelector('app-card-tiles')).toBeNull();
    });

    test('should show its player, its coins, its cards and the best hand they make', async () => {
        // When
        await show({
            name: 'bob', coins: 290, awaited: true, highlighted: ['card-0'], hand: { key: 'cards.category', params: { category: 'highCard' } },
            cards: [{ id: 'card-0', card: { rank: CardRank.TWO, suit: CardSuit.SPADES } }, { id: 'card-1', card: { rank: CardRank.TEN, suit: CardSuit.HEARTS } }],
        });

        // Then
        expect(host().querySelector('[title="bob"]')?.textContent).toEqual('bob');
        expect(text()).toContain('290 coins');
        expect(text()).toContain('High card');
        expect(host().classList).toContain('outline-2');
        expect(host().querySelectorAll('app-card-tiles [role="img"]')).toHaveLength(2);
        expect(host().querySelectorAll('app-card-tiles .outline-2')).toHaveLength(1);
        expect(host().querySelector('app-coin-stack')).not.toBeNull();
        expect(host().querySelector('.badge')).toBeNull();
    });

    test('should tell a single state of its player: the end of the game, else its value sealed, else its absence', async () => {
        // Given
        const badges = (): (string | undefined)[] => [...host().querySelectorAll('.badge')].map((badge: Element) => badge.textContent?.trim());

        // When
        await show({ name: 'bob', coins: 290, absent: true });

        // Then
        expect(badges()).toEqual(['Skipped']);

        // When
        await show({ sealed: true });

        // Then
        expect(badges()).toEqual(['Sealed']);

        // When
        await show({ standing: { key: 'bid.table.result.pig' } });

        // Then
        expect(badges()).toEqual(['Pig']);
    });

    test('should tell its player ready for the next game', async () => {
        // When
        await show({ name: 'bob', ready: true });

        // Then
        expect(host().querySelector('.ready')?.textContent).toEqual('Ready');

        // When
        await show({ ready: false });

        // Then
        expect(host().querySelector('.ready')).toBeNull();
    });

    test.each([
        { tone: 'win', badge: 'badge-win' },
        { tone: 'loss', badge: 'badge-loss' },
        { tone: 'draw', badge: 'badge-draw' },
    ])('should show the end of the game of its player as a $tone', async ({ tone, badge }) => {
        // When
        await show({ name: 'bob', coins: 340, standing: { key: 'bid.table.result.place', params: { place: 1 } }, tone });

        // Then
        expect([...(host().querySelector('.badge') as Element).classList].filter((name: string) => name.startsWith('badge-'))).toEqual([badge]);
    });

    test('should tell a player without a card, and one without coins', async () => {
        // When
        await show({ name: 'bob', coins: 0, noCard: true });

        // Then
        expect(text()).toContain('No card');
        expect(text()).toContain('0 coins');
        expect(host().querySelector('app-card-tiles')).toBeNull();
    });

    test('should let the local player leave its seat, and free the seat of a player away', async () => {
        // Given
        const leave = vi.fn();
        const release = vi.fn();
        fixture.componentInstance.leave.subscribe(leave);
        fixture.componentInstance.release.subscribe(release);
        await show({ name: 'alice', coins: 300, canLeave: true, canRelease: true });

        // When
        button('Leave')?.click();
        button('Free the seat')?.click();

        // Then
        expect([leave, release].map((spy) => spy.mock.calls.length)).toEqual([1, 1]);
    });
});
