import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { AppleOutcome } from '../../classes/rules/apple-count';
import { EdenGainsComponent } from './eden-gains.component';

describe('EdenGainsComponent', () => {
    let fixture: ComponentFixture<EdenGainsComponent>;

    const marked = (): ReadonlyArray<string> => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tr[aria-current="true"]'), (row: Element) =>
        Array.from(row.children, (cell: Element) => cell.textContent?.trim()).join(' | '));

    beforeEach(async () => {
        fixture = TestBed.createComponent(EdenGainsComponent);
        await fixture.whenStable();
    });

    test('should tell every line of the table of gains, none marked', () => {
        expect(fixture.nativeElement.querySelectorAll('tbody tr')).toHaveLength(7);
        expect(marked()).toEqual([]);
    });

    test.each([
        [AppleOutcome.ALL_RED, ['Only red apples | +100 million | —']],
        [AppleOutcome.MIXED, ['2 red apples or more, and 2 gold or silver ones or more | −100 million | +100 million']],
        [AppleOutcome.NO_VOTE, []],
    ])('should mark the line of a round, %s', async (outcome: AppleOutcome, lines: ReadonlyArray<string>) => {
        // When
        fixture.componentRef.setInput('outcome', outcome);
        await fixture.whenStable();

        // Then
        expect(marked()).toEqual(lines);
    });

    test('should mark a single line for each outcome of a round with apples', async () => {
        for (const outcome of Object.values(AppleOutcome).filter((one: AppleOutcome) => one !== AppleOutcome.NO_VOTE)) {
            fixture.componentRef.setInput('outcome', outcome);
            await fixture.whenStable();
            expect(marked(), outcome).toHaveLength(1);
        }
    });
});
