import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { stateText } from '../../helpers/infection-texts.helper';
import { ContactSlot, InfectionSeatComponent } from './infection-seat.component';

describe('InfectionSeatComponent', () => {
    let fixture: ComponentFixture<InfectionSeatComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const clean = (part: Element): string => part.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    /** What it tells, each part apart */
    const told = (): string[] => Array.from(host().querySelectorAll('.player, .place > *, .known > *, .ready'), clean);
    /** Its buttons, by the name read aloud, and whether they wait */
    const buttons = (): Array<[string, boolean]> => Array.from(host().querySelectorAll('button'), (button: HTMLButtonElement) =>
        [button.getAttribute('aria-label') ?? clean(button), button.disabled]);
    const click = (name: string): void => (Array.from(host().querySelectorAll('button')).find((button: HTMLButtonElement) =>
        (button.getAttribute('aria-label') ?? clean(button)) === name) as HTMLButtonElement).click();

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(async () => {
        fixture = TestBed.createComponent(InfectionSeatComponent);
        await show({ seat: 2, name: null });
    });

    test('should show a free seat, taken by a click', async () => {
        const take = vi.fn();
        fixture.componentInstance.take.subscribe(take);
        expect([host().id, told(), buttons()]).toEqual(['seat-2', ['Free seat'], []]);

        await show({ canTake: true });
        click('Sit here');
        expect(take).toHaveBeenCalledOnce();
    });

    test('should be left by its player, or freed by the others once its player is away', async () => {
        const [leave, release] = [vi.fn(), vi.fn()];
        fixture.componentInstance.leave.subscribe(leave);
        fixture.componentInstance.release.subscribe(release);
        await show({ name: 'bob', ready: true, canLeave: true });
        expect(told()).toEqual(['bob', 'Ready']);
        click('Leave');

        await show({ away: true, ready: false, canLeave: false, canRelease: true });
        expect(told()).toEqual(['bob', 'Away']);
        click('Free the seat');
        expect([leave, release].map(({ mock }) => mock.calls.length)).toEqual([1, 1]);
    });

    test('should tell what the hall knows of its player', async () => {
        await show({ name: 'bob', contacts: 1, withMe: 0, checking: true, away: true });
        expect(told()).toEqual(['bob', 'In the check room', '1 contact']);
        await show({ contacts: 3, withMe: 2 });
        expect(told()).toEqual(['bob', 'In the check room', '3 contacts', '2 with you']);

        // Away, then back in an isolated room, the first one counted from 0
        await show({ checking: false, isolated: 0 });
        expect(told()).toEqual(['bob', 'Away', '3 contacts', '2 with you']);
        await show({ away: false });
        expect(told()).toEqual(['bob', 'Room 1', '3 contacts', '2 with you']);
    });

    test.each<[ContactSlot, Array<[string, boolean]>]>([
        [ContactSlot.NONE, []],
        [ContactSlot.FREE, [['Ask bob for a contact', false]]],
        [ContactSlot.CLOSED, [['Ask bob for a contact', true]]],
        [ContactSlot.REFUSED, [['Refused', true]]],
        [ContactSlot.MAKING, [['Contact…', true]]],
        [ContactSlot.ASKED, [['Withdraw the request to bob', false]]],
        [ContactSlot.ASKING, [['Accept the contact of bob', false], ['Refuse the contact of bob', false]]],
    ])('should offer the contact of a player: %s', async (contact, expected) => {
        await show({ name: 'bob', contact, canMove: true });
        expect(buttons()).toEqual(expected);
        expect(host().classList.contains('outline-2')).toBe(contact === ContactSlot.ASKING);

        // Every button waits for the page to act again
        await show({ canMove: false });
        expect(buttons()).toEqual(expected.map(([name]) => [name, true]));
    });

    test('should ask for a contact, withdraw it, accept or refuse the one asked', async () => {
        const { ask, withdraw, accept, refuse } = fixture.componentInstance;
        const calls: string[] = [];
        Object.entries({ ask, withdraw, accept, refuse }).forEach(([name, output]) => output.subscribe(() => calls.push(name)));

        await show({ name: 'bob', canMove: true, contact: ContactSlot.FREE });
        click('Ask bob for a contact');
        await show({ contact: ContactSlot.ASKED });
        click('Withdraw the request to bob');
        await show({ contact: ContactSlot.ASKING });
        click('Accept the contact of bob');
        click('Refuse the contact of bob');
        expect(calls).toEqual(['ask', 'withdraw', 'accept', 'refuse']);
    });

    test('should tell the device of its player once the match is over', async () => {
        await show({ name: 'bob', contacts: 2, state: stateText({ infected: true, vaccines: 1 }), infected: true, first: true });
        expect(told()).toEqual(['bob', 'Infected, 1 vaccine', 'First infected']);
        expect(host().querySelector('.known .text-app-loss')).not.toBeNull();

        await show({ state: stateText({ infected: false, vaccines: 2 }), infected: false, first: false, winning: true });
        expect(told()).toEqual(['bob', 'Winner', 'Healthy, 2 vaccines']);
        expect(host().querySelector('.known .text-app-win')).not.toBeNull();
    });
});
