import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, test } from 'vitest';
import { InfectionPresentationComponent } from './infection-presentation.component';

describe('InfectionPresentationComponent', () => {
    test('should describe the game', async () => {
        const fixture: ComponentFixture<InfectionPresentationComponent> = TestBed.createComponent(InfectionPresentationComponent);
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('h1')?.textContent).toEqual('Infection Game');
        expect(fixture.nativeElement.querySelectorAll('li')).toHaveLength(4);
        expect(fixture.nativeElement.textContent).toContain('No page shows your state, not even yours');
    });
});
