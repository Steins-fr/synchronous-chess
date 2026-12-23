import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { EdenTreeComponent } from './eden-tree.component';

describe('EdenTreeComponent', () => {
    let fixture: ComponentFixture<EdenTreeComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const apples = (): Element[] => Array.from(host().querySelectorAll('app-eden-apple'));

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(EdenTreeComponent);
        await fixture.whenStable();
    });

    test('should show bare and still, unseen by a screen reader', () => {
        expect(host().getAttribute('aria-hidden')).toEqual('true');
        expect(host().classList).not.toContain('ripe');
        expect(apples()).toHaveLength(0);
    });

    test('should bear an apple for each one sealed, the ones there staying, up to a full table, telling no color', async () => {
        // Given
        await show({ apples: 1 });
        const first: Element = apples()[0];

        // When
        await show({ apples: 8 });

        // Then
        expect(apples()).toHaveLength(8);
        expect(apples()[0]).toBe(first);
        expect(apples().every((apple: Element) => apple.classList.contains('text-app-eden-sealed'))).toBe(true);
    });

    test('should shiver once ripe', async () => {
        // When
        await show({ apples: 3, ripe: true });

        // Then
        expect(host().classList).toContain('ripe');
        expect(apples()).toHaveLength(3);
    });
});
