import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test } from 'vitest';
import { TABOO_REVEAL } from '../../helpers/turn-view';
import { VaultDoorsComponent } from './vault-doors.component';

describe('VaultDoorsComponent', () => {
    let fixture: ComponentFixture<VaultDoorsComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    /** How the doors move */
    const moves = (): ReadonlyArray<string> => ['shutting', 'parting', 'sudden'].filter((name: string) => host().classList.contains(name));

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    function create(settled: number = 2000): void {
        TestBed.configureTestingModule({ providers: [{ provide: TABOO_REVEAL, useValue: { suspense: 1, opened: 1, settled } }] });
        fixture = TestBed.createComponent(VaultDoorsComponent);
    }

    beforeEach(() => TestBed.resetTestingModule());

    test('should part on a turn, then shut at the end of the time to read it', async () => {
        // Given
        create();

        // When
        await show({});

        // Then
        expect(moves()).toEqual(['parting']);
        expect(host().getAttribute('aria-hidden')).toEqual('true');
        expect(host().querySelectorAll('.door')).toHaveLength(2);

        // When
        await show({ shutting: true });

        // Then
        expect(moves()).toEqual(['shutting']);
        expect(host().style.getPropertyValue('--shut-delay')).toEqual('1700ms');
    });

    test('should shut at once on a turn read faster than they move', async () => {
        create(40);
        await show({ shutting: true });
        expect(host().style.getPropertyValue('--shut-delay')).toEqual('0ms');
    });

    test('should tell the sudden death on a band', async () => {
        // Given
        create();
        await show({});
        expect(host().querySelector('.band')).toBeNull();

        // When
        await show({ sudden: true });

        // Then
        expect(moves()).toEqual(['parting', 'sudden']);
        expect(host().querySelector('.band')?.textContent).toEqual('Sudden death');
    });

    test('should rain banknotes on a match won', async () => {
        // Given
        create();
        await show({});
        expect(host().querySelectorAll('.gold, .bundle')).toHaveLength(0);

        // When
        await show({ won: true });

        // Then
        expect(host().querySelectorAll('.gold')).toHaveLength(1);
        expect(host().querySelectorAll('.bundle')).toHaveLength(10);
    });
});
