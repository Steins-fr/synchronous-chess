import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { TabooState, TabooView } from '../../helpers/turn-view';
import { ChatNotice, TabooNoticeComponent } from './taboo-notice.component';

const TABOOS: ReadonlyArray<TabooView> = [
    { text: { key: 'taboo.sentence.question' }, both: true, state: TabooState.PUBLIC, mine: false },
    { text: { key: 'taboo.sentence.takes', params: { value: 2 } }, both: false, state: TabooState.BROKEN, mine: false },
    { text: { key: 'taboo.sentence.finish' }, both: false, state: TabooState.PUBLIC, mine: true },
];

describe('TabooNoticeComponent', () => {
    let fixture: ComponentFixture<TabooNoticeComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const taboos = (): HTMLLIElement[] => [...host().querySelectorAll<HTMLLIElement>('ol[aria-label="Taboos of the card"] > li')];

    async function show(notice: ChatNotice | null): Promise<void> {
        fixture.componentRef.setInput('notice', notice);
        await fixture.whenStable();
    }

    beforeEach(() => {
        fixture = TestBed.createComponent(TabooNoticeComponent);
    });

    test('should show nothing out of an attack', async () => {
        // When
        await show(null);

        // Then
        expect(host().children).toHaveLength(0);
    });

    test('should remind of the taboos of the card, the ones binding both players in bold, and of the time left', async () => {
        // When
        await show({ taboos: TABOOS, clock: { key: 'rooms.table.clock', params: { minutes: 1, seconds: '05' } } });

        // Then
        expect(taboos().map((taboo: HTMLLIElement) => [taboo.textContent, taboo.classList.contains('font-bold')]))
            .toEqual([['Write a question mark', true], ['Take money more than 2 times', false], ['Click Finish', false]]);
        expect(host().textContent).toContain('1:05');
    });

    test('should show the taboos alone while no clock shows', async () => {
        // When
        await show({ taboos: TABOOS, clock: null });

        // Then
        expect(taboos()).toHaveLength(3);
        expect(host().textContent).not.toMatch(/\d:\d/);
    });
});
