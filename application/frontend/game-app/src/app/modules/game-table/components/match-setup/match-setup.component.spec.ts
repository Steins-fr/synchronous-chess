import { Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatchStart, ReadyMessage } from '@app/modules/game-table/classes/match-start';
import { startText } from '@app/modules/game-table/helpers/start-text.helper';
import { beforeEach, describe, expect, test } from 'vitest';
import { MatchSetupComponent } from './match-setup.component';

@Component({
    imports: [MatchSetupComponent],
    template: '<app-match-setup [start]="start"><p>The settings</p></app-match-setup>',
})
class HostComponent {
    public readonly away: WritableSignal<ReadonlyArray<string>> = signal([]);
    /** The table on the page of bob, each click of his back from the chain at once */
    public readonly start: MatchStart<string | null> = new MatchStart<string | null>({
        localName: 'bob',
        defaultSetup: null,
        open: () => true,
        enough: () => true,
        awayPlayers: this.away,
        transmitReady: (message: ReadyMessage) => this.start.onReady('bob', message),
    });
}

describe('MatchSetupComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let start: MatchStart<string | null>;

    const button = (): HTMLButtonElement | null => fixture.nativeElement.querySelector('#ready');
    const count = (): string => fixture.nativeElement.querySelector('#ready-count').textContent;

    beforeEach(async () => {
        fixture = TestBed.createComponent(HostComponent);
        start = fixture.componentInstance.start;
        await fixture.whenStable();
    });

    test('should show the settings and the players ready to a spectator, without button', async () => {
        // Given: an empty table counts nobody
        expect(fixture.nativeElement.querySelector('#ready-count')).toBeNull();

        // When
        start.follow(['alice', null]);
        await fixture.whenStable();

        // Then
        expect(fixture.nativeElement.textContent).toContain('The settings');
        expect(count()).toEqual('Ready: 0/1');
        expect(button()).toBeNull();
        expect(startText(start)).toEqual({ key: 'rooms.start.waiting', params: { names: 'alice' } });
    });

    test('should get the local player ready, then withdraw it', async () => {
        // Given
        start.follow(['alice', 'bob']);
        await fixture.whenStable();
        expect([button()?.getAttribute('aria-pressed'), button()?.classList.contains('action-pulse')]).toEqual(['false', true]);
        expect(button()?.textContent).toContain('Ready');

        // When
        button()?.click();
        await fixture.whenStable();

        // Then
        expect([button()?.getAttribute('aria-pressed'), button()?.classList.contains('action-pulse'), count()]).toEqual(['true', false, 'Ready: 1/2']);
        expect(startText(start)).toEqual({ key: 'rooms.start.waiting', params: { names: 'alice' } });

        // When
        button()?.click();
        await fixture.whenStable();

        // Then
        expect([button()?.getAttribute('aria-pressed'), count()]).toEqual(['false', 'Ready: 0/2']);
    });

    test('should ignore the second click of a double click', async () => {
        // Given
        start.follow(['alice', 'bob']);
        await fixture.whenStable();

        // When
        [1, 2].forEach((detail: number) => button()?.dispatchEvent(new MouseEvent('click', { detail })));
        await fixture.whenStable();

        // Then
        expect(count()).toEqual('Ready: 1/2');
    });

    test('should wait for a player away', async () => {
        // Given
        start.follow(['alice', 'bob']);

        // When
        fixture.componentInstance.away.set(['alice']);
        await fixture.whenStable();

        // Then
        expect([button()?.disabled, button()?.classList.contains('action-pulse')]).toEqual([true, false]);
        expect(startText(start)).toEqual({ key: 'rooms.start.away', params: { names: 'alice' } });
    });

    test('should tell the local player what to do: to get ready, to pick the settings, or to read the ones of the first player', () => {
        // Given: no settings
        start.follow(['alice', 'bob']);
        expect(startText(start)).toEqual({ key: 'rooms.start.prompt' });

        // When
        start.onSetup('alice', 'long');

        // Then
        expect(startText(start)).toEqual({ key: 'rooms.start.agree', params: { name: 'alice' } });

        // When
        start.follow([null, 'bob']);

        // Then
        expect(startText(start)).toEqual({ key: 'rooms.start.pick' });
    });
});
