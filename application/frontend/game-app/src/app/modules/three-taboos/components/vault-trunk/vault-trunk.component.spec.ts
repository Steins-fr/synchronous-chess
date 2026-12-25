import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TrunkComponent } from '@app/modules/game-table/components/trunk/trunk.component';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Trunk } from '../../classes/rules/attack';
import { TrunkView } from '../../helpers/turn-view';
import { VaultTrunkComponent } from './vault-trunk.component';

const VIEW: TrunkView = { trunk: Trunk.LEFT, open: false, amount: null, secret: false, forced: false, bare: false };

describe('VaultTrunkComponent', () => {
    let fixture: ComponentFixture<VaultTrunkComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const button = (): HTMLButtonElement | null => host().querySelector('button');
    const holds = (): string | undefined => host().querySelector('.holds')?.textContent;
    /** The trunk drawn: open or not, its money, the money of a bundle */
    const drawn = (): [boolean, number, number] => {
        const trunk: TrunkComponent = fixture.debugElement.query(By.directive(TrunkComponent)).componentInstance;
        return [trunk.open(), trunk.amount(), trunk.bundle()];
    };

    async function show(view: Partial<TrunkView>, inputs: Record<string, unknown> = {}): Promise<void> {
        fixture.componentRef.setInput('view', { ...VIEW, ...view });
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(() => {
        fixture = TestBed.createComponent(VaultTrunkComponent);
    });

    test('should show a trunk shut whose money nobody else knows, without button for who does not attack', async () => {
        // When
        await show({});

        // Then
        expect(host().dataset['place']).toEqual('left');
        expect(host().dataset['open']).toEqual('false');
        expect(host().textContent).toContain('Left trunk');
        expect(holds()).toEqual('?');
        expect(host().textContent).not.toContain('Only you see it');
        expect(drawn()).toEqual([false, 0, 10]);
        expect(button()).toBeNull();
    });

    test('should tell the defender what it put in it, the trunk drawn shut', async () => {
        // When
        await show({ trunk: Trunk.RIGHT, amount: 60, secret: true });

        // Then
        expect(host().dataset['place']).toEqual('right');
        expect(host().textContent).toContain('Right trunk');
        expect(holds()).toEqual('60 million');
        expect(host().textContent).toContain('Only you see it');
        expect(drawn()).toEqual([false, 0, 10]);
    });

    test('should show the money left in a trunk open, in the bundles given', async () => {
        // When
        await show({ open: true, amount: 140 }, { bundle: 20 });

        // Then
        expect(host().dataset['open']).toEqual('true');
        expect(holds()).toEqual('140 million');
        expect(drawn()).toEqual([true, 140, 20]);

        // When: opened, the defender revealing its split later
        await show({ open: true, amount: null });

        // Then
        expect(holds()).toEqual('?');
        expect(drawn()).toEqual([true, 0, 20]);

        // When: emptied
        await show({ open: true, amount: 0 });

        // Then
        expect(holds()).toEqual('0 million');
    });

    test('should let the attacker open it, then close it', async () => {
        // Given
        const turned = vi.fn();
        fixture.componentInstance.turned.subscribe(turned);

        // When
        await show({}, { attacking: true, canAct: true });

        // Then
        expect(button()?.textContent).toEqual('Open');
        expect(button()?.getAttribute('aria-label')).toEqual('Open the left trunk');
        expect(button()?.getAttribute('aria-expanded')).toEqual('false');

        // When
        button()?.click();

        // Then
        expect(turned).toHaveBeenCalledOnce();

        // When
        await show({ trunk: Trunk.RIGHT, open: true, amount: 40 });
        button()?.click();

        // Then
        expect(button()?.textContent).toEqual('Close');
        expect(button()?.getAttribute('aria-label')).toEqual('Close the right trunk');
        expect(button()?.getAttribute('aria-expanded')).toEqual('true');
        expect(turned).toHaveBeenCalledTimes(2);
    });

    test('should keep the place of its button while the attacker may not act', async () => {
        // Given
        const turned = vi.fn();
        fixture.componentInstance.turned.subscribe(turned);

        // When
        await show({}, { attacking: true });
        button()?.click();

        // Then: it keeps the focus of the act on its way
        expect([button()?.getAttribute('aria-disabled'), button()?.disabled]).toEqual(['true', false]);
        expect(turned).not.toHaveBeenCalled();
    });

    test('should strain while its lock is forced, then blow some dust when it held nothing', async () => {
        // When
        await show({ forced: true });

        // Then
        expect([host().classList.contains('forced'), host().querySelectorAll('.dust').length]).toEqual([true, 0]);

        // When
        await show({ open: true, bare: true, amount: 0 });

        // Then
        expect([host().classList.contains('forced'), host().querySelectorAll('.dust').length]).toEqual([false, 3]);

        // When it held some money, taken since
        await show({ open: true, bare: false, amount: 0 });

        // Then
        expect(host().querySelectorAll('.dust')).toHaveLength(0);
    });
});
