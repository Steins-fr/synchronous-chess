import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { InfectionRulesComponent } from './infection-rules.component';

describe('InfectionRulesComponent', () => {
    let fixture: ComponentFixture<InfectionRulesComponent>;

    beforeEach(async () => {
        fixture = TestBed.createComponent(InfectionRulesComponent);
        await fixture.whenStable();
    });

    test('should tell the rules and what each contact does, titled', () => {
        expect(fixture.nativeElement.querySelector('h2')?.textContent).toEqual('Rules');
        expect(Array.from(fixture.nativeElement.querySelectorAll('h3'), (title: Element) => title.textContent))
            .toEqual(['The start', 'The contacts', 'Using a vaccine', 'The isolated rooms', 'The check room', 'The end', 'Fair play']);
        expect(fixture.nativeElement.querySelectorAll('table tbody tr')).toHaveLength(4);
        expect(fixture.nativeElement.textContent).toContain('A vaccine each, only once for the same two players');
    });

    test('should hide its title within a titled section', async () => {
        fixture.componentRef.setInput('withTitle', false);
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('h2')).toBeNull();
    });
});
