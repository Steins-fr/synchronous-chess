import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { InfectionRoomComponent, IsolatedRoomView } from './infection-room.component';

const OPEN: IsolatedRoomView = { names: [], closed: false, left: 0, timeLeft: 0, mine: false, canEnter: false, canClose: false, canLeave: false };

describe('InfectionRoomComponent', () => {
    let fixture: ComponentFixture<InfectionRoomComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const clean = (part: Element | null): string | undefined => part?.textContent?.trim();
    const texts = (): Array<string | undefined> => ['.room-title', '.room-players', '.room-count', '.room-clock'].map((selector: string) => clean(host().querySelector(selector)));
    /** Its buttons, by the name read aloud, and whether they wait */
    const buttons = (): Array<[string | undefined, boolean]> => Array.from(host().querySelectorAll('button'), (button: HTMLButtonElement) =>
        [button.getAttribute('aria-label') ?? clean(button), button.disabled]);

    async function show(view: Partial<IsolatedRoomView>, playing: boolean = true): Promise<void> {
        fixture.componentRef.setInput('view', { ...OPEN, ...view });
        fixture.componentRef.setInput('playing', playing);
        await fixture.whenStable();
    }

    beforeEach(() => {
        fixture = TestBed.createComponent(InfectionRoomComponent);
        fixture.componentRef.setInput('room', 1);
        fixture.componentRef.setInput('places', 3);
    });

    test('should tell a spectator who is in and whether the door is closed, without button', async () => {
        await show({}, false);
        expect([host().id, texts(), buttons()]).toEqual(['isolated-room-1', ['Isolated room 2', 'Nobody', '0/3', undefined], []]);
        await show({ names: ['alice', 'bob'], closed: true, left: 90, timeLeft: 0.75 }, false);
        expect([texts(), buttons()]).toEqual([['Isolated room 2, closed', 'alice, bob', undefined, '1:30'], []]);
        expect(host().querySelector<HTMLElement>('.room-clock')?.style.getPropertyValue('--clock-left')).toEqual('0.75');
    });

    test.each<[string, Partial<IsolatedRoomView>, Array<[string, boolean]>]>([
        ['one it can not enter', {}, [['Enter isolated room 2', true]]],
        ['an open one', { canEnter: true }, [['Enter isolated room 2', false]]],
        ['its own, alone in it', { mine: true, canLeave: true }, [['Close the door', true], ['Leave', false]]],
        ['its own, not alone', { mine: true, canLeave: true, canClose: true }, [['Close the door', false], ['Leave', false]]],
        ['its own, closed', { mine: true, canLeave: true, closed: true }, [['Talk', false], ['Leave', false]]],
        ['its own, a message being sent', { mine: true, closed: true }, [['Talk', false], ['Leave', true]]],
    ])('should offer a player what it may do of %s', async (_, view, expected) => {
        await show(view);
        expect(buttons()).toEqual(expected);
    });

    test('should tell each click', async () => {
        const calls: string[] = [];
        const { enter, closeDoor, leave, talk } = fixture.componentInstance;
        Object.entries({ enter, closeDoor, leave, talk }).forEach(([name, output]) => output.subscribe(vi.fn(() => calls.push(name))));
        for (const view of [{ canEnter: true }, { mine: true, canClose: true, canLeave: true }, { mine: true, closed: true, canLeave: true }]) {
            await show(view);
            host().querySelectorAll('button').forEach((button: HTMLButtonElement) => button.click());
        }
        expect(calls).toEqual(['enter', 'closeDoor', 'leave', 'talk', 'leave']);
    });
});
