import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { SeededRandom } from '@app/modules/commit-reveal/classes/seeded-random';
import { ChipFlight, ChipFlightsComponent } from '@app/modules/game-table/components/chip-flights/chip-flights.component';
import { PrivateConversation } from '@app/modules/private-conversations/classes/private-conversation';
import { PrivatePayloads } from '@app/modules/private-conversations/classes/private-messages';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { choiceAreaOption, choiceFieldOption, stakeFieldInput } from '@testing/text-field.helper';
import { TestHelper } from '@testing/test.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, MockInstance, test, vi } from 'vitest';
import { FixedRoulettePayloads, FRGameSessionType } from '../../classes/game-sessions/fixed-roulette-messages';
import { FixedRouletteSession } from '../../classes/game-sessions/fixed-roulette-session';
import { FixedRouletteGameState, FixedRoulettePhase } from '../../classes/rules/fixed-roulette-game-state';
import { Bets, FIXED_ROULETTE_RULES, FixedRouletteRules } from '../../classes/rules/fixed-roulette-rules';
import { BALL_ROLL } from '../fixed-wheel/fixed-wheel.component';
import { FIXED_ROULETTE_SESSION_OPTIONS, FixedTableComponent } from './fixed-table.component';

type Payloads = FixedRoulettePayloads & PrivatePayloads;

/** Two games a match: the specs play one to its end quickly */
const LIGHT: FixedRouletteRules = { ...FIXED_ROULETTE_RULES, games: 2 };
/** The time of the chain past any phase: a claim then counts */
const LATER: number = 1_000_000;
/** The time the ball rolls to its pocket, in seconds: the sounds of the chips settled wait for it */
const ROLL: number = 0.04;

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('FixedTableComponent', { timeout: 30_000 }, () => {
    let hub: RoomHub<Payloads>;
    let fixture: ComponentFixture<FixedTableComponent>;
    let others: Map<string, FixedRouletteSession>;
    let rooms: Map<string, Room<Payloads>>;

    const element = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string => element().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const status = (): string => text('output');
    const seat = (place: 'top' | 'bottom'): HTMLElement => element().querySelector(`#seat-${ place }`) as HTMLElement;
    const buttons = (root: ParentNode = element()): HTMLButtonElement[] => Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
    const button = (label: string, root?: ParentNode): HTMLButtonElement | undefined =>
        buttons(root).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);
    const of = (name: string): FixedRouletteSession => others.get(name) as FixedRouletteSession;
    const session = (): FixedRouletteSession => TestHelper.cast<{ session(): FixedRouletteSession }>(fixture.componentInstance).session();
    const phase = (): FixedRoulettePhase | undefined => session().game()?.phase();
    const round = (): number | undefined => session().game()?.round();
    const history = (): ReadonlyArray<string> => fixture.componentInstance.history().map(translated);
    const inMatch = (): boolean => TestHelper.cast<{ inMatch(): boolean }>(fixture.componentInstance).inMatch();
    const flights = (): ChipFlightsComponent => TestHelper.cast<{ chipFlights(): ChipFlightsComponent }>(fixture.componentInstance).chipFlights();
    const conversations = (): ReadonlyArray<Readonly<PrivateConversation>> => fixture.componentInstance.conversations().conversations();
    /** The ball the disk shows, by its kind: none while no ball shows */
    const diskBall = (): string | null => element().querySelector('[data-ball]')?.getAttribute('data-ball') ?? null;
    const formError = (): string => text('#actions .form-error');
    /** What a seat shows: its player, its part in the game and its chips */
    const seatOf = (place: 'top' | 'bottom'): ReadonlyArray<string | null> => [
        seat(place).querySelector('span')?.textContent?.trim() ?? null,
        seat(place).querySelector('.badge:not(.gain)')?.textContent?.trim() ?? null,
        seat(place).querySelector('span.font-medium.tabular-nums')?.textContent?.trim() ?? null,
    ];
    /** The button of the local player ready, none for a spectator */
    const readyButton = (): HTMLButtonElement | null => element().querySelector<HTMLButtonElement>('#ready');
    /** The players whose seat shows them ready, the top one first */
    const readyPlayers = (): ReadonlyArray<string | null> => (['top', 'bottom'] as const).filter((place: 'top' | 'bottom') => seat(place).querySelector('.ready') !== null)
        .map((place: 'top' | 'bottom') => seatOf(place)[0]);
    /** The times to bet the table offers: the one picked, and the ones the local player may pick */
    const betTimes = (): Readonly<Record<'picked' | 'offered', ReadonlyArray<string>>> => {
        const options: ReadonlyArray<HTMLButtonElement> = ['30 s', '1 min', '2 min', '5 min'].map((option: string) => choiceFieldOption(element(), 'Time to bet', option));
        const labels = (kept: (option: HTMLButtonElement) => boolean): ReadonlyArray<string> => options.filter(kept).map((option: HTMLButtonElement) => option.textContent.trim());
        return { picked: labels((option: HTMLButtonElement) => option.getAttribute('aria-checked') === 'true'), offered: labels((option: HTMLButtonElement) => !option.disabled) };
    };
    /** The chips flown, by their amounts and delays, in the order they took off */
    const flown = (launch: MockInstance<ChipFlightsComponent['launch']>): ReadonlyArray<[number, number | undefined]> =>
        launch.mock.calls.flatMap(([launched]: [ReadonlyArray<Readonly<ChipFlight>>]) => launched.map((flight: Readonly<ChipFlight>): [number, number | undefined] => [flight.amount, flight.delay]));

    async function until(check: () => boolean): Promise<void> {
        await eventually(async () => {
            await fixture.whenStable();
            expect(check(), `status: ${ status() } | phase: ${ phase() } | awaited: ${ session().awaited() } | held: ${ hub.held.map(({ from, type }) => `${ from } ${ type }`) }`).toBe(true);
        });
        // The table shows what the check read
        await fixture.whenStable();
    }

    /** The ball revealed stayed its moment in its pocket: the table takes it away, the form of the next game shows */
    async function rested(): Promise<void> {
        (element().querySelector('[data-ball="last"]') as HTMLElement).dispatchEvent(new Event('animationend', { bubbles: true }));
        await fixture.whenStable();
    }

    /**
     * The ball of a game settled rolls to its pocket, the table keeping the game as it was: once there, the table shows the
     * game settled, then takes the ball away once it stayed its moment, unless the spec looks at it first
     */
    async function rolled(stays: boolean = false): Promise<void> {
        await until(() => element().querySelector('.rolling') !== null);
        (element().querySelector('.rolling [data-ball]') as HTMLElement).dispatchEvent(new Event('animationend', { bubbles: true }));
        await fixture.whenStable();
        if (!stays) {
            await rested();
        }
    }

    async function click(label: string, root?: ParentNode): Promise<void> {
        (button(label, root) as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    async function type(label: string, value: string): Promise<void> {
        const input: HTMLInputElement = stakeFieldInput(element(), label);
        input.value = value;
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('blur'));
        await fixture.whenStable();
    }

    async function pick(label: string, option: string): Promise<void> {
        choiceFieldOption(element(), label, option).click();
        await fixture.whenStable();
    }

    /** The croupier clicks the place of the ball of its pocket */
    async function pickBall(pocket: number): Promise<void> {
        choiceAreaOption(element(), 'Pocket of the ball', String(pocket)).click();
        await fixture.whenStable();
    }

    /** The bets typed in the fields of the pockets, an empty one left empty */
    async function typeBets(bets: ReadonlyArray<string>): Promise<void> {
        for (const [index, chips] of bets.entries()) {
            await type(`Chips on ${ index + 1 }`, chips);
        }
    }

    /** The table of Alice in the room, Bob and Eve on their pages */
    async function table(rules: FixedRouletteRules = LIGHT): Promise<void> {
        TestBed.configureTestingModule({
            providers: [{ provide: FIXED_ROULETTE_SESSION_OPTIONS, useValue: { rules } }, { provide: BALL_ROLL, useValue: ROLL * 1000 }, MatchLeaveWarning],
        });
        fixture = TestBed.createComponent(FixedTableComponent);
        const room: Room<Payloads> = hub.room('alice');
        rooms.set('alice', room);
        fixture.componentRef.setInput('room', room);
        ['bob', 'eve'].forEach((name: string) => {
            const other: Room<Payloads> = hub.room(name);
            rooms.set(name, other);
            others.set(name, new FixedRouletteSession(other, { rules }));
        });
        await fixture.whenStable();
    }

    /** Both players get ready, once every page shows the same table: the match starts */
    async function allReady(): Promise<void> {
        const sessions: ReadonlyArray<FixedRouletteSession> = [session(), ...others.values()];
        await eventually(() => sessions.forEach((page: FixedRouletteSession) =>
            expect([page.started(), page.pastGames().length, page.players()]).toEqual([false, session().pastGames().length, session().players()])));
        getReady(sessions);
        await until(() => session().started());
    }

    /** Alice at the bottom, the first seat, Bob at the top, both ready: she is the croupier of the first game */
    async function started(rules?: FixedRouletteRules): Promise<void> {
        await table(rules);
        await click('Sit here', seat('bottom'));
        of('bob').takeSeat(1);
        await until(() => session().players().length === 2);
        await allReady();
        await until(() => status() === 'Place the ball and bet: the ball stays sealed until the punter bet.');
    }

    /** Alice places the ball and bets through her form: Bob bets next */
    async function placed(pocket: number, bets: ReadonlyArray<string>): Promise<void> {
        await pickBall(pocket);
        await typeBets(bets);
        await click('Place the ball and bet');
        await until(() => phase() === FixedRoulettePhase.BETTING);
    }

    /** Bob, the punter, bets: Alice reveals her ball, the game is settled */
    async function betBy(name: string, bets: Bets): Promise<void> {
        const settled: number = session().step();
        await eventually(() => expect(of(name).canBet()).toBe(true));
        of(name).bet(bets);
        await until(() => session().step() > settled + 1);
        await rolled();
    }

    /** Bob, the croupier of a game, places the ball and bets */
    async function placedBy(name: string, pocket: number, bets: Bets): Promise<void> {
        await eventually(() => expect(of(name).canPlace()).toBe(true));
        await of(name).place(pocket, bets);
        await until(() => phase() === FixedRoulettePhase.BETTING);
    }

    /** Alice, the punter, bets through her form: the game is settled once Bob's page revealed the ball */
    async function bet(bets: ReadonlyArray<string>): Promise<void> {
        const settled: number = session().step();
        await typeBets(bets);
        await click('Bet');
        await until(() => session().step() > settled + 1);
        await rolled();
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<Payloads>();
        others = new Map();
        rooms = new Map();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        // The player of the first seat is the croupier of the first game
        vi.spyOn(SeededRandom.prototype, 'below').mockResolvedValue(0);
    });

    afterEach(() => {
        fixture.destroy();
        others.forEach((other: FixedRouletteSession) => other.destroy());
        vi.restoreAllMocks();
    });

    test('should show the two seats before the match, and start it once both players are ready, with the time of the bets the first one picked', async () => {
        // Given
        await table();

        // Then the first seat at the bottom for a spectator, the only one offered
        expect(element().querySelectorAll('app-fixed-seat')).toHaveLength(2);
        expect(status()).toEqual('0 players seated: the match needs two players.');
        expect(text('#seat-top')).toEqual('Free seat');
        expect(button('Sit here', seat('top'))).toBeUndefined();
        expect(element().querySelector('#game')).toBeNull();
        expect(text('#bank')).toEqual('Bank: 0 chips');
        expect(element().querySelectorAll('#cloth [id^="pocket-"]')).toHaveLength(4);
        expect(diskBall()).toBeNull();
        expect(conversations()).toEqual([]);

        // When
        await click('Sit here', seat('bottom'));

        // Then
        await until(() => status() === '1 player seated: the match needs two players.');
        expect(button('Leave', seat('bottom'))).toBeDefined();

        // When
        of('bob').takeSeat(1);

        // Then
        await until(() => status() === 'Pick the settings, then click Ready.');
        expect(betTimes()).toEqual({ picked: ['1 min'], offered: ['30 s', '1 min', '2 min', '5 min'] });

        // When
        await pick('Time to bet', '30 s');

        // Then every page shows it
        await until(() => ['bob', 'eve'].every((name: string) => of(name).matchStart.setup().betTime === 30));
        expect(betTimes().picked).toEqual(['30 s']);

        // When Bob is ready
        of('bob').matchStart.toggle();

        // Then the match waits for Alice
        await until(() => text('#ready-count') === 'Ready: 1/2');
        expect([readyPlayers(), status(), session().started()]).toEqual([['bob'], 'Pick the settings, then click Ready.', false]);

        // When
        readyButton()?.click();
        await until(() => status() === 'Place the ball and bet: the ball stays sealed until the punter bet.');

        // Then
        expect(of('eve').setup()).toEqual({ betTime: 30 });
        expect([text('#game'), text('#terms')]).toEqual(['Game 1 of 2', 'Bets of 30 s']);
        expect(seatOf('bottom')).toEqual(['alice', 'Croupier', '500 chips']);
        expect(seatOf('top')).toEqual(['bob', 'Punter', '500 chips']);
        expect(text('#last-game')).toEqual('');
        expect([element().querySelector('#setup'), readyButton(), readyPlayers()]).toEqual([null, null, []]);
        expect(inMatch()).toBe(true);
        expect(conversations().map((conversation: Readonly<PrivateConversation>) => [conversation.id, conversation.members, conversation.open, conversation.watched]))
            .toEqual([['fr-0-0', ['alice', 'bob'], true, true]]);
    });

    test('should tell a spectator the settings and the players ready, then the draw of the croupier', async () => {
        // Given
        await table();
        of('bob').takeSeat(0);
        of('eve').takeSeat(1);

        // Then
        await until(() => status() === 'Waiting for bob, eve to be ready.');
        expect([readyButton(), text('#ready-count'), betTimes()]).toEqual([null, 'Ready: 0/2', { picked: ['1 min'], offered: [] }]);

        // When
        of('bob').configure({ betTime: 120 });
        await until(() => betTimes().picked.join() === '2 min');
        of('eve').matchStart.toggle();

        // Then
        await until(() => status() === 'Waiting for bob to be ready.');
        expect([text('#ready-count'), readyPlayers()]).toEqual(['Ready: 1/2', ['eve']]);

        // When
        hub.hold('eve');
        of('bob').matchStart.toggle();

        // Then
        await until(() => status() === 'The match starts: waiting for eve.');
        expect(seatOf('top')).toEqual(['eve', null, null]);
        hub.release();

        // When
        await until(() => phase() === FixedRoulettePhase.PLACING);

        // Then a spectator sees the match from the first seat
        expect(status()).toEqual('bob places the ball and bets…');
        expect(seatOf('bottom')).toEqual(['bob', 'Croupier', '500 chips']);
        expect(text('#terms')).toEqual('Bets of 2 min');
    });

    test('should follow the settings the first player seated picks, the local player seated second agreeing to them', async () => {
        // Given
        await table();
        of('bob').takeSeat(0);
        await until(() => session().players().length === 1);
        await click('Sit here', seat('bottom'));

        // Then
        await until(() => status() === 'bob picks the settings: click Ready if they suit you.');
        expect(betTimes()).toEqual({ picked: ['1 min'], offered: [] });

        // When
        readyButton()?.click();

        // Then
        await until(() => status() === 'Waiting for bob to be ready.');
        expect([readyButton()?.getAttribute('aria-pressed'), text('#ready-count'), readyPlayers()]).toEqual(['true', 'Ready: 1/2', ['alice']]);

        // When Bob picks another time
        of('bob').configure({ betTime: 300 });

        // Then Alice has to agree again
        await until(() => betTimes().picked.join() === '5 min');
        expect([status(), betTimes().offered]).toEqual(['bob picks the settings: click Ready if they suit you.', []]);
        expect([readyButton()?.getAttribute('aria-pressed'), text('#ready-count'), readyPlayers()]).toEqual(['false', 'Ready: 0/2', []]);

        // When
        await allReady();

        // Then
        expect([text('#terms'), element().querySelector('#setup')]).toEqual(['Bets of 5 min', null]);
    });

    test('should wait for a player away before the match, the local player getting ready once it is back', async () => {
        // Given
        await table();
        await click('Sit here', seat('bottom'));
        of('bob').takeSeat(1);
        await until(() => session().players().length === 2);

        // When
        hub.leave(rooms.get('bob') as Room<Payloads>);

        // Then
        await until(() => status() === 'Waiting for bob to come back, or for the seat to be freed.');
        expect(readyButton()?.disabled).toBe(true);

        // When
        hub.back(rooms.get('bob') as Room<Payloads>);

        // Then
        await until(() => status() === 'Pick the settings, then click Ready.');
        expect(readyButton()?.disabled).toBe(false);
    });

    test('should show the stakes of the top seat above, the local player seated second', async () => {
        // Given Bob in the first seat, Alice below him in the second one
        await table();
        of('bob').takeSeat(0);
        await until(() => session().players().length === 1);
        await click('Sit here', seat('bottom'));
        await until(() => session().players().length === 2);
        await allReady();
        await until(() => phase() === FixedRoulettePhase.PLACING);

        // Then
        expect(seatOf('top')).toEqual(['bob', 'Croupier', '500 chips']);
        expect(status()).toEqual('bob places the ball and bets…');

        // When
        await placedBy('bob', 1, [0, 0, 7, 0]);

        // Then
        expect(text('[data-stake="3-top"]')).toEqual('7');
        // The field of the local player in place of its stake
        expect(stakeFieldInput(element(), 'Chips on 3').closest('[data-stake]')?.getAttribute('data-stake')).toEqual('3-bottom');
        expect(stakeFieldInput(element(), 'Chips on 3').getAttribute('form')).toEqual('bet-form');
        expect(element().querySelector('#pocket-3')?.getAttribute('aria-label')).toEqual('Pocket 3, bob: 7 chips');
        expect(diskBall()).toBeNull();
        expect(status()).toEqual('Bet, reading the bets of bob.');
        expect(text('#bet-form p')).toEqual('bob bets 7 chips: bet as many at least, on 2 pockets at most.');
    });

    test('should seal the ball the croupier places on its page only, refuse the bets beyond the rules, then settle the game', async () => {
        // Given
        await started();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const launch = vi.spyOn(flights(), 'launch');

        // When nothing is picked nor bet
        await click('Place the ball and bet');

        // Then the pocket first
        expect(formError()).toEqual('Pick the pocket of the ball');

        // When
        await pickBall(2);

        // Then
        expect(formError()).toEqual('Bet 1 chip at least');
        expect(element().querySelector('[data-ghost]')?.getAttribute('data-ghost')).toEqual('2');

        // When
        await type('Chips on 1', '-1');

        // Then the field refused is marked, its error told by the form
        expect(formError()).toEqual('No negative bet');
        expect(stakeFieldInput(element(), 'Chips on 1').closest('app-stake-field')?.classList).toContain('stake-invalid');

        // When
        await type('Chips on 1', '1.5');

        // Then
        expect(formError()).toEqual('Bet whole chips');

        // When
        await type('Chips on 1', '501');
        await click('Place the ball and bet');

        // Then
        expect(formError()).toEqual('You hold 500 chips only');
        expect(hub.types()).not.toContain(FRGameSessionType.COMMIT);

        // When its commitment waits for the chain
        hub.hold('alice');
        await typeBets(['', '15', '50', '']);
        await click('Place the ball and bet');

        // Then only its page knows the ball
        await until(() => status() === 'Your ball is sealed: bob bets next…');
        expect(text('app-fixed-wheel p')).toEqual('Your ball, sealed: pocket 2');
        expect(diskBall()).toEqual('sealed');
        expect(element().querySelector('#pocket-2')?.classList).toContain('pocket-sealed');
        expect(element().querySelector('#place-form')).toBeNull();
        expect(element().querySelector('app-fixed-wheel input')).toBeNull();

        // When
        hub.release();
        await until(() => phase() === FixedRoulettePhase.BETTING);

        // Then
        expect(status()).toEqual('bob bets…');
        expect(seatOf('bottom')).toEqual(['alice', 'Croupier', '435 chips']);
        expect(element().querySelector('#pocket-2')?.getAttribute('aria-label')).toEqual('Pocket 2, your ball, sealed, alice: 15 chips');
        expect(of('bob').myBall()).toBeNull();
        expect(of('eve').myBall()).toBeNull();
        expect(flown(launch)).toEqual([[15, 0], [50, 0]]);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);

        // When the reveal of Alice waits
        hub.hold('alice');
        await eventually(() => expect(of('bob').canBet()).toBe(true));
        of('bob').bet([0, 35, 0, 30]);

        // Then
        await until(() => status() === 'The ball is revealed…');
        expect(text('[data-stake="4-top"]')).toEqual('30');

        // When
        hub.release();
        await until(() => round() === 1);
        await until(() => element().querySelector('.rolling') !== null);

        // Then the ball rolls to its pocket, the table keeping the game as it was
        expect(status()).toEqual('The ball is revealed…');
        expect(diskBall()).toEqual('last');
        expect(text('app-fixed-wheel p')).toEqual('');
        expect(text('#last-game')).toEqual('');
        expect(history()).toEqual([]);
        expect(seatOf('bottom')).toEqual(['alice', 'Croupier', '435 chips']);
        expect(seat('bottom').querySelector('.gain')).toBeNull();
        expect(text('[data-stake="2-bottom"]')).toEqual('15');
        expect(text('#game')).toEqual('Game 1 of 2');
        expect(element().querySelector('#clock')).toBeNull();
        expect(element().querySelector('.clock-ring')).toBeNull();
        expect(flown(launch).slice(2)).toEqual([[35, 0], [30, 0]]);
        expect(play).toHaveBeenCalledWith(SoundEffect.FIXED_BALL_DROP, 0);

        // When the ball reached its pocket
        await rolled(true);

        // Then the shares of the chips lost, 15 to 35, and the ball of the game until the next one is placed
        const settled: string = 'Game 1: ball in pocket 2, both players on it. alice (croupier) −26 chips, bob (punter) +26 chips';
        expect(text('#last-game')).toEqual(settled);
        expect(history()).toEqual([settled]);
        expect(seatOf('bottom')).toEqual(['alice', 'Punter', '474 chips']);
        expect(seatOf('top')).toEqual(['bob', 'Croupier', '526 chips']);
        expect(text('app-fixed-wheel p')).toEqual('Last ball: pocket 2');
        expect(diskBall()).toEqual('last');
        expect(text('[data-stake="2-bottom"]')).toEqual('');
        expect(text('#game')).toEqual('Game 2 of 2');
        expect([text('#seat-bottom .gain'), text('#seat-top .gain')]).toEqual(['−26', '+26']);
        expect(element().querySelector('#pocket-2')?.classList).toContain('pocket-hit');
        expect(flown(launch).slice(4)).toEqual([[15, 0], [35, 0], [24, 0], [26, 0], [30, 0]]);
        expect(play).toHaveBeenCalledWith(SoundEffect.POKER_POT_LOST, ROLL);
        expect(status()).toEqual('bob places the ball and bets…');

        // When the ball stayed its moment in its pocket
        await rested();

        // Then the wheel is bare for the next game, the game over last told still
        expect(diskBall()).toBeNull();
        expect(text('app-fixed-wheel p')).toEqual('');
        expect(element().querySelector('#pocket-2')?.getAttribute('aria-label')).toEqual('Pocket 2');
        expect(element().querySelector('#pocket-2')?.classList).not.toContain('pocket-hit');
        expect(text('#last-game')).toEqual(settled);
        expect([text('#seat-bottom .gain'), text('#seat-top .gain')]).toEqual(['−26', '+26']);

        // When the croupier of the second game places its own ball
        await placedBy('bob', 3, [10, 0, 0, 0]);

        // Then no ball shows on the page of the punter, which bets: the gains of the game before are gone
        expect(diskBall()).toBeNull();
        expect(element().querySelector('#pocket-3')?.getAttribute('aria-label')).toEqual('Pocket 3');
        expect(element().querySelector('#bet-form')).not.toBeNull();
        expect(seat('bottom').querySelector('.gain')).toBeNull();
    });

    test('should show no error of the bets before the player types them, a pocket picked or in its next game of each side', async () => {
        // Given four games: each player places twice and bets twice
        await started({ ...LIGHT, games: 4 });

        // When the croupier picks its pocket only
        await pickBall(2);

        // Then
        expect(formError()).toEqual('');

        // When
        await click('Place the ball and bet');

        // Then
        expect(formError()).toEqual('Bet 1 chip at least');

        // When the second game: Alice bets, nothing first
        await typeBets(['1', '', '', '']);
        await click('Place the ball and bet');
        await until(() => phase() === FixedRoulettePhase.BETTING);
        await betBy('bob', [1, 0, 0, 0]);
        await placedBy('bob', 3, [0, 0, 10, 0]);
        await click('Bet');

        // Then
        expect(formError()).toEqual('Bet 10 chips at least, as many as bob');

        // When the third game: Alice places again
        await bet(['', '', '10', '']);

        // Then
        expect(status()).toEqual('Place the ball and bet: the ball stays sealed until the punter bet.');
        expect(formError()).toEqual('');

        // When the fourth game: Alice bets again
        await placed(1, ['1', '', '', '']);
        await betBy('bob', [1, 0, 0, 0]);
        await placedBy('bob', 3, [0, 0, 10, 0]);

        // Then
        expect(element().querySelector('#bet-form')).not.toBeNull();
        expect(formError()).toEqual('');
    });

    test('should let the punter bet as many chips as the croupier on 2 pockets at most, then end the match', async () => {
        // Given Bob places the second ball
        await started();
        await placed(1, ['1', '', '', '']);
        await betBy('bob', [1, 0, 0, 0]);
        await placedBy('bob', 3, [0, 0, 10, 0]);
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When nothing is bet
        await click('Bet');

        // Then
        expect(formError()).toEqual('Bet 10 chips at least, as many as bob');

        // When
        await typeBets(['5', '5', '5', '']);

        // Then
        expect(formError()).toEqual('Bet on 2 pockets at most');

        // When
        await typeBets(['600', '', '', '']);

        // Then
        expect(formError()).toEqual('You hold 500 chips only');
        expect(hub.delivered.filter(({ from, type: sent }) => from === 'alice' && sent === FRGameSessionType.BET)).toEqual([]);

        // When the reveal of Bob waits
        hub.hold('bob');
        await typeBets(['', '', '10', '']);
        await click('Bet');

        // Then
        await until(() => status() === 'The ball is revealed…');

        // When
        hub.release();
        await until(() => session().over());
        await until(() => element().querySelector('.rolling') !== null);

        // Then the table keeps the end of the match for itself while the ball rolls
        expect(status()).toEqual('The ball is revealed…');
        expect(element().querySelector('#result')).toBeNull();
        expect(button('Play again')).toBeUndefined();

        // When the ball reached its pocket
        await rolled(true);

        // Then the match is over, its ball staying a moment: the next match waits for it
        expect(status()).toEqual('The match is over.');
        expect(text('#result')).toEqual('A draw, 500 chips each');
        expect(button('Play again')).toBeUndefined();

        // When
        await rested();

        // Then
        expect(status()).toEqual('The match is over.');
        expect(text('#last-game')).toEqual('Game 2: ball in pocket 3, both players on it. bob (croupier) 0 chips, alice (punter) 0 chips');
        expect(text('#result')).toEqual('A draw, 500 chips each');
        expect(element().querySelector('#result')?.classList).toContain('badge-draw');
        expect(seatOf('bottom')).toEqual(['alice', null, '500 chips']);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, ROLL);
        expect(play).toHaveBeenCalledWith(SoundEffect.GAME_DRAW, expect.any(Number));
        expect(history()).toHaveLength(2);
        expect(inMatch()).toBe(false);
        expect(conversations().map((conversation: Readonly<PrivateConversation>) => conversation.open)).toEqual([false]);

        // When
        await click('Play again');

        // Then the conversation of the match over kept, closed
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Match 1: A draw, 500 chips each');
        expect(status()).toEqual('Pick the settings, then click Ready.');
        expect(element().querySelector('#game')).toBeNull();
        expect(text('#last-game')).toEqual('');
        expect(conversations().map((conversation: Readonly<PrivateConversation>) => [conversation.id, conversation.open])).toEqual([['fr-0-0', false]]);
    });

    test('should ask the punter holding fewer chips than the croupier for all of them, the bank taking the chips off the ball', async () => {
        // Given 10 chips each, Bob winning 4 of Alice in the first game
        await started({ ...LIGHT, startChips: 10 });
        await placed(2, ['4', '', '', '']);
        await betBy('bob', [0, 4, 0, 0]);
        await placedBy('bob', 2, [8, 0, 0, 0]);
        const launch = vi.spyOn(flights(), 'launch');

        // Then
        expect(text('#bet-form p')).toEqual('bob bets 8 chips: bet all your chips, on 2 pockets at most.');

        // When
        await typeBets(['5', '', '', '']);
        await click('Bet');

        // Then
        expect(formError()).toEqual('You hold fewer chips than bob bet: bet all your chips');

        // When
        await bet(['6', '', '', '']);

        // Then
        await until(() => session().over());
        expect(text('#last-game')).toEqual('Game 2: ball in pocket 2, no one on it. bob (croupier) −8 chips, alice (punter) −6 chips');
        expect(text('#bank')).toEqual('Bank: 14 chips');
        expect(text('#result')).toEqual('bob wins: alice has no chip left');
        expect(element().querySelector('#result')?.classList).toContain('badge-win');
        // The bet of Alice, then the chips of both players to the bank
        expect(flown(launch)).toEqual([[6, 0], [8, 0], [6, 0]]);
    });

    test('should show no error of a form a player out of time left touched, in its next match', async () => {
        // Given Alice, the croupier, sends her form empty, then runs out of time
        await started();
        await click('Place the ball and bet');
        expect(formError()).toEqual('Pick the pocket of the ball');
        hub.time = LATER;
        of('bob').claimTimeout();
        await until(() => session().over());

        // When a new match starts, Alice the croupier of its first game again
        await click('Play again');
        await until(() => !session().started());
        await allReady();
        await until(() => status() === 'Place the ball and bet: the ball stays sealed until the punter bet.');

        // Then
        expect(formError()).toEqual('');
    });

    test('should forfeit the punter not betting in time, the bets of the croupier flying back', async () => {
        // Given
        await started();
        await placed(1, ['3', '', '', '']);
        const launch = vi.spyOn(flights(), 'launch');

        // When the time of the bet is over
        await eventually(() => expect(of('bob').canBet()).toBe(true));
        hub.time = LATER;
        session().claimTimeout();

        // Then
        await until(() => session().over());
        expect(text('#last-game')).toEqual('Game 1: bob does not bet in time and loses the match');
        expect(text('#result')).toEqual('alice wins: bob does not bet in time');
        expect(seatOf('bottom')).toEqual(['alice', null, '500 chips']);
        expect(flown(launch)).toEqual([[3, 0]]);
    });

    test('should forfeit the croupier not placing in time, no chip moving', async () => {
        // Given
        await started();
        const launch = vi.spyOn(flights(), 'launch');

        // When
        hub.time = LATER;
        of('bob').claimTimeout();

        // Then
        await until(() => session().over());
        expect(text('#result')).toEqual('bob wins: alice does not place the ball in time');
        expect(flown(launch)).toEqual([]);
    });

    test('should forfeit the croupier not revealing in time, the bets of both players flying back', async () => {
        // Given Bob places the second ball, Alice bets, Bob's reveal held
        await started();
        await placed(1, ['1', '', '', '']);
        await betBy('bob', [1, 0, 0, 0]);
        await placedBy('bob', 4, [0, 0, 0, 2]);
        const launch = vi.spyOn(flights(), 'launch');
        hub.hold('bob');
        await typeBets(['2', '', '', '']);
        await click('Bet');
        await until(() => phase() === FixedRoulettePhase.REVEALING);

        // When
        hub.time = LATER;
        session().claimTimeout();

        // Then
        await until(() => session().over());
        expect(text('#result')).toEqual('alice wins: bob does not reveal the ball in time');
        expect(flown(launch)).toEqual([[2, 0], [2, 0], [2, 0]]);
        hub.release();
    });

    test('should hear the chips moved, without their flights, on a page hidden', async () => {
        // Given
        await started();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const launch = vi.spyOn(flights(), 'launch');

        // When
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        await placed(1, ['5', '', '', '']);

        // Then
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
        expect(launch).not.toHaveBeenCalled();

        // When the game is settled
        const settled: number = session().step();
        await eventually(() => expect(of('bob').canBet()).toBe(true));
        of('bob').bet([5, 0, 0, 0]);
        await until(() => session().step() > settled + 1);

        // Then the table shows it at once, its ball in its pocket: the animations of a hidden page would wait for it
        expect(element().querySelector('.rolling')).toBeNull();
        expect(diskBall()).toBeNull();
        expect(text('#last-game')).toEqual('Game 1: ball in pocket 1, both players on it. alice (croupier) 0 chips, bob (punter) 0 chips');
        expect(play).toHaveBeenCalledWith(SoundEffect.FIXED_BALL_DROP, 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, ROLL);
        expect(launch).not.toHaveBeenCalled();
    });

    test('should settle the chips at once, in the sounds too, on a page asking for no motion', async () => {
        // Given
        TestBed.configureTestingModule({ providers: [{ provide: ReducedMotionService, useValue: { reduced: signal(true) } }] });
        await started();
        await placed(1, ['5', '', '', '']);
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await betBy('bob', [0, 5, 0, 0]);

        // Then
        expect(play).toHaveBeenCalledWith(SoundEffect.FIXED_BALL_DROP, 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.POKER_POT_WON, 0);
    });

    test('should fly no chip to a player gone from its seat before the table shows the last game', async () => {
        // Given the last game, Bob placing, Alice betting
        await started();
        await placed(1, ['1', '', '', '']);
        await betBy('bob', [1, 0, 0, 0]);
        await placedBy('bob', 4, [0, 3, 0, 1]);
        const launch = vi.spyOn(flights(), 'launch');
        // Bob leaves his seat as the match is over, in the same turn as his reveal
        const game: FixedRouletteGameState = session().game() as FixedRouletteGameState;
        const reveal: FixedRouletteGameState['reveal'] = game.reveal.bind(game);
        vi.spyOn(game, 'reveal').mockImplementation((player: number, ball: unknown): Applied => {
            const applied: Applied = reveal(player, ball);
            session().tableSeats.free(1);
            return applied;
        });

        // When both players on the pocket of the ball, Alice taking the chips lost
        await bet(['', '', '', '4']);

        // Then
        await until(() => session().over());
        expect(text('#seat-top')).toEqual('Free seat');
        expect(text('#result')).toEqual('alice wins, 503 chips to 497 chips');
        // The bet of Alice, then her chips back to her and the chips of Bob won by her, none flying back to Bob
        expect(flown(launch)).toEqual([[4, 0], [4, 0], [3, 0]]);
    });

    test('should show a player out of the match taking a seat once it is over, and let a player free the seat of a player away', async () => {
        // Given a match over
        await started();
        await placed(1, ['1', '', '', '']);
        await betBy('bob', [1, 0, 0, 0]);
        await placedBy('bob', 1, [1, 0, 0, 0]);
        await bet(['1', '', '', '']);
        await until(() => session().over());
        expect(seatOf('top')).toEqual(['bob', null, '500 chips']);

        // When Bob leaves his seat to Eve
        of('bob').leaveSeat();
        await until(() => text('#seat-top') === 'Free seat');
        of('eve').takeSeat(1);

        // Then
        await until(() => seatOf('top')[0] === 'eve');
        expect(seatOf('top')).toEqual(['eve', null, null]);

        // When Eve leaves the room
        hub.leave(rooms.get('eve') as Room<Payloads>);
        await until(() => button('Free the seat', seat('top')) !== undefined);
        await click('Free the seat', seat('top'));

        // Then
        await until(() => text('#seat-top') === 'Free seat');

        // When
        await click('Leave', seat('bottom'));

        // Then
        await until(() => session().tableSeats.mySeat() === null);
    });

    test('should let the host, a spectator, free the seat below of a player away', async () => {
        // Given Bob and Eve seated, Alice the host
        await table();
        hub.sequencer.set('alice');
        of('bob').takeSeat(0);
        of('eve').takeSeat(1);
        await until(() => session().players().length === 2);

        // When
        hub.leave(rooms.get('bob') as Room<Payloads>);
        await until(() => button('Free the seat', seat('bottom')) !== undefined);
        await click('Free the seat', seat('bottom'));

        // Then
        await until(() => session().players().length === 1);
        expect(seatOf('bottom')).toEqual(['Free seat', null, null]);
        expect(button('Sit here', seat('bottom'))).toBeDefined();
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

        test('should hurry the croupier, then claim the time over, its ball not placed', async () => {
            // Given
            await started();

            // When
            await elapse(LIGHT.defaultBetTime - 4);

            // Then
            expect(status()).toEqual('Hurry: your time runs out!');
            expect(text('#clock')).toEqual('0:04');
            expect(text('#seat-bottom')).toContain('0:04');

            // When
            hub.time = LATER;
            await elapse(4);

            // Then
            await until(() => session().over());
            expect(text('#result')).toEqual('bob wins: alice does not place the ball in time');
        });

        test('should wait longer for a punter away', async () => {
            // Given
            await started();
            await placed(1, ['1', '', '', '']);

            // When
            hub.leave(rooms.get('bob') as Room<Payloads>);

            // Then
            await until(() => status() === 'Waiting for bob to come back…');
            await elapse(LIGHT.defaultBetTime - 1);
            expect(text('#clock')).toEqual(`0:${ LIGHT.awayTime + 1 }`);
            expect(text('#seat-top')).toContain(`0:${ LIGHT.awayTime + 1 }`);
        });
    });
});
