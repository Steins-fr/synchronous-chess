import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { PrivatePayloads } from '@app/modules/private-conversations/classes/private-messages';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { configureMatch, getReady } from '@testing/match-start';
import { RevealTimer, revealTimer } from '@testing/reveal-timer';
import { RoomHub } from '@testing/room-hub';
import { TEST_GROUP } from '@testing/sra-test-group';
import { TestHelper } from '@testing/test.helper';
import { choiceFieldOption } from '@testing/text-field.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { IGGameSessionType, InfectionPayloads } from '../../classes/game-sessions/infection-messages';
import { InfectionSession } from '../../classes/game-sessions/infection-session';
import { InfectionGameState, InfectionPhase, InfectionResult } from '../../classes/rules/infection-game-state';
import { InfectionSetup, VictoryRule } from '../../classes/rules/infection-rules';
import { Standing } from '../../classes/rules/standings';
import { STATE_REVEAL, StateRevealTimes } from '../../helpers/state-reveal';
import { INFECTION_SESSION_OPTIONS, InfectionTableComponent } from './infection-table.component';

const PLAYERS: ReadonlyArray<string> = ['alice', 'bob', 'carol', 'dave', 'erin'];
const [ALICE, BOB, CAROL, DAVE, ERIN] = [0, 1, 2, 3, 4];
const SETUP: InfectionSetup = { length: 300, victory: VictoryRule.RANKING, threshold: 2 };
const SECOND: number = 1000;
/** The devices opened hold the table for a turn of the event loop */
const AT_ONCE: StateRevealTimes = { lead: 0, first: 0, device: 0, stay: 0 };
/** Each step of the devices opened told apart by its time, no other timer lasting as long */
const HELD: StateRevealTimes = { lead: 625, first: 1875, device: 375, stay: 1625 };
const FREE_ROOM = 'The check room is free';
const TOUCH = 'Touch the device of a player.';
const TOUCH_OR_CHECK = 'Touch the device of a player, or check yours.';
const ROOM_OPEN = 'Door open: with 2 players at least, you can close it.';
const ROOM_CLOSED = 'Door closed: only this room knows what you do and say.';
const ROOM_LEFT = 'Door open again: your device is being confirmed…';
const { ACCEPT, CONCLUDE, CONFIRM, SHARE, FINISH, SEALED } = IGGameSessionType;

type Payloads = InfectionPayloads & PrivatePayloads;
type Tamper = (message: AppMessage) => AppMessage;

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('InfectionTableComponent', { timeout: 30_000 }, () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    let hub: RoomHub<Payloads>;
    let fixture: ComponentFixture<InfectionTableComponent>;
    let rooms: Map<string, Room<Payloads>>;
    let others: Map<string, InfectionSession>;
    let reveal: StateRevealTimes;
    let visible: WritableSignal<boolean>;
    /** The clocks of the page, which the specs run themselves */
    let ticks: Map<unknown, () => void>;
    /** The participant of the page */
    let me: string;

    const element = (): HTMLElement => fixture.nativeElement;
    const clean = (part: Element | null): string => part?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const text = (selector: string): string => clean(element().querySelector(selector));
    const status = (): string => text('output');
    const nameOf = (button: HTMLButtonElement): string => button.getAttribute('aria-label') ?? clean(button);
    const button = (name: string, root: ParentNode = element()): HTMLButtonElement | undefined =>
        Array.from(root.querySelectorAll('button')).find((candidate: HTMLButtonElement) => nameOf(candidate) === name);
    const seatOf = (seat: number): HTMLElement | null => element().querySelector<HTMLElement>(`#seat-${ seat }`);
    /** What a seat tells, then its buttons, an asterisk for the ones waiting */
    const seat = (index: number): string => [
        ...Array.from(element().querySelectorAll(`#seat-${ index } :is(.player, .place > *, .known > *, .ready)`), clean),
        ...Array.from(element().querySelectorAll<HTMLButtonElement>(`#seat-${ index } button`), (candidate) => `[${ nameOf(candidate) }]${ candidate.disabled ? '*' : '' }`),
    ].join(' | ');
    const notebook = (): string[] => Array.from(element().querySelectorAll('#notebook li'), clean);
    const history = (): string[] => fixture.componentInstance.history().map(translated);
    const rows = (): string[] => Array.from(element().querySelectorAll('#standings tbody tr'), (row: Element) => Array.from(row.children, clean).join(' | '));
    const session = (): InfectionSession => TestHelper.cast<{ session(): InfectionSession }>(fixture.componentInstance).session();
    const game = (): InfectionGameState => session().game() as InfectionGameState;
    const of = (name: string): InfectionSession => others.get(name) as InfectionSession;
    const messagesOf = (type: IGGameSessionType, from: string): AppMessage[] => hub.delivered.filter((message: AppMessage) => message.type === type && message.from === from);

    async function until(check: () => boolean): Promise<void> {
        await eventually(async () => {
            await fixture.whenStable();
            expect(check(), `status: ${ status() } | phase: ${ session().game()?.phase() } | awaited: ${ session().awaited() } | held: ${ hub.held.map(({ from, type }) => `${ from } ${ type }`) }`).toBe(true);
        });
    }

    async function click(name: string, root?: ParentNode): Promise<void> {
        (button(name, root) as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    /** The clocks of the page tick */
    async function tick(): Promise<void> {
        [...ticks.values()].forEach((run: () => void) => run());
        await fixture.whenStable();
    }

    /** The clock of the page is there, in seconds since the start of the match, the chain not told anything meanwhile */
    async function pageAt(seconds: number): Promise<void> {
        vi.spyOn(session().clock, 'now').mockReturnValue(game().startedAt + seconds * SECOND);
        await tick();
    }

    /** The page of Alice, or of another participant, the others in the room, Zoe watching */
    async function table(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        TestBed.configureTestingModule({
            providers: [
                { provide: INFECTION_SESSION_OPTIONS, useValue: { cipher } }, { provide: STATE_REVEAL, useValue: reveal }, MatchLeaveWarning,
                { provide: PageVisibilityService, useValue: { visible } }, { provide: ReducedMotionService, useValue: { reduced: signal(false) } },
            ],
        });
        fixture = TestBed.createComponent(InfectionTableComponent);
        for (const name of [...PLAYERS, 'zoe']) {
            const room: Room<Payloads> = hub.room(name, tampers[name]);
            rooms.set(name, room);
            if (name === me) {
                fixture.componentRef.setInput('room', room);
                await fixture.whenStable();
            } else {
                others.set(name, new InfectionSession(room, { cipher }));
            }
        }
        await fixture.whenStable();
    }

    async function seated(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        if (rooms.size === 0) {
            await table(tampers);
        }
        PLAYERS.forEach((name: string, index: number) => (name === me ? session() : of(name)).takeSeat(index));
        await until(() => [session(), ...others.values()].every((page: InfectionSession) => page.matchStart.players().length === PLAYERS.length));
    }

    async function everyoneReady(): Promise<void> {
        getReady([...others.values(), session()]);
        await until(() => session().started());
    }

    /** The players meet in the hall */
    async function meeting(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        await seated(tampers);
        await configureMatch([session(), ...others.values()], SETUP);
        await everyoneReady();
        await until(() => [session(), ...others.values()].every((page: InfectionSession) => page.game() !== null));
    }

    /** A player asks for a contact: its number, once the page knows it */
    async function asked(from: number, to: number): Promise<number> {
        await of(PLAYERS[from]).askContact(to);
        const find = () => game().hall.requests().find((request) => request.from === from && request.to === to);
        await until(() => find() !== undefined);
        return find()?.id as number;
    }

    /** Two players of the other pages touch each other */
    async function met(from: number, to: number): Promise<void> {
        const count = (): number => messagesOf(CONFIRM, PLAYERS[to]).length;
        const before: number = count();
        await of(PLAYERS[to]).acceptContact(await asked(from, to));
        await until(() => count() === before + 1);
    }

    /** The page of Alice is reloaded: the chain comes again */
    async function reload(): Promise<void> {
        const former: AppMessage[] = [...hub.delivered];
        fixture.destroy();
        hub.close(rooms.get('alice') as Room<Payloads>);
        fixture = TestBed.createComponent(InfectionTableComponent);
        const room: Room<Payloads> = hub.room('alice');
        fixture.componentRef.setInput('room', room);
        await fixture.whenStable();
        hub.replay(room, former);
    }

    /** The time of the match is over, on the chain: every page discloses its contacts, then opens the draw */
    async function timeOver(): Promise<void> {
        hub.time += SETUP.length * SECOND;
        of(PLAYERS.find((name: string) => others.has(name)) as string).claimTimeout();
        await until(() => game().phase() !== InfectionPhase.PLAYING);
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<Payloads>();
        [rooms, others, ticks] = [new Map(), new Map(), new Map()];
        [reveal, visible, me] = [AT_ONCE, signal(true), 'alice'];
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        const [setClock, clearClock] = [globalThis.setInterval, globalThis.clearInterval];
        vi.spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, delay: number) => {
            if (delay !== SECOND) {
                return setClock(run, delay);
            }
            const id = Symbol('clock');
            ticks.set(id, run);
            return id;
        }) as unknown as typeof setInterval);
        vi.spyOn(globalThis, 'clearInterval').mockImplementation((id: unknown) => {
            if (!ticks.delete(id)) {
                clearClock(id as number);
            }
        });
    });

    afterEach(() => {
        others.forEach((page: InfectionSession) => page.destroy());
        fixture?.destroy();
        vi.restoreAllMocks();
    });

    describe('before the match', () => {
        test('should seat the players, 5 at least, the first one picking the settings', async () => {
            // Given
            await table();
            expect([status(), text('#hall'), text('#notebook')]).toEqual(['0 players seated: the match starts with 5 at least.', '', '']);
            expect(seat(3)).toEqual('Free seat | [Sit here]');

            // When
            await click('Sit here', seatOf(0) as HTMLElement);
            await until(() => status() === '1 player seated: the match starts with 5 at least.');
            expect(seat(0)).toEqual('alice | [Leave]');
            choiceFieldOption(element(), 'Time of the match', '5 min').click();
            await until(() => session().matchStart.setup().length === 300);
            choiceFieldOption(element(), 'Vaccines to have', '3 vaccines').click();
            await until(() => session().matchStart.setup().threshold === 3);
            choiceFieldOption(element(), 'Who wins', 'Half the players').click();
            await until(() => session().matchStart.setup().victory === VictoryRule.HALF);
            expect(choiceFieldOption(element(), 'Vaccines to have', '4 vaccines').disabled).toBe(false);

            // The ranking alone counts no vaccines
            choiceFieldOption(element(), 'Who wins', 'Ranking').click();
            await until(() => choiceFieldOption(element(), 'Vaccines to have', '4 vaccines').disabled);

            // Then
            await click('Leave', seatOf(0) as HTMLElement);
            await until(() => seat(0) === 'Free seat | [Sit here]');
            await click('Sit here', seatOf(3) as HTMLElement);
            await until(() => seat(3) === 'alice | [Leave]');
        });

        test('should free the seat of a player away', async () => {
            await seated();
            expect(status()).toEqual('Pick the settings, then click Ready.');
            hub.leave(rooms.get('bob') as Room<Payloads>);
            await until(() => seat(1) === 'bob | Away | [Free the seat]');
            await click('Free the seat');
            await until(() => status() === '4 players seated: the match starts with 5 at least.');
        });

        test('should let the host free the first seat, its player away, every seat taken', async () => {
            // Given
            me = 'zoe';
            hub.sequencer.set('zoe');
            await seated();
            ['frank', 'grace', 'heidi'].forEach((name: string, index: number) => {
                const room: Room<Payloads> = hub.room(name);
                rooms.set(name, room);
                others.set(name, new InfectionSession(room, { cipher }));
                hub.replay(room);
                of(name).takeSeat(PLAYERS.length + index);
            });
            await until(() => session().matchStart.players().length === 8);

            // When
            hub.leave(rooms.get('alice') as Room<Payloads>);
            await until(() => seat(0) === 'alice | Away | [Free the seat]');
            await click('Free the seat');

            // Then
            await until(() => session().matchStart.players().length === 7);
        });

        test('should tell the players the draw waits for, then the ones away', async () => {
            await seated();
            hub.hold('bob');
            getReady([session(), ...[...others].filter(([name]) => name !== 'bob').map(([, page]) => page)]);
            hub.release();
            getReady([of('bob')]);
            hub.hold('bob');
            await until(() => status() === 'The first infected are drawn: waiting for bob.');
            expect([text('#match-clock'), text('#first-infected'), text('#hall')]).toEqual(['0:45', '1 or 2 first infected', '']);
            // The seats left free wait for the end of the match
            expect([seatOf(5), seat(1)]).toEqual([null, 'bob']);

            hub.leave(rooms.get('bob') as Room<Payloads>);
            await until(() => status() === 'Waiting for bob to come back…');
        });
    });

    describe('in the hall', () => {
        test('should show the hall to a player, its device unknown', async () => {
            await meeting();
            await pageAt(0);
            expect(status()).toEqual(TOUCH_OR_CHECK);
            expect([text('#first-infected'), text('#victory'), text('#match-clock'), text('.room-text'), text('#last-event')])
                .toEqual(['1 or 2 first infected', 'To win: first of the ranking', '5:00', FREE_ROOM, '']);
            expect(text('#reading')).toEqual('You do not know your state. The check room tells it to you, once.');
            expect([seat(0), seat(1)]).toEqual(['alice | 0 contacts', 'bob | 0 contacts | [Ask bob for a contact]']);
            expect(notebook()).toEqual(['Your contacts, your vaccines used and your check will be here.']);
        });

        test('should show it to a spectator, without device, notebook nor contact', async () => {
            me = 'zoe';
            await meeting();
            await met(ALICE, BOB);
            await until(() => text('#last-event') === '0:00 · alice and bob: contact');
            expect(status()).toEqual('The players meet in the hall.');
            expect([seat(0), seat(2)]).toEqual(['alice | 1 contact', 'carol | 0 contacts']);
            expect(['app-infection-device', '#notebook', '#check-room button'].map((selector: string) => element().querySelector(selector))).toEqual([null, null, null]);
        });

        test('should ask for a contact, or withdraw it', async () => {
            await meeting();
            await click('Ask bob for a contact');
            await until(() => seat(1) === 'bob | 0 contacts | [Withdraw the request to bob]');
            expect(status()).toEqual('You asked bob for a contact…');
            await click('Withdraw the request to bob');
            await until(() => seat(1) === 'bob | 0 contacts | [Ask bob for a contact]');
        });

        test('should not ask again a player who refused, for a moment', async () => {
            await meeting();
            await click('Ask bob for a contact');
            await until(() => game().hall.requests().length === 1);
            of('bob').refuseContact(0);
            await until(() => seat(1) === 'bob | 0 contacts | [Refused]*');
            await pageAt(10);
            expect(seat(1)).toEqual('bob | 0 contacts | [Ask bob for a contact]');
        });

        test('should accept the contact of a player, or refuse it', async () => {
            await meeting();
            await asked(BOB, ALICE);
            expect(status()).toEqual('bob asks you for a contact.');
            await asked(CAROL, ALICE);
            expect(status()).toEqual('bob, carol ask you for a contact.');
            expect(seat(1)).toEqual('bob | 0 contacts | [Accept the contact of bob] | [Refuse the contact of bob]');

            await click('Refuse the contact of carol');
            await until(() => status() === 'bob asks you for a contact.');
            // The contact is made once Bob concluded it
            hub.hold('bob');
            await click('Accept the contact of bob');
            await until(() => status() === 'Contact with bob…');
            expect([seat(1), seat(2)]).toEqual(['bob | 0 contacts | [Contact…]*', 'carol | 0 contacts | [Ask carol for a contact]*']);
            expect([button('Use a vaccine')?.disabled, button('Check')?.disabled]).toEqual([true, true]);

            hub.release();
            await until(() => seat(1) === 'bob | 1 contact | 1 with you | [Ask bob for a contact]');
            expect(notebook()).toEqual(['0:00 · Contact with bob']);
            expect(text('#last-event')).toEqual('0:00 · bob and alice: contact');
        });

        test('should tell a contact it asked for being made, then let go once its time is over', async () => {
            await meeting({ bob: (message: AppMessage) => message.type === ACCEPT ? { ...message, payload: { ...message.payload as object, seal: { nonce: 'a'.repeat(24), tag: 'a'.repeat(64), data: '', keys: ['a'.repeat(64)] } } } : message });
            await click('Ask bob for a contact');
            await until(() => game().hall.requests().length === 1);
            await of('bob').acceptContact(0);
            await until(() => status() === 'Contact with bob…');

            // By the clock of the page first, then by the chain
            await pageAt(10);
            expect(status()).toEqual(TOUCH_OR_CHECK);
            hub.time += 10 * SECOND;
            of('carol').heal();
            await until(() => notebook().join() === '0:10 · Contact with bob not made');
        });

        test('should not offer a contact with a player away, nor one asked too long ago', async () => {
            await meeting();
            await asked(BOB, ALICE);
            await click('Ask erin for a contact');
            await until(() => game().hall.requests().length === 2);
            hub.leave(rooms.get('erin') as Room<Payloads>);
            await until(() => status() === 'bob asks you for a contact.');
            hub.leave(rooms.get('bob') as Room<Payloads>);
            await until(() => status() === TOUCH_OR_CHECK);
            hub.back(rooms.get('bob') as Room<Payloads>);
            await until(() => status() === 'bob asks you for a contact.');
            await pageAt(20);
            expect([status(), seat(1)]).toEqual([TOUCH_OR_CHECK, 'bob | 0 contacts | [Ask bob for a contact]']);
            hub.leave(rooms.get('bob') as Room<Payloads>);
            await until(() => seat(1) === 'bob | Away | 0 contacts | [Ask bob for a contact]*');
        });

        test('should use a vaccine, as many times as the player may have some', async () => {
            await meeting();
            for (let use = 1; use < PLAYERS.length; use++) {
                await until(() => button('Use a vaccine')?.disabled === false);
                await click('Use a vaccine');
                await until(() => button('Use it')?.disabled === false);
                await click('Use it');
                await until(() => notebook().length === use && notebook()[0].endsWith('Vaccine used'));
            }
            await until(() => session().canMove());
            expect(button('Use a vaccine')?.disabled).toBe(true);
        });

        test('should leave a page without its secrets out of the match, what it read lost too', async () => {
            await meeting();
            await click('Check');
            await until(() => status() === 'Read your device: nobody else sees it.');
            sessionStorage.clear();
            await reload();
            // The time of the chain comes with its next message
            of('carol').heal();
            await until(() => status() === 'This page lost the secrets of your device: you cannot act in this match anymore.');
            expect(seat(1)).toEqual('bob | 0 contacts | [Ask bob for a contact]*');
            // In the room, the page may still be about to read it
            expect(text('#reading')).toEqual('You do not know your state. The check room tells it to you, once.');
            await pageAt(15);
            expect(text('#reading')).toEqual('Your check is used, and this page did not read your device.');
        });
    });

    describe('in the check room', () => {
        test('should read the device of the player, alone in the room, then what happened since', async () => {
            await meeting();
            await pageAt(0);
            PLAYERS.slice(1).forEach((name: string) => hub.hold(name));
            await click('Check');
            await until(() => status() === 'Your device is being read…' && hub.held.some(({ type }) => type === SHARE));
            expect([text('.room-text'), text('#room-clock'), button('Leave')?.disabled, button('Use a vaccine')?.disabled]).toEqual(['Reading your device…', '30 s', true, true]);
            expect(notebook()).toEqual(['0:00 · Check room']);
            expect(text('#reading')).toEqual('You do not know your state. The check room tells it to you, once.');

            hub.release();
            await until(() => status() === 'Read your device: nobody else sees it.');
            const state: string = text('#reading .badge');
            expect(state).toMatch(/^(Healthy|Infected), 0 vaccines$/);
            expect(text('#reading')).toEqual(`${ state } Read at 0:00. Since then: 0 contacts, 0 vaccines used.`);
            expect([text('.room-text'), text('#room-clock'), seat(0)]).toEqual(['You are in the check room', '15 s', 'alice | In the check room | 0 contacts']);
            expect(seat(1)).toEqual('bob | 0 contacts | [Ask bob for a contact]*');

            await click('Leave', element().querySelector('#check-room') as HTMLElement);
            await until(() => text('.room-text') === FREE_ROOM);
            expect([status(), button('Check used')?.disabled]).toEqual([TOUCH, true]);
            await of('bob').acceptContact((await askedByMe(BOB)));
            await until(() => text('#reading').endsWith('Since then: 1 contact, 0 vaccines used.'));
            expect(notebook()).toEqual(['0:00 · Contact with bob', `0:00 · Checked: ${ state.toLowerCase() }`]);
        });

        /** The page asks a player for a contact */
        async function askedByMe(player: number): Promise<number> {
            await click(`Ask ${ PLAYERS[player] } for a contact`);
            await until(() => game().hall.requests().length === 1);
            return game().hall.requests()[0].id;
        }

        test('should tell another player in the room, until its time is over', async () => {
            await meeting();
            await pageAt(0);
            of('bob').enterCheck();
            await until(() => game().visit()?.readAt !== undefined && game().visit()?.readAt !== null);
            expect([text('.room-text'), text('#room-clock'), seat(1)]).toEqual(['bob is in the check room', '15 s', 'bob | In the check room | 0 contacts | [Ask bob for a contact]*']);
            expect(button('Check')?.disabled).toBe(true);
            await pageAt(15);
            expect([text('.room-text'), button('Check')?.disabled]).toEqual([FREE_ROOM, false]);
        });

        test('should tell a device another player forged', async () => {
            // Given the page of Bob giving two states no rule gives, Alice confirming the contact
            await meeting({ bob: (message: AppMessage) => message.type === CONCLUDE
                ? { ...message, payload: { ...message.payload as object, states: (message.payload as { states: string[][] }).states.map(([c1]: string[]) => [c1, '4']) } } : message });
            await asked(BOB, ALICE);
            await click('Accept the contact of bob');
            await until(() => game().hall.inProgress()[0]?.concluded === true);
            hub.send({ from: 'alice', type: CONFIRM, payload: { game: 0, attempt: 0, contact: 0 } });
            await until(() => notebook().join() === '0:00 · Contact with bob');

            // When
            await click('Check');
            await until(() => session().reading() !== null);

            // Then
            expect(text('#reading')).toEqual('Your device cannot be read: another player cheated on a contact.');
            expect(notebook()[0]).toEqual('0:00 · Check room');
        });
    });

    describe('in the isolated rooms', () => {
        /** A room: its texts, then its buttons, an asterisk for the ones waiting */
        const isolated = (index: number = 0): string => [
            ...['.room-title', '.room-players', '.room-count', '.room-clock'].map((selector: string) => text(`#isolated-room-${ index } ${ selector }`)).filter(Boolean),
            ...Array.from(element().querySelectorAll<HTMLButtonElement>(`#isolated-room-${ index } button`), (candidate) => `[${ nameOf(candidate) }]${ candidate.disabled ? '*' : '' }`),
        ].join(' | ');

        /** Another player enters the room */
        async function entered(player: number): Promise<void> {
            of(PLAYERS[player]).enterRoom(0);
            await until(() => game().rooms.places()[player] === 0);
            await fixture.whenStable();
        }

        /** Alice and Bob in the room, its door closed by Alice */
        async function closedWithBob(): Promise<void> {
            await pageAt(0);
            await entered(BOB);
            await click('Enter isolated room 1');
            await until(() => button('Close the door')?.disabled === false);
            await click('Close the door');
            await until(() => status() === ROOM_CLOSED);
        }

        test('should let the player in a room, then close its door, once there with another one', async () => {
            await meeting();
            expect(isolated()).toEqual('Isolated room 1 | Nobody | 0/3 | [Enter isolated room 1]');
            expect(isolated(1)).toEqual('');
            await click('Enter isolated room 1');
            await until(() => status() === ROOM_OPEN && session().canMove());
            expect(isolated()).toEqual('Isolated room 1 | alice | 1/3 | [Close the door]* | [Leave]');
            // It touches nobody there, nor checks its device
            expect([seat(0), seat(1), button('Check')?.disabled]).toEqual(['alice | Room 1 | 0 contacts', 'bob | 0 contacts | [Ask bob for a contact]*', true]);

            await entered(BOB);
            expect([isolated(), seat(1)]).toEqual([
                'Isolated room 1 | alice, bob | 2/3 | [Close the door] | [Leave]', 'bob | Room 1 | 0 contacts | [Ask bob for a contact]*',
            ]);
            await click('Leave', element().querySelector('#isolated-room-0') as HTMLElement);
            await until(() => status() === TOUCH_OR_CHECK);
            expect(isolated()).toEqual('Isolated room 1 | bob | 1/3 | [Enter isolated room 1]');
        });

        test('should show its places taken, then its door closed, to the players out of it', async () => {
            await meeting();
            await pageAt(0);
            await entered(BOB);
            await entered(CAROL);
            await entered(DAVE);
            expect(isolated()).toEqual('Isolated room 1 | bob, carol, dave | 3/3 | [Enter isolated room 1]*');
            of('bob').closeRoom();
            await until(() => isolated() === 'Isolated room 1, closed | bob, carol, dave | 2:00 | [Enter isolated room 1]*');
            expect(text('#last-event')).toEqual('0:00 · Isolated room 1 closed: bob, carol, dave');
            expect([seat(1), seat(4)]).toEqual(['bob | Room 1 | 0 contacts | [Ask bob for a contact]*', 'erin | 0 contacts | [Ask erin for a contact]']);
            await pageAt(30);
            expect(text('#isolated-room-0 .room-clock')).toEqual('1:30');
        });

        test('should let the players of a closed room meet, talk and use their vaccines, unseen by the others', async () => {
            await meeting();
            const asked: string[] = [];
            fixture.componentInstance.talk.subscribe((id: string) => asked.push(id));
            await closedWithBob();
            expect(isolated()).toEqual('Isolated room 1, closed | alice, bob | 2:00 | [Talk] | [Leave]');
            expect([seat(1), seat(2)]).toEqual(['bob | Room 1 | 0 contacts | [Ask bob for a contact]', 'carol | 0 contacts | [Ask carol for a contact]*']);
            expect(button('Check')?.disabled).toBe(true);
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // Its conversation, in the panel of the room
            await click('Talk');
            expect(asked).toEqual(['ig-0-0-r0-0']);
            expect(fixture.componentInstance.conversations().shown().map(({ id, open }) => [id, open])).toEqual([['ig-0-0-r0-0', true]]);

            // A contact, then a vaccine used
            await click('Ask bob for a contact');
            await until(() => status() === 'You asked bob for a contact…' && of('bob').board()?.requests().length === 1);
            await of('bob').acceptContact(0);
            await until(() => text('#last-event') === '0:00 · alice and bob: contact');
            expect(play.mock.calls).toEqual([[SoundEffect.DEVICE_BEEP]]);
            of('bob').heal();
            await until(() => text('#last-event') === '0:00 · bob uses a vaccine');
            expect(seat(1)).toEqual('bob | Room 1 | 1 contact | 1 with you | [Ask bob for a contact]');
            expect(notebook()).toEqual(['0:00 · Contact with bob', '0:00 · Isolated room 1 closed']);
            expect(history()).toEqual(['0:00 · Isolated room 1 closed: alice, bob']);
            expect(of('carol').roomEvents().size).toBe(0);

            // Back in the hall, its device known again: what it did inside stays in its notebook, its empty conversation is gone
            await until(() => session().canMove());
            hub.hold('bob');
            await click('Leave', element().querySelector('#isolated-room-0') as HTMLElement);
            await until(() => status() === ROOM_LEFT);
            expect(seat(2)).toEqual('carol | 0 contacts | [Ask carol for a contact]*');
            hub.release();
            await until(() => status() === TOUCH_OR_CHECK && seat(1) === 'bob | Room 1 | 1 contact | 1 with you | [Ask bob for a contact]*');
            expect(notebook()).toEqual(['0:00 · Contact with bob', '0:00 · Isolated room 1 closed']);
            expect(text('#last-event')).toEqual('0:00 · Isolated room 1 closed: alice, bob');
            expect(fixture.componentInstance.conversations().shown()).toEqual([]);
        });

        test('should open a closed room once its time is over, nobody playing meanwhile', async () => {
            await meeting();
            await closedWithBob();
            expect(session().conversations().map(({ open }) => open)).toEqual([true]);

            hub.time += session().rules.roomTime * SECOND;
            await pageAt(session().rules.roomTime);
            await until(() => isolated() === 'Isolated room 1 | Nobody | 0/3 | [Enter isolated room 1]' && status() === TOUCH_OR_CHECK);
            expect(session().conversations().map(({ open }) => open)).toEqual([false]);
        });

        test('should let the player leave a closed room its page can not follow anymore', async () => {
            await meeting({ bob: (message: AppMessage) => message.type === SEALED
                ? { ...message, payload: { ...message.payload as object, seal: { ...(message.payload as { seal: object }).seal, tag: 'a'.repeat(64) } } } : message });
            await closedWithBob();
            of('bob').heal();
            await until(() => status() === 'Your page can no longer read this room: leave it.');
            expect([seat(1), button('Use a vaccine')?.disabled, isolated()]).toEqual([
                'bob | Room 1 | 0 contacts | [Ask bob for a contact]*', true, 'Isolated room 1, closed | alice, bob | 2:00 | [Talk] | [Leave]',
            ]);
        });

        test('should play what the page hears, a contact of a closed room from inside it only', async () => {
            await table();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            const heard = (): unknown[] => play.mock.calls.splice(0).map(([effect]) => effect);
            await seated();
            // The seats taken at once are heard together
            expect(new Set(heard())).toEqual(new Set([SoundEffect.SEAT_TAKEN]));
            await configureMatch([session(), ...others.values()], SETUP);
            await everyoneReady();
            await until(() => [session(), ...others.values()].every((page: InfectionSession) => page.game() !== null));

            const request: number = await asked(BOB, ALICE);
            expect(heard()).toEqual([SoundEffect.DEVICE_ASKED]);
            await session().acceptContact(request);
            await until(() => notebook()[0].includes('Contact with bob'));
            expect(heard()).toEqual([SoundEffect.DEVICE_BEEP]);

            // Bob and Carol behind the door: their contact is heard by no other page
            await entered(BOB);
            await entered(CAROL);
            of('bob').closeRoom();
            await until(() => of('bob').myRoom() !== null && of('carol').myRoom() !== null && isolated().includes('closed'));
            expect(heard()).toEqual([SoundEffect.DOOR_CLOSED]);
            await of('bob').askContact(CAROL);
            await until(() => of('carol').board()?.requests().length === 1);
            await of('carol').acceptContact(0);
            await until(() => of('carol').myRoom()?.events().length === 1);
            expect(heard()).toEqual([]);

            // The contacts of the room told once the match is over: the devices open one by one, then the end
            await timeOver();
            await until(() => rows().length === 5);
            const isWon: boolean = game().result()?.standings.some(({ player, winner }: Standing) => player === ALICE && winner) === true;
            expect([...new Set(heard())]).toEqual([SoundEffect.DEVICE_BEEP, isWon ? SoundEffect.GAME_WON : SoundEffect.GAME_LOST]);
        });

        test('should tell once what happened in its rooms, the match over', async () => {
            await meeting();
            await closedWithBob();
            await click('Ask bob for a contact');
            await until(() => of('bob').board()?.requests().length === 1);
            await of('bob').acceptContact(0);
            await until(() => notebook().length === 2);
            await timeOver();
            await until(() => rows().length === 5);
            expect(notebook()).toEqual(['0:00 · Contact with bob', '0:00 · Isolated room 1 closed']);
            // But the line of the first infected, both of them now and then
            expect(history().slice(0, -1).filter((line: string) => line.includes('alice') && line.includes('bob')), history().join('\n')).toHaveLength(2);
        });
    });

    describe('at the end', () => {
        test('should tell the time is short, claim the end once it is over, then wait for the devices', async () => {
            await meeting();
            await pageAt(290);
            expect([status(), text('#match-clock'), element().querySelector('.clock-low') !== null]).toEqual(['Hurry: the match ends!', '0:10', true]);

            // By the clock of the page first, which claims it, then by the chain
            hub.hold('alice');
            await pageAt(300);
            expect([status(), seat(1)]).toEqual(['The match is over: the devices open…', 'bob | 0 contacts | [Ask bob for a contact]*']);
            hub.time = SETUP.length * SECOND;
            hub.release();
            PLAYERS.slice(1).forEach((name: string) => hub.hold(name));
            await until(() => element().querySelector('#ending') !== null);
            expect([status(), text('#last-event')]).toEqual(['The match is over: the devices open…', '']);
            expect(history()).toEqual(['5:00 · The time is over']);
            expect(seat(1)).toEqual('bob | 0 contacts');

            hub.leave(rooms.get('bob') as Room<Payloads>);
            await until(() => status() === 'Waiting for bob to come back…');
        });

        test('should end once every player agrees, the agreement told again as another one leaves', async () => {
            await meeting();
            await click('End the match (0/5)');
            await until(() => text('#end-match') === 'End asked (1/5)');
            expect(messagesOf(FINISH, 'alice')).toHaveLength(1);
            hub.leave(rooms.get('erin') as Room<Payloads>);
            await until(() => messagesOf(FINISH, 'alice').length === 2);
            expect(messagesOf(FINISH, 'alice')[1].payload).toMatchObject({ agreed: true, away: [ERIN] });

            // Not anymore, then again
            await until(() => session().canMove());
            await click('End asked (1/5)');
            await until(() => text('#end-match') === 'End the match (0/5)');
            await until(() => session().canMove());
            await click('End the match (0/5)');
            await until(() => session().canMove());
            [BOB, CAROL, DAVE].forEach((player: number) => of(PLAYERS[player]).agreeToEnd(true));
            await until(() => game().phase() !== InfectionPhase.PLAYING);
            expect(history()).toEqual(['0:00 · The players agree to end the match']);
        });

        test('should not agree by itself to end the match, its page reloaded once it changed its mind', async () => {
            await meeting();
            await click('End the match (0/5)');
            await until(() => text('#end-match') === 'End asked (1/5)' && session().canMove());
            await click('End asked (1/5)');
            await until(() => text('#end-match') === 'End the match (0/5)');

            // The links of the page open while the history applies: it sees the other players away
            hub.leave(rooms.get('erin') as Room<Payloads>);
            await reload();
            await until(() => text('#end-match') === 'End the match (0/5)' && session().canMove());
            expect(messagesOf(FINISH, 'alice').map(({ payload }: AppMessage) => (payload as { agreed: boolean }).agreed)).toEqual([true, false]);
        });

        test('should open the devices one after the other, then tell the winners', async () => {
            reveal = HELD;
            await meeting();
            await met(BOB, CAROL);
            const timer: RevealTimer = revealTimer(Object.values(HELD), () => fixture.whenStable());
            await timeOver();
            await until(() => timer.running?.delay === HELD.lead);
            const result = game().result() as InfectionResult;
            const [first, second]: [Standing | undefined, Standing | undefined] = [ALICE, BOB].map((player: number) => result.standings.find((standing) => standing.player === player)) as [Standing, Standing];
            const device = ({ state }: Standing): string => `${ state.infected ? 'Infected' : 'Healthy' }, ${ state.vaccines } vaccine${ state.vaccines === 1 ? '' : 's' }`;
            const isFirst = (player: number): string => result.world?.includes(player) ? ' | First infected' : '';

            // The devices closed, then the first infected told
            expect([status(), text('#first'), seat(0), element().querySelector('#match-clock')]).toEqual(['The match is over: the devices open…', '', 'alice | 0 contacts', null]);
            await timer.elapse(HELD.lead);
            expect(text('#first')).toEqual(`First infected: ${ (result.world as ReadonlyArray<number>).map((player: number) => PLAYERS[player]).join(', ') }`);
            expect(seat(0)).toEqual(`alice | 0 contacts${ isFirst(ALICE) }`);

            // Each device in turn
            await timer.elapse(HELD.first);
            expect([seat(0), seat(1)]).toEqual([`alice | ${ device(first as Standing) }${ isFirst(ALICE) }`, `bob | 1 contact${ isFirst(BOB) }`]);
            await timer.elapse(HELD.device);
            expect(seat(1)).toEqual(`bob | ${ device(second as Standing) }${ isFirst(BOB) }`);
            expect([text('#winners'), rows(), button('Play again'), history().at(-2)]).toEqual(['', [], undefined, '0:00 · bob and carol: contact']);

            // The verdict with the last one
            await timer.elapse(HELD.device, HELD.device, HELD.device, HELD.device);
            const winners: ReadonlyArray<string> = result.standings.filter(({ winner }) => winner).map(({ player }) => PLAYERS[player]);
            expect(text('#winners')).toEqual(`Winner${ winners.length === 1 ? '' : 's' }: ${ winners.join(', ') }`);
            expect(element().querySelector(winners.includes('alice') ? '#winners .badge-win' : '#winners .badge-loss')).not.toBeNull();
            expect(rows()).toHaveLength(5);
            expect(rows()[0]).toMatch(/^1 \| \w+ Winner \| /);
            expect(history().at(-2)).not.toEqual('0:00 · bob and carol: contact');
            expect([button('Play again'), seatOf(5)]).toEqual([undefined, null]);

            // Then a new match
            await timer.elapse(HELD.stay);
            expect(status()).toEqual('The match is over.');
            expect(seat(5)).toEqual('Free seat');
            await click('Play again');
            await until(() => status() === 'Pick the settings, then click Ready.');
            expect(fixture.componentInstance.pastResults().map(pastLine)).toEqual([`Match 1: Winner${ winners.length === 1 ? '' : 's' }: ${ winners.join(', ') }`]);
        });

        test('should show the end to a spectator, its seats in their order', async () => {
            me = 'zoe';
            reveal = HELD;
            await meeting();
            const timer: RevealTimer = revealTimer(Object.values(HELD), () => fixture.whenStable());
            await timeOver();
            await until(() => timer.running !== null);
            expect(Array.from(element().querySelectorAll('#seats > *'), ({ id }: Element) => id)).toEqual(['seat-1', 'seat-2', 'seat-3', 'seat-4', 'seat-0']);
            visible.set(false);
            await until(() => text('#winners') !== '');
            expect(element().querySelector('#winners .badge-win')).not.toBeNull();
            expect(seat(5)).toEqual('Free seat | [Sit here]');
        });

        test('should tell the players out of the ranking, one who cheated or one who disclosed nothing', async () => {
            // Given the pages of Bob and Carol giving each other the state of the other one
            await meeting({ bob: (message: AppMessage) => message.type === CONCLUDE
                ? { ...message, payload: { ...message.payload as object, states: [...(message.payload as { states: unknown[] }).states].reverse() } } : message });
            await of('carol').acceptContact(await asked(BOB, CAROL));
            await until(() => game().hall.inProgress()[0]?.concluded === true);
            hub.send({ from: 'carol', type: CONFIRM, payload: { game: 0, attempt: 0, contact: 0 } });
            await until(() => game().hall.inProgress().length === 0);
            await met(DAVE, ERIN);

            // When the pages of Dave and Erin are gone
            ['dave', 'erin'].forEach((name: string) => {
                hub.leave(rooms.get(name) as Room<Payloads>);
                of(name).destroy();
                others.delete(name);
            });
            await timeOver();
            await until(() => session().awaited().join() === 'dave,erin');
            hub.time += 15 * SECOND;
            of('bob').claimTimeout();
            await until(() => session().over());

            // Then
            await until(() => rows().length === 5);
            expect(rows().slice(1)).toEqual(['– | bob | Cheated on a contact', '– | carol | Cheated on a contact', '– | dave | Contacts not verified', '– | erin | Contacts not verified']);
            expect([seat(1), seat(3)].map((shown: string) => shown.replace(' | First infected', ''))).toEqual(['bob | Cheated on a contact', 'dave | Away | Contacts not verified | [Free the seat]']);
        });

        test('should tell a player who cheated that the others win', async () => {
            me = 'bob';
            await meeting({ bob: (message: AppMessage) => message.type === CONCLUDE
                ? { ...message, payload: { ...message.payload as object, states: [...(message.payload as { states: unknown[] }).states].reverse() } } : message });
            await session().askContact(CAROL);
            await until(() => game().hall.requests().length === 1);
            await of('carol').acceptContact(0);
            await until(() => game().hall.inProgress()[0]?.concluded === true);
            hub.send({ from: 'carol', type: CONFIRM, payload: { game: 0, attempt: 0, contact: 0 } });
            await until(() => game().hall.inProgress().length === 0);

            await timeOver();
            await until(() => text('#winners') !== '');
            expect(element().querySelector('#winners .badge-loss')).not.toBeNull();
        });

        test('should tell a match nobody could open', async () => {
            await meeting();
            ['carol', 'dave', 'erin'].forEach((name: string) => {
                hub.leave(rooms.get(name) as Room<Payloads>);
                of(name).destroy();
                others.delete(name);
            });
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            await timeOver();
            for (let step = 0; step < 2; step++) {
                hub.time += 30 * SECOND;
                of('bob').claimTimeout();
                await until(() => session().over() || game().step() === 2);
            }
            await until(() => session().over());
            expect([text('#winners'), rows(), text('#first')]).toEqual(['No winner: too few players left to open the devices', [], '']);
            expect(element().querySelector('#winners .badge-draw')).not.toBeNull();
            // No device opens
            expect(play.mock.calls).toEqual([[SoundEffect.GAME_DRAW]]);
            await click('Play again');
            await until(() => fixture.componentInstance.pastResults().length === 1);
            expect(fixture.componentInstance.pastResults().map(pastLine)).toEqual(['Match 1: Devices not opened, no winner']);
        });
    });
});
