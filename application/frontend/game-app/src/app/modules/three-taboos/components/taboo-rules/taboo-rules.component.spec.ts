import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { TabooRulesComponent } from './taboo-rules.component';

describe('TabooRulesComponent', () => {
    let fixture: ComponentFixture<TabooRulesComponent>;

    const texts = (selector: string): string[] => Array.from<Element, string>(fixture.nativeElement.querySelectorAll(selector), (element: Element) => element.textContent.trim());

    beforeEach(async () => {
        fixture = TestBed.createComponent(TabooRulesComponent);
        await fixture.whenStable();
    });

    test('should tell the rules and the catalogue of the taboos by family, titled', () => {
        expect(texts('h2')).toEqual(['Rules']);
        expect(texts('h3')).toEqual(['The aim', 'The card of the defender', 'The catalogue', 'The attack', 'Out', 'The end of the match', 'Fair play']);
        expect(texts('table thead th')).toEqual(['Family', 'Taboos']);
        expect(texts('table tbody th')).toEqual(['Guard', 'Duty', 'Manner', 'End', 'Words, for both players']);
        // The price of an out, and what makes the talk a part of the attack
        expect(fixture.nativeElement.textContent).toContain('it pays 100 million to the other one');
        expect(fixture.nativeElement.textContent).toContain('the defender breaking its own one is out');
    });

    test('should hide its title within a titled section', async () => {
        // When
        fixture.componentRef.setInput('withTitle', false);
        await fixture.whenStable();

        // Then
        expect(texts('h2')).toEqual([]);
        expect(texts('h3')).toHaveLength(7);
    });
});
