import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { PokerRulesComponent } from './poker-rules.component';

describe('PokerRulesComponent', () => {
    let fixture: ComponentFixture<PokerRulesComponent>;

    beforeEach(async () => {
        fixture = TestBed.createComponent(PokerRulesComponent);
        await fixture.whenStable();
    });

    test('should tell the rules under their title', () => {
        expect(fixture.nativeElement.querySelector('h2')?.textContent).toEqual('Rules');
        expect(Array.from(fixture.nativeElement.querySelectorAll('h3'), (heading: HTMLElement) => heading.textContent))
            .toEqual(['The deck', 'The hands, from the best', 'A hand', 'The match', 'No dealer']);
        expect(fixture.nativeElement.querySelectorAll('li')).toHaveLength(13);
    });

    test('should tell how the hands of a match are dealt', () => {
        // Given
        const lines: ReadonlyArray<string | undefined> = Array.from(fixture.nativeElement.querySelectorAll('p'), (line: HTMLElement) => line.textContent?.trim());

        // Then: the first one, then the next ones
        const first: number = lines.indexOf('The first hand of a match is dealt once both players are ready: then the players deal by turns.');
        expect(first).toBeGreaterThan(-1);
        expect(lines[first + 1]).toMatch(/^From the second hand of a match, the dealer has 45 seconds to deal/);
        // The steps the pages make by themselves
        expect(lines[first + 2]).toMatch(/^The pages of the players shuffle the deck and give the keys of the cards by themselves: .* loses the match/);
    });

    test('should hide their title when already titled', async () => {
        // When
        fixture.componentRef.setInput('withTitle', false);
        await fixture.whenStable();

        // Then
        expect(fixture.nativeElement.querySelector('h2')).toBeNull();
    });
});
