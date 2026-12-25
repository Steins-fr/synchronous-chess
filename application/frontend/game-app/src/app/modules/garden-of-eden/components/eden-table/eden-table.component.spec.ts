import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { getReady } from '@testing/match-start';
import { RevealTimer, revealTimer } from '@testing/reveal-timer';
import { RoomHub } from '@testing/room-hub';
import { choiceFieldOption } from '@testing/text-field.helper';
import { TestHelper } from '@testing/test.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { EdenPayloads, GEGameSessionType } from '../../classes/game-sessions/eden-messages';
import { EdenSession } from '../../classes/game-sessions/eden-session';
import { EdenGameState, EdenPhase } from '../../classes/rules/eden-game-state';
import { Apple, EDEN_RULES, EdenRules } from '../../classes/rules/eden-rules';
import { APPLE_REVEAL, AppleRevealTimes } from '../../helpers/apple-reveal';
import { EDEN_SESSION_OPTIONS, EdenTableComponent } from './eden-table.component';

/** Two rounds: the specs play a game to its end quickly */
const LIGHT: EdenRules = { ...EDEN_RULES, rounds: 2 };
const OTHERS: ReadonlyArray<string> = ['bob', 'carol', 'dave'];
/** The time of the chain past any phase: a claim then counts */
const LATER: number = 1_000_000;
/** The apples revealed hold the table for a turn of the event loop */
const AT_ONCE: AppleRevealTimes = { lead: 0, fall: 0, stay: 0 };
/** Each step of the apples revealed told apart by its time, no other timer lasting as long */
const HELD: AppleRevealTimes = { lead: 625, fall: 375, stay: 1625 };
const SETTINGS = 'Pick the settings, then click Ready.';
const PICK = 'Pick your apple, gold, silver or red, then seal it.';
const { GOLD, SILVER, RED } = Apple;

type Tamper = (message: AppMessage) => AppMessage;

/** A cheating client never revealing its apple of a round, from 0 */
const withholding = (round: number): Tamper => (message: AppMessage) => message.type === GEGameSessionType.REVEAL && (message.payload as { round: number }).round === round
    ? { ...message, payload: { ...message.payload as object, round: 99 } }
    : message;

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('EdenTableComponent', { timeout: 30_000 }, () => {
    let hub: RoomHub<EdenPayloads>;
    let fixture: ComponentFixture<EdenTableComponent>;
    let others: Map<string, EdenSession>;
    let rooms: Map<string, Room<EdenPayloads>>;
    let reveal: AppleRevealTimes;
    let visible: WritableSignal<boolean>;
    let reduced: WritableSignal<boolean>;

    const element = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string => element().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const status = (): string => text('output');
    const buttons = (root: ParentNode = element()): HTMLButtonElement[] => Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
    const button = (label: string, root?: ParentNode): HTMLButtonElement | undefined =>
        buttons(root).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);
    const readyButton = (): HTMLButtonElement | null => element().querySelector<HTMLButtonElement>('#ready');
    /** The players whose seat tells them ready */
    const readySeats = (): string[] => Array.from(element().querySelectorAll('.ready'), (badge: Element) => badge.closest('[id^="seat-"]')?.id ?? '');
    /** The option picked in a choice field, and whether the local player may pick another one */
    const picked = (label: string, option: string): [string | null, boolean] => {
        const choice: HTMLButtonElement = choiceFieldOption(element(), label, option);
        return [choice.getAttribute('aria-checked'), !choice.disabled];
    };
    const of = (name: string): EdenSession => others.get(name) as EdenSession;
    const session = (): EdenSession => TestHelper.cast<{ session(): EdenSession }>(fixture.componentInstance).session();
    const inMatch = (): boolean => TestHelper.cast<{ inMatch(): boolean }>(fixture.componentInstance).inMatch();
    const history = (): ReadonlyArray<string> => fixture.componentInstance.history().map(translated);
    const rows = (): string[] => Array.from(element().querySelectorAll('#standings tbody tr'), (row: Element) =>
        Array.from(row.children, (cell: Element) => cell.textContent?.trim()).join(' '));
    /** What a seat shows, each part apart */
    const seat = (index: number): string => Array.from(element().querySelectorAll(`#seat-${ index } :is(.player, .state, button, .money, .gain)`),
        (part: Element) => part.textContent?.trim()).filter((part: string | undefined) => part !== '').join(' | ');
    /** The baskets: their apples, then what each one won or lost once counted */
    const baskets = (): string[] => Array.from(element().querySelectorAll('app-eden-basket'), (basket: Element) =>
        [basket.querySelector('h3'), ...basket.querySelectorAll('li'), basket.querySelector('.badge [aria-hidden]')].map((part: Element | null) => part?.textContent?.trim())
            .filter((part: string | undefined) => part !== undefined).join(' '));
    /** The apples in the tree */
    const inTree = (): number => element().querySelectorAll('app-eden-tree .apple').length;

    async function until(check: () => boolean): Promise<void> {
        await eventually(async () => {
            await fixture.whenStable();
            expect(check(), `status: ${ status() } | phase: ${ session().game()?.phase() } | awaited: ${ session().awaited() } | held: ${ hub.held.map(({ from, type }) => `${ from } ${ type }`) }`).toBe(true);
        });
    }

    async function click(label: string, root?: ParentNode): Promise<void> {
        (button(label, root) as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    /** Alice picks an apple, then seals it */
    async function vote(label: 'Gold apple' | 'Silver apple' | 'Red apple'): Promise<void> {
        await click(label);
        await click('Seal');
    }

    /** The table of Alice, Bob, Carol and Dave in the room, Eve watching */
    async function table(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        TestBed.configureTestingModule({
            providers: [
                { provide: EDEN_SESSION_OPTIONS, useValue: { rules: LIGHT } }, { provide: APPLE_REVEAL, useValue: reveal }, MatchLeaveWarning,
                { provide: PageVisibilityService, useValue: { visible } }, { provide: ReducedMotionService, useValue: { reduced } },
            ],
        });
        fixture = TestBed.createComponent(EdenTableComponent);
        const room: Room<EdenPayloads> = hub.room('alice');
        rooms.set('alice', room);
        fixture.componentRef.setInput('room', room);
        [...OTHERS, 'eve'].forEach((name: string) => {
            const other: Room<EdenPayloads> = hub.room(name, tampers[name]);
            rooms.set(name, other);
            others.set(name, new EdenSession(other, { rules: LIGHT }));
        });
        await fixture.whenStable();
    }

    /** Alice takes the first seat, the others the next ones */
    async function seated(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        await table(tampers);
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => status() === SETTINGS && text('#ready-count') === 'Ready: 0/4');
    }

    /** Every player gets ready once each page shows the settings of the first one, Alice the last by her button */
    async function everyoneReady(): Promise<void> {
        const setups = (): string[] => [session(), ...others.values()].map((page: EdenSession) => JSON.stringify(page.matchStart.setup()));
        await until(() => readyButton()?.disabled === false && new Set(setups()).size === 1);
        getReady(others.values());
        readyButton()?.click();
        await fixture.whenStable();
    }

    /** Every player ready, the messages of Dave waiting from then on: the draw of the game waits for him */
    async function drawnWithoutDave(): Promise<void> {
        of('dave').matchStart.toggle();
        await until(() => session().matchStart.ready().join() === 'dave');
        hub.hold('dave');
        await everyoneReady();
    }

    /** Alice starts the game with the options picked: the first vote opens */
    async function started(...picked: ReadonlyArray<[string, string]>): Promise<void> {
        await seated();
        await start(...picked);
    }

    async function start(...picked: ReadonlyArray<[string, string]>): Promise<void> {
        for (const [label, option] of picked) {
            choiceFieldOption(element(), label, option).click();
            await fixture.whenStable();
        }
        await everyoneReady();
        await until(() => status() === PICK);
    }

    /** Bob, Carol and Dave vote, one after the other: at once, their hashes would order them on the chain by chance */
    async function othersVote(apples: ReadonlyArray<Apple>): Promise<void> {
        for (const [index, apple] of apples.entries()) {
            await of(OTHERS[index]).vote(apple);
        }
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<EdenPayloads>();
        others = new Map();
        rooms = new Map();
        reveal = AT_ONCE;
        visible = signal(true);
        reduced = signal(false);
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        fixture.destroy();
        others.forEach((other: EdenSession) => other.destroy());
        vi.restoreAllMocks();
    });

    test('should show the seats before the game, and start it once 3 players are seated, with the time and the money picked', async () => {
        // Given
        await table();

        // Then
        expect(element().querySelectorAll('app-eden-seat')).toHaveLength(8);
        expect(status()).toEqual('0 players seated: the game starts with 3 at least.');
        expect([text('#round'), text('#terms')]).toEqual(['', '']);
        expect(element().querySelector('#garden')).toBeNull();

        // When
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => status() === SETTINGS);
        await start(['Time to vote', '30 s'], ['Starting money', '500 million']);

        // Then
        expect([text('#round'), text('#terms')]).toEqual(['Round 1 of 2 · 4 players in', 'Votes of 30 s · starting money 500 million']);
        expect(of('eve').setup()).toEqual({ voteTime: 30, startMoney: 500 });
        expect(seat(1)).toEqual('bob | Balance: +500 million');
        expect(text('#last-round')).toEqual('');
        expect(inMatch()).toBe(true);
    });

    test('should offer the times to vote, a minute by default, and the starting moneys, none by default', async () => {
        // When
        await seated();

        // Then
        expect(['30 s', '1 min', '2 min', '5 min'].map((option: string) => choiceFieldOption(element(), 'Time to vote', option).getAttribute('aria-checked')))
            .toEqual(['false', 'true', 'false', 'false']);
        expect(['0 million', '500 million', '1,000 million'].map((option: string) => choiceFieldOption(element(), 'Starting money', option).getAttribute('aria-checked')))
            .toEqual(['true', 'false', 'false']);

        // When
        await everyoneReady();
        await until(() => session().game() !== null);

        // Then
        expect(text('#terms')).toEqual('Votes of 1 min · starting money 0 million');
        expect(seat(0)).toEqual('alice | Balance: 0 million');
    });

    test('should let the first player seated pick the settings on every page, then start once the last player is ready', async () => {
        // Given
        await seated();
        getReady(others.values());
        await until(() => text('#ready-count') === 'Ready: 3/4');

        // Then
        expect(readySeats()).toEqual(['seat-1', 'seat-2', 'seat-3']);

        // When
        choiceFieldOption(element(), 'Time to vote', '2 min').click();
        choiceFieldOption(element(), 'Starting money', '1,000 million').click();

        // Then the others are to be ready again, for these settings
        await until(() => text('#ready-count') === 'Ready: 0/4' && of('eve').matchStart.setup().startMoney === 1000);
        others.forEach((other: EdenSession) => expect(other.matchStart.setup()).toEqual({ voteTime: 120, startMoney: 1000 }));
        expect([picked('Time to vote', '2 min'), picked('Starting money', '1,000 million')]).toEqual([['true', true], ['true', true]]);
        expect([readySeats(), status()]).toEqual([[], SETTINGS]);

        // When
        readyButton()?.click();

        // Then
        await until(() => status() === 'Waiting for bob, carol, dave to be ready.');
        expect([text('#ready-count'), readySeats(), readyButton()?.getAttribute('aria-pressed')]).toEqual(['Ready: 1/4', ['seat-0'], 'true']);

        // When
        getReady(others.values());

        // Then
        await until(() => status() === PICK);
        expect(element().querySelector('#setup, .ready')).toBeNull();
        expect(text('#terms')).toEqual('Votes of 2 min · starting money 1,000 million');
    });

    test('should show the settings the first player seated picks to another one, who starts the game as the last one ready', async () => {
        // Given Bob seated first
        await table();
        of('bob').takeSeat(1);
        await until(() => session().players().length === 1);
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        ['carol', 'dave'].forEach((name: string, index: number) => of(name).takeSeat(index + 2));

        // Then
        await until(() => status() === 'bob picks the settings: click Ready if they suit you.');
        expect([picked('Time to vote', '1 min'), picked('Starting money', '0 million')]).toEqual([['true', false], ['true', false]]);

        // When
        of('bob').configure({ voteTime: 30, startMoney: 500 });

        // Then
        await until(() => picked('Time to vote', '30 s')[0] === 'true');
        expect([picked('Time to vote', '30 s'), picked('Starting money', '500 million'), picked('Starting money', '0 million')])
            .toEqual([['true', false], ['true', false], ['false', false]]);

        // When
        getReady(others.values());
        await until(() => text('#ready-count') === 'Ready: 3/4');
        readyButton()?.click();

        // Then
        await until(() => status() === PICK);
        expect([element().querySelector('#setup'), session().setup()]).toEqual([null, { voteTime: 30, startMoney: 500 }]);
    });

    test('should tell a spectator the players to be ready, then the start the pages wait for', async () => {
        // Given
        await table();
        expect([element().querySelector('#setup') === null, element().querySelector('#ready-count')]).toEqual([false, null]);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));

        // Then
        await until(() => status() === 'Waiting for bob, carol, dave to be ready.');
        expect([readyButton(), picked('Time to vote', '30 s')]).toEqual([null, ['false', false]]);

        // When
        of('dave').matchStart.toggle();

        // Then
        await until(() => status() === 'Waiting for bob, carol to be ready.');
        expect([text('#ready-count'), readySeats()]).toEqual(['Ready: 1/3', ['seat-3']]);

        // When
        hub.hold('dave');
        getReady(others.values());

        // Then
        await until(() => status() === 'The game starts: waiting for dave.');
        expect(element().querySelector('#setup, .ready')).toBeNull();
    });

    test('should seal the apple of the local player, then show the count kept during the next vote, and the standings', async () => {
        // Given
        await started();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When her commitment waits for the chain
        hub.hold('alice');
        await vote('Gold apple');

        // Then the status waits for the others only
        await until(() => status() === 'Your apple is sealed: waiting for bob, carol, dave.');
        expect(session().awaited()).toContain('alice');

        // When the chain orders it
        hub.release();

        // Then
        await until(() => seat(0).includes('Sealed'));
        expect(text('#actions')).toEqual('Your apple, gold, is sealed');
        expect(button('Gold apple')).toBeUndefined();

        // When the reveal of Dave waits
        hub.hold('dave');
        await othersVote([RED, RED, RED]);
        await eventually(() => expect(hub.held).toHaveLength(1));
        hub.send(hub.held.splice(0, 1)[0]);

        // Then
        await until(() => status() === 'The apples are revealed…');

        // When
        hub.release();

        // Then the count shows while the next round is voted
        await until(() => status() === PICK);
        const count = 'Round 1: 1 gold, 0 silver, 3 red. The lone gold apple of alice wins 200 million, the red ones lose 100 million';
        expect(text('#last-round')).toEqual(count);
        expect(text('#round')).toEqual('Round 2 of 2 · 4 players in');
        expect(baskets()).toEqual(['Gold1 alice +200', 'Silver0', 'Red3 bob carol dave −100']);
        expect([seat(0), seat(1)]).toEqual(['alice | Balance: +200 million | +200 million', 'bob | Balance: −100 million | −100 million']);
        expect(text('#gains tr[aria-current]')).toContain('A single gold or silver apple among 2');
        expect(history()).toEqual([count]);
        expect(play).toHaveBeenCalledWith(SoundEffect.APPLE_FALL);

        // When
        await vote('Red apple');
        await othersVote([RED, RED, RED]);

        // Then
        await until(() => status() === 'The game is over.');
        expect(text('#last-round')).toEqual('Round 2: 0 gold, 0 silver, 4 red. Only red apples: each one wins 100 million');
        expect(text('#winners')).toEqual('Winner: alice');
        expect(rows()).toEqual([
            'Winner alice In paradise +300 million',
            'Place 2 bob In paradise 0 million',
            'Place 2 carol In paradise 0 million',
            'Place 2 dave In paradise 0 million',
        ]);
        expect(seat(0)).toEqual('alice | Winner | Leave | Balance: +300 million | +100 million');
        expect(text('#round')).toEqual('Round 2 of 2 · 4 players in');
        expect(text('#actions')).toEqual('Play again');
        expect(play).toHaveBeenCalledWith(SoundEffect.GAME_WON);
        expect(inMatch()).toBe(false);

        // When
        await click('Play again', element().querySelector('#actions') as HTMLElement);

        // Then
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Game 1: Winner: alice, +300 million');
        expect(status()).toEqual(SETTINGS);
    });

    test('should tell the apples revealed next once the others are sealed', async () => {
        // Given
        await started();
        await othersVote([GOLD, SILVER, RED]);
        await until(() => session().game()?.committed().length === 3);

        // When the commitment of Alice waits for the chain
        hub.hold('alice');
        await vote('Silver apple');

        // Then
        await until(() => status() === 'The apples are revealed…');
        hub.release();
    });

    test('should make the lone red apple lose paradise, a spectator then, and give no winner once every player lost it', async () => {
        // Given
        await seated(Object.fromEntries(OTHERS.map((name: string) => [name, withholding(1)])));
        await start();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await vote('Red apple');
        await othersVote([GOLD, GOLD, GOLD]);

        // Then
        await until(() => status() === 'Waiting for the apples of bob, carol, dave.');
        expect(text('#actions')).toEqual('You lost paradise: follow the rest of the game and the chat.');
        expect(seat(0)).toEqual('alice | Out | Balance: −1,000 million | −1,000 million');
        expect(element().querySelector('#seat-0 .opacity-50')).not.toBeNull();
        expect(text('#round')).toEqual('Round 2 of 2 · 3 players in');
        expect(button('Red apple')).toBeUndefined();
        expect(play).toHaveBeenCalledWith(SoundEffect.GAME_LOST);
        expect(inMatch()).toBe(false);
        expect(history()).toEqual([
            'Round 1: alice loses paradise',
            'Round 1: 3 gold, 0 silver, 1 red. alice alone picked red and loses 1,000 million, the other apples win 100 million',
        ]);

        // When the others withhold their apples, the time of the reveals over
        await othersVote([GOLD, GOLD, GOLD]);
        await until(() => session().game()?.phase() === EdenPhase.REVEALING);
        hub.time = LATER;
        session().claimTimeout();

        // Then
        await until(() => session().over());
        expect(text('#winners')).toEqual('No winner: every player lost paradise');
        expect(rows()).toEqual([
            'Place 1 bob Out at round 2 −900 million',
            'Place 1 carol Out at round 2 −900 million',
            'Place 1 dave Out at round 2 −900 million',
            'Place 4 alice Out at round 1 −1,000 million',
        ]);
        expect(history().slice(0, 3)).toEqual([
            'Round 2: bob, carol, dave lose paradise',
            'Round 2: no apple counted',
            'bob, carol, dave: apple not revealed in time, −1,000 million',
        ]);

        // When
        await click('Play again');

        // Then
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Game 1: No winner');
    });

    test('should let the host free the first seat, its player away, every seat taken', async () => {
        // Given Alice watches, the others take every seat, the first one last
        hub.sequencer.set('alice');
        await table();
        ['bob', 'carol', 'dave', 'eve'].forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        const more: string[] = ['fred', 'gina', 'hugo', 'ivan'];
        more.forEach((name: string, index: number) => {
            const other: Room<EdenPayloads> = hub.room(name);
            rooms.set(name, other);
            others.set(name, new EdenSession(other, { rules: LIGHT }));
            of(name).takeSeat(index === 3 ? 0 : index + 5);
        });
        await until(() => session().tableSeats.taken().length === 8);

        // When
        hub.leave(rooms.get('ivan') as Room<EdenPayloads>);
        await until(() => button('Free the seat', element().querySelector('#seat-0') as HTMLElement) !== undefined);
        await click('Free the seat', element().querySelector('#seat-0') as HTMLElement);

        // Then
        await until(() => session().tableSeats.taken().length === 7);
    });

    test('should free the seat of a player away, and leave its seat', async () => {
        // Given
        await seated();

        // When
        hub.leave(rooms.get('dave') as Room<EdenPayloads>);
        await until(() => button('Free the seat', element().querySelector('#seat-3') as HTMLElement) !== undefined);
        expect(status()).toEqual('Waiting for dave to come back, or for the seat to be freed.');
        expect(readyButton()?.disabled).toBe(true);
        await click('Free the seat', element().querySelector('#seat-3') as HTMLElement);

        // Then
        await until(() => session().players().length === 3);
        expect([status(), readyButton()?.disabled]).toEqual([SETTINGS, false]);

        // When
        await click('Leave', element().querySelector('#seat-0') as HTMLElement);

        // Then
        await until(() => session().players().length === 2);

        // When
        await click('Sit here', element().querySelector('#seat-6') as HTMLElement);

        // Then
        await until(() => session().tableSeats.mySeat() === 6);
    });

    test('should hear the seats taken', async () => {
        // Given
        await table();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);

        // Then
        await until(() => play.mock.calls.length > 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.SEAT_TAKEN);
    });

    test('should let the local player change the apple it picked before it seals it, a new vote starting without any', async () => {
        // Given
        await started();
        const pressed = (): (string | null | undefined)[] => ['Gold apple', 'Silver apple', 'Red apple'].map((label: string) => button(label)?.getAttribute('aria-pressed'));
        expect(button('Seal')?.disabled).toBe(true);

        // When
        await click('Red apple');
        await click('Silver apple');

        // Then nothing is sealed yet
        expect(pressed()).toEqual(['false', 'true', 'false']);
        expect([session().myApple(), text('#tree-count'), inTree()]).toEqual([null, 'Sealed apples: 0/4', 0]);

        // When
        await click('Seal');

        // Then
        await until(() => text('#actions') === 'Your apple, silver, is sealed');
        await until(() => text('#tree-count') === 'Sealed apples: 1/4');
        expect(inTree()).toEqual(1);

        // When
        await othersVote([GOLD, GOLD, SILVER]);
        await until(() => status() === PICK);

        // Then
        expect(pressed()).toEqual(['false', 'false', 'false']);
        expect(button('Seal')?.disabled).toBe(true);
    });

    test('should tell every player wins without naming them', async () => {
        // Given
        await started();
        await vote('Red apple');
        await othersVote([RED, RED, RED]);
        await until(() => status() === PICK);

        // When
        await vote('Red apple');
        await othersVote([RED, RED, RED]);

        // Then
        await until(() => status() === 'The game is over.');
        expect(element().querySelector('#winners .badge-win')?.textContent).toEqual('Every player wins');
        expect(Array.from(element().querySelectorAll('#rounds tbody tr'), (row: Element) => row.textContent?.replaceAll(/\s+/g, ''))).toEqual(['Gold00', 'Silver00', 'Red44']);
        expect(element().querySelector('#rounds [aria-current]')).toBeNull();
    });

    test('should tell a spectator nobody won in the neutral colors', async () => {
        // Given Alice watches
        await table(Object.fromEntries(OTHERS.map((name: string) => [name, withholding(0)])));
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index));
        await until(() => session().tableSeats.taken().length === 3);
        getReady(others.values());
        await until(() => status() === 'Waiting for the apples of bob, carol, dave.');

        // When nobody reveals its apple
        await othersVote([GOLD, GOLD, GOLD]);
        await until(() => session().game()?.phase() === EdenPhase.REVEALING);
        hub.time = LATER;
        of('bob').claimTimeout();

        // Then
        await until(() => status() === 'The game is over.');
        expect(element().querySelector('#winners .badge-draw')?.textContent).toEqual('No winner: every player lost paradise');
        expect(baskets()).toEqual(['Gold0', 'Silver0', 'Red0']);
    });

    describe('the apples revealed, holding the table', () => {
        let timer: RevealTimer;

        const seatIds = (): string[] => Array.from(element().querySelectorAll('app-eden-seat'), (shown: Element) => shown.id);

        beforeEach(() => {
            reveal = HELD;
            timer = revealTimer(Object.values(HELD), () => fixture.whenStable());
        });

        /** The time of each step is over, one after the other */
        const elapse = (...delays: ReadonlyArray<number>): Promise<void> => timer.elapse(...delays);

        /** Every group of apples falls, then the verdict */
        const toVerdict = (groups: number): Promise<void> => elapse(HELD.lead, ...Array.from({ length: groups }, () => HELD.fall));

        /** Everyone votes: the tree shivers */
        async function revealed(mine: 'Gold apple' | 'Silver apple' | 'Red apple', apples: ReadonlyArray<Apple>): Promise<void> {
            await vote(mine);
            await othersVote(apples);
            await until(() => timer.running !== null);
        }

        test('should drop the apples in their baskets, the red ones last, then tell the verdict, the next vote waiting for it to be read', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            const falls = (): number => play.mock.calls.filter(([effect]) => effect === SoundEffect.APPLE_FALL).length;

            // When
            await revealed('Red apple', [GOLD, RED, GOLD]);

            // Then the tree bears them all, nothing told
            const waiting = (): void => {
                expect(status()).toEqual('The apples are revealed…');
                expect(text('#round')).toEqual('Round 1 of 2 · 4 players in');
                expect([text('#tree-count'), text('#last-round'), text('#actions')]).toEqual(['', '', '']);
                expect([seat(0), seat(1)]).toEqual(['alice | Balance: 0 million', 'bob | Balance: 0 million']);
                expect(element().querySelector('#vote-clock, app-eden-seat.outline-2, #gains [aria-current], app-eden-basket .badge')).toBeNull();
                expect(text('#rounds [aria-current]')).toEqual('1');
                expect(history()).toEqual([]);
            };
            waiting();
            expect(element().querySelector('app-eden-tree')?.classList).toContain('ripe');
            expect([inTree(), falls(), baskets()]).toEqual([4, 0, ['Gold0', 'Silver0', 'Red0']]);

            // When
            await elapse(HELD.lead);

            // Then
            waiting();
            expect([inTree(), falls(), baskets()]).toEqual([2, 1, ['Gold2 bob dave', 'Silver0', 'Red0']]);

            // When
            await elapse(HELD.fall);

            // Then
            expect([inTree(), falls(), baskets()]).toEqual([1, 2, ['Gold2 bob dave', 'Silver0', 'Red1 alice']]);

            // When
            await elapse(HELD.fall);

            // Then every apple fell, the verdict still to come
            waiting();
            expect([inTree(), falls(), baskets()]).toEqual([0, 3, ['Gold2 bob dave', 'Silver0', 'Red2 alice carol']]);

            // When
            await elapse(HELD.fall);

            // Then
            const count = 'Round 1: 2 gold, 0 silver, 2 red. The red apples lose 100 million, the gold and silver ones win 100 million';
            expect([text('#last-round'), history()]).toEqual([count, [count]]);
            expect(baskets()).toEqual(['Gold2 bob dave +100', 'Silver0', 'Red2 alice carol −100']);
            expect([seat(0), seat(1)]).toEqual(['alice | Balance: −100 million | −100 million', 'bob | Balance: +100 million | +100 million']);
            expect([status(), text('#round'), button('Seal')]).toEqual(['The apples are revealed…', 'Round 1 of 2 · 4 players in', undefined]);
            expect(element().querySelector('app-eden-basket.opacity-85, #last-round.opacity-85')).toBeNull();
            expect(falls()).toEqual(3);

            // When
            await elapse(HELD.stay);

            // Then
            expect(timer.running).toBeNull();
            expect([status(), text('#round'), text('#tree-count'), text('#rounds [aria-current]')]).toEqual([PICK, 'Round 2 of 2 · 4 players in', 'Sealed apples: 0/4', '2']);
            expect([text('#last-round'), baskets()[0]]).toEqual([count, 'Gold2 bob dave +100']);
            expect(element().querySelectorAll('app-eden-basket.opacity-85, #last-round.opacity-85')).toHaveLength(4);
            expect(text('#vote-clock')).not.toEqual('');
        });

        test('should tell the local player it lost paradise with the verdict only, then keep telling it follows until the last round was read', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            const losses = (): number => play.mock.calls.filter(([effect]) => effect === SoundEffect.GAME_LOST).length;

            // When
            await revealed('Red apple', [GOLD, GOLD, GOLD]);
            await elapse(HELD.lead, HELD.fall);

            // Then
            expect(session().lostParadise()).toBe(true);
            expect([text('#actions'), text('#round'), seat(0), losses()]).toEqual(['', 'Round 1 of 2 · 4 players in', 'alice | Balance: 0 million', 0]);
            expect(element().querySelector('app-eden-basket .lone')).toBeNull();

            // When
            await elapse(HELD.fall);

            // Then
            const follows = 'You lost paradise: follow the rest of the game and the chat.';
            expect([text('#actions'), text('#round'), seat(0), losses()])
                .toEqual([follows, 'Round 1 of 2 · 3 players in', 'alice | Out | Balance: −1,000 million | −1,000 million', 1]);
            expect(text('app-eden-basket .lone')).toEqual('alice');
            expect(history()).toHaveLength(2);

            // When the next round ends the game
            await elapse(HELD.stay);
            await othersVote([GOLD, GOLD, SILVER]);
            await until(() => timer.running !== null);

            // Then nothing tells it
            const waiting = (): void => {
                expect([text('#winners'), rows().length, button('Play again'), button('Leave'), status(), text('#actions')])
                    .toEqual(['', 0, undefined, undefined, 'The apples are revealed…', follows]);
                expect(seatIds()).toHaveLength(4);
            };
            expect(session().over()).toBe(true);
            waiting();
            await toVerdict(2);
            waiting();

            // When
            await elapse(HELD.stay);

            // Then a single loss was heard
            expect([text('#actions'), text('#winners')]).toEqual(['Play again', 'Winners: bob, carol']);
            expect(rows()).toHaveLength(4);
            expect(seatIds()).toHaveLength(8);
            expect(losses()).toEqual(1);
        });

        test('should tell a player withholding its apple late, then out with the verdict, its apple leaving the tree', async () => {
            // Given
            await seated({ bob: withholding(0) });
            await start();
            await vote('Gold apple');
            await othersVote([GOLD, GOLD, GOLD]);
            await until(() => session().game()?.phase() === EdenPhase.REVEALING);
            expect(inTree()).toEqual(4);

            // When the time of the reveals is over
            hub.time = LATER;
            await until(() => session().awaited().length === 1);
            session().claimTimeout();
            await until(() => timer.running !== null);

            // Then
            expect([inTree(), seat(1)]).toEqual([3, 'bob | Late | Balance: 0 million']);

            // When
            await toVerdict(1);

            // Then
            expect([baskets()[0], seat(1)]).toEqual(['Gold3 alice carol dave −100', 'bob | Out | Balance: −1,000 million | −1,000 million']);
        });

        test('should let go of the apples once a new game starts', async () => {
            // Given the last round of the game revealed
            await started();
            await revealed('Gold apple', [GOLD, GOLD, GOLD]);
            await toVerdict(1);
            await elapse(HELD.stay);
            await revealed('Gold apple', [SILVER, SILVER, SILVER]);

            // When Bob, who read them, plays again
            of('bob').rematch();

            // Then
            await until(() => status() === SETTINGS);
            expect(timer.running).toBeNull();

            // When
            await start();
            await revealed('Gold apple', [RED, RED, RED]);

            // Then the first count of the new game is revealed
            expect([text('#round'), inTree()]).toEqual(['Round 1 of 2 · 4 players in', 4]);
        });

        test('should tell the apples at once on a page hidden, and reveal none of them once shown again', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            visible.set(false);

            // When
            await vote('Gold apple');
            await othersVote([RED, RED, SILVER]);

            // Then
            await until(() => status() === PICK && history().length === 1);
            expect(play.mock.calls.filter(([effect]) => effect === SoundEffect.APPLE_FALL)).toHaveLength(1);

            // When
            visible.set(true);
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual(PICK);
        });

        test('should leave the apples for good once the page hides meanwhile, the time of a fall over as it hides', async () => {
            // Given
            await started();
            await revealed('Gold apple', [RED, RED, SILVER]);
            const late: RevealTimer['running'] = timer.running;

            // When the timer runs before the page told it of the change
            visible.set(false);
            late?.over();
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect([status(), baskets()[2]]).toEqual([PICK, 'Red2 bob carol −100']);

            // When
            visible.set(true);
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual(PICK);
        });

        test('should show the apples and the verdict at once on a page asking for no motion, the time to read them kept', async () => {
            // Given
            reduced.set(true);
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When
            await revealed('Gold apple', [RED, RED, SILVER]);

            // Then
            expect(baskets()).toEqual(['Gold1 alice +100', 'Silver1 dave +100', 'Red2 bob carol −100']);
            expect(status()).toEqual('The apples are revealed…');
            expect(play.mock.calls.filter(([effect]) => effect === SoundEffect.APPLE_FALL)).toHaveLength(1);

            // When
            await elapse(HELD.stay);

            // Then
            expect(status()).toEqual(PICK);
        });

        test('should reveal the last count only, several ones told in one render', async () => {
            // Given a page frozen while two rounds were counted
            await started();
            const game: EdenGameState = session().game() as EdenGameState;
            const everyone: ReadonlyArray<number> = [0, 1, 2, 3];

            // When
            for (const apples of [[RED, RED, RED, RED], [GOLD, GOLD, RED, RED]]) {
                everyone.forEach((player: number) => game.commitApple(player));
                everyone.forEach((player: number) => game.revealApple(player, apples[player]));
            }
            await fixture.whenStable();

            // Then
            expect([text('#round'), history().length, seat(0)]).toEqual(['Round 2 of 2 · 4 players in', 1, 'alice | Balance: +100 million']);

            // When
            await toVerdict(3);

            // Then
            expect([history().length, seat(0)]).toEqual([2, 'alice | Balance: +200 million | +100 million']);
        });

        test('should reveal nothing of the history of the room to a page joining it, then the apples it sees', async () => {
            // Given
            await started();
            await revealed('Gold apple', [RED, RED, SILVER]);
            fixture.destroy();
            expect(timer.running).toBeNull();

            // When Fay joins
            fixture = TestBed.createComponent(EdenTableComponent);
            const room: Room<EdenPayloads> = hub.room('fay');
            fixture.componentRef.setInput('room', room);
            await fixture.whenStable();
            hub.replay(room);

            // Then the last count shows
            await until(() => status() === 'Waiting for the apples of alice, bob, carol, dave.');
            expect(timer.running).toBeNull();
            expect(baskets()[2]).toEqual('Red2 bob carol −100');

            // When the next apples are counted, Alice, gone, out of time
            await othersVote([GOLD, GOLD, SILVER]);
            await eventually(() => expect(of('bob').game()?.committed()).toHaveLength(3));
            hub.time = LATER;
            of('bob').claimTimeout();
            await until(() => timer.running !== null);

            // Then
            expect([status(), baskets()]).toEqual(['The apples are revealed…', ['Gold0', 'Silver0', 'Red0']]);
        });

        test('should keep the seats of a spectator in their order until the last round was read, its winners in green', async () => {
            // Given Alice watches
            await table();
            OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index));
            await until(() => session().tableSeats.taken().length === 3);
            getReady(others.values());
            await until(() => status() === 'Waiting for the apples of bob, carol, dave.');
            const playing: ReadonlyArray<string> = ['seat-1', 'seat-2', 'seat-0'];
            expect(seatIds()).toEqual(playing);
            await othersVote([RED, RED, RED]);
            await until(() => timer.running !== null);
            await toVerdict(3);
            await elapse(HELD.stay);

            // When
            await othersVote([GOLD, GOLD, SILVER]);
            await until(() => timer.running !== null);

            // Then
            expect(session().over()).toBe(true);
            expect(seatIds()).toEqual(playing);
            await toVerdict(2);
            expect(seatIds()).toEqual(playing);

            // When
            await elapse(HELD.stay);

            // Then the first free seat comes at the bottom, the one it may take
            expect(seatIds()).toEqual([4, 5, 6, 7, 0, 1, 2, 3].map((index: number) => `seat-${ index }`));
            expect(element().querySelector('#winners .badge-win')?.textContent).toEqual('Winners: bob, carol');
        });
    });

    describe('the clock', () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        async function elapse(seconds: number): Promise<void> {
            vi.advanceTimersByTime(seconds * 1000);
            await fixture.whenStable();
        }

        test('should hurry the local player, then claim the time over, every player missing the vote', async () => {
            // Given
            await started();

            // When
            await elapse(LIGHT.defaultVoteTime - 4);

            // Then
            expect(status()).toEqual('Hurry: your time runs out!');
            expect(text('#vote-clock')).toEqual('0:04');

            // When
            hub.time = LATER;
            await elapse(4);

            // Then
            await until(() => session().game()?.round() === 1);
            expect(history()).toEqual(['Round 1: no apple counted', 'alice, bob, carol, dave: no apple in time, −100 million']);
            expect(seat(0)).toEqual('alice | Late | Balance: −100 million | −100 million');
            expect(text('#vote-clock')).toEqual('1:00');
        });

        test('should claim nothing on a late tick of the clock of a phase closed', async () => {
            // Given the clock of the first vote
            await started();
            const clock: PhaseClock = TestHelper.cast<{ clock: PhaseClock }>(fixture.componentInstance).clock;
            const clockOfTheVote: string = clock.roundKey();
            await vote('Gold apple');
            await othersVote([GOLD, GOLD, GOLD]);
            await until(() => session().game()?.round() === 1);

            // When it ticks once the next vote opened, before its effect stops it
            clock.timeOut(clockOfTheVote);

            // Then
            expect(hub.types()).not.toContain(GEGameSessionType.TIMEOUT);
        });

        test('should claim again a little later, its claim too early on the time of the chain', async () => {
            // Given
            await started();

            // When the time of the chain stands still
            await elapse(LIGHT.defaultVoteTime);

            // Then
            await until(() => session().voidedClaims() === 1);
            expect(text('#vote-clock')).toEqual('0:05');

            // When
            hub.time = LATER;
            await elapse(5);

            // Then
            await until(() => session().game()?.round() === 1);
        });

        test('should wait longer for a player away', async () => {
            // Given
            await started();

            // When
            hub.leave(rooms.get('dave') as Room<EdenPayloads>);

            // Then the local player to vote reads its own prompt, then the player away
            await until(() => session().awayPlayers().length === 1);
            expect(status()).toEqual(PICK);
            await vote('Gold apple');
            await until(() => status() === 'Waiting for dave to come back…');
        });

        test('should wait longer for a player away during the draw', async () => {
            // Given the draw waiting for Dave
            await seated();
            await drawnWithoutDave();
            await until(() => status() === 'The game starts: waiting for dave.');

            // When
            hub.leave(rooms.get('dave') as Room<EdenPayloads>);
            await until(() => session().awayPlayers().length === 1);
            await elapse(LIGHT.drawTime - 1);

            // Then
            expect(text('#vote-clock')).toEqual(`0:${ LIGHT.awayTime + 1 }`);
        });

        test('should give no more time to a vote waiting for a player away already late, its seat late still', async () => {
            // Given Dave away, late at the first vote
            await started();
            hub.leave(rooms.get('dave') as Room<EdenPayloads>);
            await until(() => session().awayPlayers().length === 1);
            await vote('Red apple');
            await othersVote([RED, RED]);
            await elapse(LIGHT.defaultVoteTime - 1);
            expect(text('#vote-clock')).toEqual(`0:${ LIGHT.awayTime + 1 }`);
            hub.time = LATER;
            await elapse(LIGHT.awayTime + 1);
            await until(() => status() === PICK);
            expect(seat(3)).toContain('Late');

            // When the second vote waits for Dave
            await vote('Red apple');
            await othersVote([RED, RED]);
            await elapse(LIGHT.defaultVoteTime - 1);

            // Then
            expect(text('#vote-clock')).toEqual('0:01');
            expect(seat(3)).toContain('Late');
        });
    });
});
