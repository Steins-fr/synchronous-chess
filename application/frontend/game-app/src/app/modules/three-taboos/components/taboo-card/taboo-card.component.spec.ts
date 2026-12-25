import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { TabooState, TabooView } from '../../helpers/turn-view';
import { TabooCardComponent } from './taboo-card.component';

const VIEW: TabooView = { text: { key: 'taboo.sentence.takeOver', params: { value: 20 } }, both: false, state: TabooState.PUBLIC, mine: false };

describe('TabooCardComponent', () => {
    let fixture: ComponentFixture<TabooCardComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    /** What the card tells, a line of it apart */
    const shown = (): string => host().textContent.replaceAll(/\s+/g, ' ').trim();

    async function show(view: Partial<TabooView>): Promise<void> {
        fixture.componentRef.setInput('view', { ...VIEW, ...view });
        await fixture.whenStable();
    }

    beforeEach(() => {
        fixture = TestBed.createComponent(TabooCardComponent);
        fixture.componentRef.setInput('number', 2);
    });

    test('should tell its number and what it forbids, its number drawn left out for a screen reader', async () => {
        // When
        await show({});

        // Then
        expect(host().querySelector('.number')?.textContent).toEqual('2');
        expect(host().querySelector('.number')?.getAttribute('aria-hidden')).toEqual('true');
        expect(shown()).toEqual('2Taboo 2: Take more than 20 million at once');
        expect(host().dataset['state']).toEqual('public');
        expect(host().querySelector('.stamp')).toBeNull();
    });

    test('should tell a taboo binding both players', async () => {
        // When
        await show({ text: { key: 'taboo.sentence.word', params: { value: 'gold' } }, both: true });

        // Then
        expect(shown()).toContain('Write the word “gold” Binds both players');
    });

    test('should show the seal of the true taboo to the player who made it true', async () => {
        // When
        await show({ mine: true });

        // Then
        expect(host().querySelector('.mine')?.textContent).toEqual('True, only you see it');
        expect(host().querySelector('.wax')?.getAttribute('aria-hidden')).toEqual('true');
        // Nothing public of it yet
        expect(host().dataset['state']).toEqual('public');
        expect([...host().classList]).not.toContain('true');
    });

    test.each([TabooState.PUBLIC, TabooState.BROKEN])('should hold nothing telling which taboo is true on the other pages, %s', async (state: TabooState) => {
        // When
        await show({ state });

        // Then: neither a text, nor a class or an attribute a curious player reads in the page
        expect(host().querySelector('.mine, .wax, .stamp')).toBeNull();
        expect(host().outerHTML.replaceAll('aria-hidden="true"', '')).not.toMatch(/true|false|dummy|mine|wax/i);
    });

    test('should tell a taboo broken while the attack goes on, not whether it was the true one', async () => {
        // When
        await show({ state: TabooState.BROKEN });

        // Then
        expect(shown()).toContain('Broken, no alarm');
        expect(host().dataset['state']).toEqual('broken');
        expect(host().classList).toContain('broken');
    });

    test.each([
        { state: TabooState.TRUE, stamp: 'True' },
        { state: TabooState.DUMMY, stamp: 'False' },
    ])('should be stamped $stamp once the envelope is open', async ({ state, stamp }) => {
        // Given
        await show({});

        // When
        await show({ state });

        // Then
        expect(host().querySelector('.stamp')?.textContent).toEqual(stamp);
        expect(host().dataset['state']).toEqual(state);
        expect([TabooState.BROKEN, TabooState.TRUE, TabooState.DUMMY].filter((name: string) => host().classList.contains(name))).toEqual([state]);
        expect(shown()).not.toContain('Broken');
    });
});
