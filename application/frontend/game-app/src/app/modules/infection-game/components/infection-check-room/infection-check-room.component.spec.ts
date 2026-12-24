import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { CheckRoomState, InfectionCheckRoomComponent } from './infection-check-room.component';

describe('InfectionCheckRoomComponent', () => {
    let fixture: ComponentFixture<InfectionCheckRoomComponent>;

    const host = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string | undefined => host().querySelector(selector)?.textContent?.trim();
    const button = (): HTMLButtonElement | null => host().querySelector('button');
    /** Its text, its clock, then its button and whether it waits */
    const shown = (): unknown[] => [text('.room-text'), text('#room-clock'), text('button'), button()?.disabled];

    async function show(inputs: Record<string, unknown>): Promise<void> {
        Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
        await fixture.whenStable();
    }

    beforeEach(() => {
        fixture = TestBed.createComponent(InfectionCheckRoomComponent);
    });

    test('should tell a spectator who is in, without button', async () => {
        await show({ state: CheckRoomState.FREE });
        expect(shown()).toEqual(['The check room is free', undefined, undefined, undefined]);
        await show({ state: CheckRoomState.HELD, name: 'bob', left: 12, timeLeft: 0.4 });
        expect(shown()).toEqual(['bob is in the check room', '12 s', undefined, undefined]);
        expect(host().querySelector<HTMLElement>('#room-clock')?.style.getPropertyValue('--clock-left')).toEqual('0.4');
    });

    test('should let a player in, once', async () => {
        const enter = vi.fn();
        fixture.componentInstance.enter.subscribe(enter);
        await show({ state: CheckRoomState.FREE, playing: true });
        expect(shown()).toEqual(['The check room is free', undefined, 'Check', true]);

        await show({ canEnter: true });
        button()?.click();
        expect(enter).toHaveBeenCalledOnce();

        await show({ canEnter: false, used: true });
        expect(shown()).toEqual(['The check room is free', undefined, 'Check used', true]);
    });

    test('should be left once the device is read', async () => {
        const leave = vi.fn();
        fixture.componentInstance.leave.subscribe(leave);
        await show({ state: CheckRoomState.READING, playing: true, left: 30 });
        expect(shown()).toEqual(['Reading your device…', '30 s', 'Leave', true]);

        await show({ state: CheckRoomState.READ, left: 15, canLeave: true });
        expect(shown()).toEqual(['You are in the check room', '15 s', 'Leave', false]);
        button()?.click();
        expect(leave).toHaveBeenCalledOnce();
    });
});
