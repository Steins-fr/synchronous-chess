import { ComponentFixture, TestBed } from '@angular/core/testing';
import { stateText } from '../../helpers/infection-texts.helper';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DeviceView, InfectionDeviceComponent } from './infection-device.component';

const UNKNOWN: DeviceView = { state: null, infected: false, note: { key: 'infection.table.device.unknown' } };
const readDevice = (infected: boolean): DeviceView => ({
    state: stateText({ infected, vaccines: 2 }), infected, note: { key: 'infection.table.device.read', params: { time: '1:02', contacts: 1, healings: 0 } },
});

describe('InfectionDeviceComponent', () => {
    let fixture: ComponentFixture<InfectionDeviceComponent>;
    let used: number;
    let agreed: boolean[];

    const host = (): HTMLElement => fixture.nativeElement;
    const reading = (): string | undefined => host().querySelector('#reading')?.textContent?.replace(/\s+/g, ' ').trim();
    const buttons = (): HTMLButtonElement[] => Array.from(host().querySelectorAll('button'));
    const names = (): Array<[string | undefined, boolean]> => buttons().map((button: HTMLButtonElement) => [button.textContent?.trim(), button.disabled]);

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    /** The confirmation waits a moment, for a double click */
    async function confirm(): Promise<void> {
        await vi.waitFor(() => expect(names()[0]).toEqual(['Use it', false]));
        await click('Use it');
    }

    async function click(name: string): Promise<void> {
        (buttons().find((button: HTMLButtonElement) => button.textContent?.trim() === name) as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(InfectionDeviceComponent);
        [used, agreed] = [0, []];
        fixture.componentInstance.heal.subscribe(() => used++);
        fixture.componentInstance.agree.subscribe((agreement: boolean) => agreed.push(agreement));
        await show({ device: UNKNOWN, canMove: true, canHeal: true, agreements: 0, players: 5 });
    });

    test('should tell what the player read of its device, and what happened since', async () => {
        expect(reading()).toEqual('You do not know your state. The check room tells it to you, once.');
        await show({ device: readDevice(true) });
        expect(reading()).toEqual('Infected, 2 vaccines Read at 1:02. Since then: 1 contact, 0 vaccines used.');
        expect(host().querySelector('.badge-loss')).not.toBeNull();
        await show({ device: readDevice(false) });
        expect(reading()).toMatch(/^Healthy, 2 vaccines/);
        expect(host().querySelector('.badge-win')).not.toBeNull();
    });

    test('should use a vaccine once confirmed only', async () => {
        await click('Use a vaccine');
        expect(names()).toEqual([['Use it', true], ['Cancel', false], ['End the match (0/5)', false]]);
        await click('Cancel');
        expect([names()[0], used]).toEqual([['Use a vaccine', false], 0]);

        await click('Use a vaccine');
        await click('Use it');
        expect(used).toBe(0);
        await confirm();
        expect([names()[0], used]).toEqual([['Use a vaccine', false], 1]);
    });

    test('should ask again once a vaccine could not be used meanwhile', async () => {
        await click('Use a vaccine');
        await show({ canHeal: false });
        expect(names()[0]).toEqual(['Use a vaccine', true]);
        await show({ canHeal: true });
        expect(names()[0]).toEqual(['Use a vaccine', false]);
    });

    test('should agree to end the match, or not anymore', async () => {
        await click('End the match (0/5)');
        await show({ agreeing: true, agreements: 1 });
        expect(buttons()[1].getAttribute('aria-pressed')).toEqual('true');
        await click('End asked (1/5)');
        expect(agreed).toEqual([true, false]);
        await show({ canMove: false });
        expect(names()[1]).toEqual(['End asked (1/5)', true]);
    });
});
