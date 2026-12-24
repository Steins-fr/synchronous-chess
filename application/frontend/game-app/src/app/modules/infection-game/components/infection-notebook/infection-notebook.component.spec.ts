import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, test } from 'vitest';
import { InfectionNotebookComponent } from './infection-notebook.component';

describe('InfectionNotebookComponent', () => {
    test('should list what the local player did, or tell it did nothing yet', async () => {
        const fixture: ComponentFixture<InfectionNotebookComponent> = TestBed.createComponent(InfectionNotebookComponent);
        const lines = (): Array<string | undefined> => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('li'), (line: Element) => line.textContent?.trim());
        fixture.componentRef.setInput('lines', []);
        await fixture.whenStable();
        expect(lines()).toEqual(['Your contacts, your vaccines used and your check will be here.']);

        fixture.componentRef.setInput('lines', [
            { key: 'infection.table.notebook.healing', params: { time: '2:00' } }, { key: 'infection.table.notebook.contact', params: { time: '1:00', name: 'bob' } },
        ]);
        await fixture.whenStable();
        expect(lines()).toEqual(['2:00 · Vaccine used', '1:00 · Contact with bob']);
    });
});
