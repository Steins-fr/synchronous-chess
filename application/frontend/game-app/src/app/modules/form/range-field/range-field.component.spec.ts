import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { form, max, min } from '@angular/forms/signals';
import { beforeEach, describe, expect, test } from 'vitest';
import { RangeFieldComponent } from './range-field.component';

@Component({
    imports: [RangeFieldComponent],
    template: '<app-range-field [field]="splitForm" label="Money of the left trunk" [valueText]="split() + \' million\'" />',
})
class HostComponent {
    // Over 100, the bound of a range input without max of its own
    public readonly split = signal<number>(150);
    public readonly total = signal<number>(200);
    public readonly splitForm = form(this.split, (path) => {
        min(path, 10);
        max(path, () => this.total());
    }, { name: 'split' });
}

describe('RangeFieldComponent', () => {
    let fixture: ComponentFixture<HostComponent>;

    const input = (): HTMLInputElement => fixture.nativeElement.querySelector('app-range-field input');
    /** Its bounds then its value, as the browser holds them */
    const line = (): string[] => [input().min, input().max, input().value];

    beforeEach(async () => {
        fixture = TestBed.createComponent(HostComponent);
        await fixture.whenStable();
    });

    test('should show a range input by whole steps, named by its label, its value told by its text', () => {
        expect([input().type, input().step]).toEqual(['range', '1']);
        expect(input().getAttribute('aria-label')).toEqual('Money of the left trunk');
        expect(input().getAttribute('aria-valuetext')).toEqual('150 million');
    });

    test('should be bound by the rules of its field, its first value over the bound of a browser kept', () => {
        expect(line()).toEqual(['10', '200', '150']);
        expect(fixture.componentInstance.split()).toEqual(150);
    });

    test('should follow the bounds of its field', async () => {
        // When
        fixture.componentInstance.total.set(300);
        fixture.componentInstance.split.set(280);
        await fixture.whenStable();

        // Then
        expect(line()).toEqual(['10', '300', '280']);
    });

    test('should give the value picked to its field, a number, and follow the field', async () => {
        // When
        input().value = '42';
        input().dispatchEvent(new Event('input'));
        await fixture.whenStable();

        // Then
        expect(fixture.componentInstance.split()).toBe(42);
        expect(input().getAttribute('aria-valuetext')).toEqual('42 million');

        // When
        fixture.componentInstance.split.set(75);
        await fixture.whenStable();

        // Then
        expect(input().value).toEqual('75');
        expect(input().getAttribute('aria-valuetext')).toEqual('75 million');
    });
});
