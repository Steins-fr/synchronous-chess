import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { EdenRoundsComponent } from './eden-rounds.component';

describe('EdenRoundsComponent', () => {
    let fixture: ComponentFixture<EdenRoundsComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const rows = (): string[] => Array.from(host().querySelectorAll('tbody tr'), (row: Element) =>
        Array.from(row.children, (cell: Element) => cell.textContent?.trim() || '·').join(' '));

    beforeEach(async () => {
        fixture = TestBed.createComponent(EdenRoundsComponent);
        fixture.componentRef.setInput('rounds', [{ gold: 0, silver: 0, red: 4 }, { gold: 2, silver: 1, red: 1 }, null]);
        await fixture.whenStable();
    });

    test('should tell the apples of each round, a row for each color, the next rounds empty', () => {
        expect(Array.from(host().querySelectorAll('thead th'), (round: Element) => round.textContent?.trim())).toEqual(['1', '2', '3']);
        expect(rows()).toEqual(['Gold 0 2 ·', 'Silver 0 1 ·', 'Red 4 1 ·']);
        expect(host().querySelector('[aria-current]')).toBeNull();
    });

    test('should mark the round played', async () => {
        // When
        fixture.componentRef.setInput('current', 2);
        await fixture.whenStable();

        // Then
        expect(Array.from(host().querySelectorAll('[aria-current="step"]'), (round: Element) => round.textContent?.trim())).toEqual(['3']);
    });
});
