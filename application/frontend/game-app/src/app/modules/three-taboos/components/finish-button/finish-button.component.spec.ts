import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FinishButtonComponent } from './finish-button.component';

describe('FinishButtonComponent', () => {
    let fixture: ComponentFixture<FinishButtonComponent>;
    let finish: ReturnType<typeof vi.fn<() => void>>;

    const labels = (): string[] => Array.from<HTMLButtonElement, string>(fixture.nativeElement.querySelectorAll('button'), (button: HTMLButtonElement) => button.textContent.trim());
    const button = (label: string): HTMLButtonElement =>
        [...fixture.nativeElement.querySelectorAll('button')].find((candidate: HTMLButtonElement) => candidate.textContent.trim() === label);

    /** It acts on nothing for now, and keeps the focus */
    const isDisabled = (label: string): boolean => button(label).getAttribute('aria-disabled') === 'true';
    const told = (): string => fixture.nativeElement.querySelector('[aria-live]').textContent;

    /** Some time goes by, the page following */
    async function wait(delay: number): Promise<void> {
        await vi.advanceTimersByTimeAsync(delay);
        fixture.detectChanges();
    }

    async function click(label: string): Promise<void> {
        button(label).click();
        await wait(0);
    }

    beforeEach(async () => {
        vi.useFakeTimers();
        finish = vi.fn<() => void>();
        fixture = TestBed.createComponent(FinishButtonComponent);
        fixture.componentInstance.finish.subscribe(finish);
        fixture.componentRef.setInput('canAct', true);
        await wait(0);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test('should offer to finish while the attacker may act only', async () => {
        // Then
        expect(labels()).toEqual(['Finish']);
        expect(isDisabled('Finish')).toEqual(false);

        // When
        fixture.componentRef.setInput('canAct', false);
        await wait(0);

        // Then
        expect(isDisabled('Finish')).toEqual(true);
    });

    test('should end the attack once confirmed, a double click confirming nothing', async () => {
        // Given
        const asked: HTMLButtonElement = button('Finish');

        // When
        await click('Finish');

        // Then the same button confirms, the focus on it
        expect(button('End my attack')).toBe(asked);
        expect(labels()).toEqual(['End my attack', 'Cancel']);
        expect(told()).toEqual('Click again to confirm the end of your attack.');

        // When: the second click of a double one, on the button come under the pointer
        await wait(499);
        await click('End my attack');

        // Then
        expect(isDisabled('End my attack')).toEqual(true);
        expect(finish).not.toHaveBeenCalled();

        // When
        await wait(1);
        expect(isDisabled('End my attack')).toEqual(false);
        await click('End my attack');

        // Then
        expect(finish).toHaveBeenCalledOnce();
        expect([labels(), told()]).toEqual([['Finish'], '']);
    });

    test('should go on with the attack once cancelled, the next confirmation waiting again', async () => {
        // Given
        await click('Finish');
        await wait(500);

        // When
        await click('Cancel');

        // Then
        expect(labels()).toEqual(['Finish']);
        expect(finish).not.toHaveBeenCalled();

        // When
        await click('Finish');

        // Then
        expect(isDisabled('End my attack')).toEqual(true);
    });

    test('should keep the confirmation while an act is on its way, confirmed once it is back only', async () => {
        // Given
        await click('Finish');
        await wait(500);

        // When
        fixture.componentRef.setInput('canAct', false);
        await wait(0);
        await click('End my attack');

        // Then
        expect(isDisabled('End my attack')).toEqual(true);
        expect(finish).not.toHaveBeenCalled();

        // When
        fixture.componentRef.setInput('canAct', true);
        await wait(0);
        await click('End my attack');

        // Then
        expect(finish).toHaveBeenCalledOnce();
    });
});
