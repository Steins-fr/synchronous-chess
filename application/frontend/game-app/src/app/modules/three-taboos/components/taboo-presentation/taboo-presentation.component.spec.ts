import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { TabooPresentationComponent } from './taboo-presentation.component';

describe('TabooPresentationComponent', () => {
    let fixture: ComponentFixture<TabooPresentationComponent>;

    beforeEach(async () => {
        fixture = TestBed.createComponent(TabooPresentationComponent);
        await fixture.whenStable();
    });

    test('should describe the game', () => {
        expect(fixture.nativeElement.querySelector('h1')?.textContent).toEqual('The Three Taboos');
        expect(fixture.nativeElement.querySelectorAll('ul.list-disc li')).toHaveLength(4);
        expect(fixture.nativeElement.textContent).toContain('Three acts are forbidden. Only one is a trap.');
        // The chat is a part of the game
        expect(fixture.nativeElement.textContent).toContain('Everything written in the chat counts');
    });
});
