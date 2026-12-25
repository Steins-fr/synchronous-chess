import { ComponentFixture, TestBed } from '@angular/core/testing';
import { stakeFieldInput } from '@testing/text-field.helper';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Trunk } from '../../classes/rules/attack';
import { TrunkView } from '../../helpers/turn-view';
import { TakeBarComponent, Taking } from './take-bar.component';

/** Both trunks, the money left in each one, null for the ones not told yet */
function trunks(left: number | null, right: number | null, open: ReadonlyArray<Trunk>): ReadonlyArray<TrunkView> {
    return [
        { trunk: Trunk.LEFT, open: open.includes(Trunk.LEFT), amount: left, secret: false, forced: false, bare: false },
        { trunk: Trunk.RIGHT, open: open.includes(Trunk.RIGHT), amount: right, secret: false, forced: false, bare: false },
    ];
}

describe('TakeBarComponent', () => {
    let fixture: ComponentFixture<TakeBarComponent>;
    let take: ReturnType<typeof vi.fn<(taking: Taking) => void>>;

    const host = (): HTMLElement => fixture.nativeElement;
    const amount = (): HTMLInputElement => stakeFieldInput(host(), 'Take (millions)');
    /** The line telling the trunk taken from, or why the amount is refused */
    const line = (): string | undefined => host().querySelector('[aria-live="polite"]')?.textContent.trim();
    const refusal = (): string | undefined => host().querySelector('.form-error')?.textContent;
    const button = (label: string): HTMLButtonElement =>
        [...host().querySelectorAll('button')].find((candidate: HTMLButtonElement) => candidate.textContent.trim() === label) as HTMLButtonElement;
    /** The trunks to pick, with the one picked */
    const sides = (): [string, string | null][] =>
        Array.from(host().querySelectorAll('[aria-label="Trunk to take from"] button'), (side: Element) => [side.textContent, side.getAttribute('aria-pressed')]);

    async function show(left: number | null, right: number | null, opened: ReadonlyArray<Trunk>, canAct: boolean = true): Promise<void> {
        fixture.componentRef.setInput('trunks', trunks(left, right, opened));
        fixture.componentRef.setInput('opened', opened);
        fixture.componentRef.setInput('canAct', canAct);
        await fixture.whenStable();
    }

    async function type(value: string): Promise<void> {
        amount().value = value;
        amount().dispatchEvent(new Event('input'));
        await fixture.whenStable();
    }

    /** The button of the form keeps the focus while it is disabled */
    const isTakeDisabled = (): boolean => button('Take').getAttribute('aria-disabled') === 'true';

    async function click(label: string): Promise<void> {
        button(label).click();
        await fixture.whenStable();
    }

    beforeEach(() => {
        take = vi.fn<(taking: Taking) => void>();
        fixture = TestBed.createComponent(TakeBarComponent);
        fixture.componentInstance.take.subscribe(take);
    });

    test('should wait for a trunk open', async () => {
        // When
        await show(null, null, []);

        // Then
        expect(line()).toEqual('Open a trunk to see what it holds.');
        expect(amount().disabled).toEqual(true);
        expect(['+1', '+5', '+10', '+50', 'All'].map((label: string) => button(label).disabled)).toEqual([true, true, true, true, true]);
        expect(isTakeDisabled()).toEqual(true);
        expect(sides()).toEqual([]);
    });

    test('should take the amount typed from the trunk open, then start again', async () => {
        // Given
        await show(60, 40, [Trunk.LEFT]);
        expect(line()).toEqual('Left trunk: 60 million left');
        expect(amount().disabled).toEqual(false);
        // A single trunk open: none to pick
        expect(sides()).toEqual([]);

        // When
        await type('25');
        await click('Take');

        // Then
        expect(take).toHaveBeenCalledExactlyOnceWith({ trunk: Trunk.LEFT, amount: 25 });
        expect(amount().value).toEqual('');
        // The field empty again, not refused for it
        expect(refusal()).toBeUndefined();
        expect(line()).toEqual('Left trunk: 60 million left');
    });

    test('should add the amounts of its buttons, up to what the trunk holds', async () => {
        // Given
        await show(12, 88, [Trunk.LEFT]);

        // When
        await click('+1');
        await click('+5');

        // Then
        expect(amount().value).toEqual('6');

        // When
        await click('+10');

        // Then
        expect(amount().value).toEqual('12');

        // When: all of it, whatever was typed
        await type('3');
        await click('All');
        await click('Take');

        // Then
        expect(take).toHaveBeenCalledExactlyOnceWith({ trunk: Trunk.LEFT, amount: 12 });
    });

    test.each([
        { typed: '', told: 'Type an amount' },
        { typed: '0', told: '1 million at least' },
        { typed: '61', told: 'At most 60 million' },
        { typed: '2.5', told: 'Take whole millions' },
    ])('should refuse the amount "$typed": $told', async ({ typed, told }) => {
        // Given
        await show(60, 40, [Trunk.LEFT]);

        // When
        await type(typed);
        await click('Take');

        // Then
        expect(refusal()).toEqual(told);
        expect(line()).toEqual(told);
        expect(take).not.toHaveBeenCalled();
    });

    test('should take from the trunk opened last, or from the one picked', async () => {
        // Given
        await show(60, 40, [Trunk.LEFT]);
        await type('50');

        // When
        await show(60, 40, [Trunk.LEFT, Trunk.RIGHT]);

        // Then: the amount typed was for the other one
        expect(line()).toEqual('Right trunk: 40 million left');
        expect(sides()).toEqual([['Left', 'false'], ['Right', 'true']]);
        expect(amount().value).toEqual('');

        // When
        await click('Left');

        // Then
        expect(line()).toEqual('Left trunk: 60 million left');
        expect(sides()).toEqual([['Left', 'true'], ['Right', 'false']]);

        // When
        await type('50');
        await click('Take');
        await show(10, 40, [Trunk.LEFT, Trunk.RIGHT]);

        // Then: the trunk picked is kept from a take to the next one
        expect(take).toHaveBeenCalledExactlyOnceWith({ trunk: Trunk.LEFT, amount: 50 });
        expect(line()).toEqual('Left trunk: 10 million left');

        // When: closed
        await show(10, 40, [Trunk.RIGHT]);

        // Then
        expect(line()).toEqual('Right trunk: 40 million left');
        expect(sides()).toEqual([]);
    });

    test('should take from the other trunk, opened as the one picked closes', async () => {
        // Given
        await show(60, 40, [Trunk.LEFT]);

        // When
        await show(60, 40, [Trunk.RIGHT]);

        // Then
        expect(line()).toEqual('Right trunk: 40 million left');
    });

    test('should take nothing from a trunk empty, or not told yet', async () => {
        for (const left of [0, null]) {
            // When
            await show(left, 40, [Trunk.LEFT]);

            // Then
            expect(line()).toEqual(left === null ? '' : 'Left trunk: 0 million left');
            expect(amount().disabled).toEqual(true);
            expect(button('+1').disabled).toEqual(true);
            expect(button('All').disabled).toEqual(true);
            expect(isTakeDisabled()).toEqual(true);
        }
    });

    test('should keep the amount typed while the attacker may not act', async () => {
        // Given
        await show(60, 40, [Trunk.LEFT]);
        await type('25');

        // When
        await show(60, 40, [Trunk.LEFT], false);

        // Then
        expect(amount().value).toEqual('25');
        expect(['+1', 'All'].map((label: string) => button(label).disabled)).toEqual([true, true]);
        expect(isTakeDisabled()).toEqual(true);

        // When: sent by Enter in the field
        host().querySelector('form')?.dispatchEvent(new Event('submit'));
        await fixture.whenStable();

        // Then
        expect(take).not.toHaveBeenCalled();
        expect(amount().value).toEqual('25');
    });

    test('should keep the next amount typed while the former take comes back', async () => {
        // Given
        await show(60, 40, [Trunk.LEFT]);
        await type('10');
        await click('Take');

        // When
        await type('25');
        await show(50, 40, [Trunk.LEFT]);

        // Then
        expect(amount().value).toEqual('25');
    });

    test('should not refuse a field left empty, no take asked', async () => {
        // Given
        await show(60, 40, [Trunk.LEFT]);
        await type('10');
        await click('Take');

        // When
        amount().dispatchEvent(new Event('blur'));
        await fixture.whenStable();

        // Then
        expect(line()).toEqual('Left trunk: 60 million left');
    });
});
