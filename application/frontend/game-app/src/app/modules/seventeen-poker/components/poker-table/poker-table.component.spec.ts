import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { DeckVerification, MentalDeck } from '@app/modules/mental-poker/classes/mental-deck';
import { DeckPhase } from '@app/modules/mental-poker/classes/mental-deck-state';
import { SraCipher } from '@app/modules/mental-poker/classes/sra-cipher';
import { MentalDeckMessageType } from '@app/modules/mental-poker/mental-deck-messages';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { TEST_GROUP } from '@testing/sra-test-group';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { DEAL_STAGGER, HAND_ENDING } from '../../helpers/table-sound.helper';
import { PokerPayloads, SeventeenPokerSession, SPGameSessionType } from '../../classes/game-sessions/seventeen-poker-session';
import { BetAction } from '../../classes/rules/betting-round';
import { HandEnd, PokerMatchRules, SEVENTEEN_POKER_RULES } from '../../classes/rules/poker-match';
import { PokerSeat } from '../../classes/rules/poker-seat';
import { POKER_SESSION_OPTIONS, SHUFFLE_HOLD, PokerTableComponent } from './poker-table.component';

const cipher = new SraCipher(TEST_GROUP);
/** The status of the local player seated, both seats taken before the match */
const READY_PROMPT: string = 'Click Ready when you want to start.';
const FACE_DOWN: string[] = Array.from({ length: 5 }, () => 'Face-down card');

type Tamper = (message: AppMessage) => AppMessage;

describe('PokerTableComponent', () => {
    let hub: RoomHub<PokerPayloads>;
    let fixture: ComponentFixture<PokerTableComponent>;
    let sessions: SeventeenPokerSession[];
    let rooms: Map<string, Room<PokerPayloads>>;

    /** The table of the local participant */
    async function table(name: string, rules: PokerMatchRules = SEVENTEEN_POKER_RULES, shuffleHold: number = 0): Promise<void> {
        // The deck dealt at once: the specs wait for its cards. The warning before leaving a match is provided by the page
        TestBed.configureTestingModule({ providers: [{ provide: POKER_SESSION_OPTIONS, useValue: { cipher, rules } }, { provide: SHUFFLE_HOLD, useValue: shuffleHold }, MatchLeaveWarning] });
        fixture = TestBed.createComponent(PokerTableComponent);
        fixture.componentRef.setInput('room', hub.room(name));
        await fixture.whenStable();
    }

    /** Another participant of the room */
    function participant(name: string, rules: PokerMatchRules = SEVENTEEN_POKER_RULES, tamper?: Tamper): SeventeenPokerSession {
        const room: Room<PokerPayloads> = hub.room(name, tamper);
        const session = new SeventeenPokerSession(room, { cipher, rules });
        rooms.set(name, room);
        sessions.push(session);
        return session;
    }

    /** The session of the local participant */
    const local = (): SeventeenPokerSession => fixture.componentInstance['session']();
    const element = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string => element().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const status = (): string => text('output');
    const button = (label: string): HTMLButtonElement | undefined => Array.from(element().querySelectorAll<HTMLButtonElement>('button'))
        .find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label || candidate.getAttribute('aria-label') === label);
    /** The button of the local player ready, none for a spectator, nor once the first hand is dealt */
    const readyButton = (): HTMLButtonElement | null => element().querySelector<HTMLButtonElement>('#ready');
    /** The seats showing their player ready, the top one first */
    const readySeats = (): string[] => ['seat-top', 'seat-bottom'].filter((id: string) => element().querySelector(`#${ id } .ready`) !== null);
    /** The names of the cards of a hand, from the top of the table */
    const cards = (index: number): string[] => Array.from(
        element().querySelectorAll('app-card-hand')[index].querySelectorAll('[role="img"]'),
        (image: Element) => image.getAttribute('aria-label') as string,
    );

    /** The values of the chips flying over the table, for each move */
    const flights = (): string[][] => Array.from(
        element().querySelectorAll('.chip-flight'),
        (flight: Element) => Array.from(flight.querySelectorAll('.chip'), (chip: Element) => (chip as HTMLElement).dataset['value'] as string),
    );

    /** The chips flying over the table land */
    async function landed(): Promise<void> {
        element().querySelectorAll('.chip-flight').forEach((flight: Element) => flight.dispatchEvent(new Event('animationend')));
        await fixture.whenStable();
    }

    /** The outcome of the latest hand of the match, as the history of the room shows it */
    const latestHand = (): string => translated(fixture.componentInstance.history()[0]);
    /** The result of the latest match over, as the history of the room shows it */
    const latestMatch = (): string => pastLine(fixture.componentInstance.pastResults()[0]);

    /** The values of the chips of a stack */
    const chipValues = (selector: string): string[] => Array.from(
        element().querySelectorAll(`${ selector } .chip`),
        (chip: Element) => (chip as HTMLElement).dataset['value'] as string,
    );

    async function until(check: () => boolean): Promise<void> {
        await vi.waitFor(async () => {
            await fixture.whenStable();
            expect(check()).toBe(true);
        });
    }

    async function click(label: string): Promise<void> {
        (button(label) as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    /** The pages of the players show both seats taken, before a match */
    async function bothSeated(...pages: ReadonlyArray<SeventeenPokerSession>): Promise<void> {
        await vi.waitFor(() => pages.forEach((session: SeventeenPokerSession) =>
            expect([session.matchStart.players().length, session.match().hand()]).toEqual([2, null])));
    }

    /** Both players get ready: the first hand of the match is dealt */
    async function allReady(...pages: ReadonlyArray<SeventeenPokerSession>): Promise<void> {
        await bothSeated(...pages);
        getReady(pages);
    }

    /** Alice, the local player, sits at the bottom of her table, on the first seat; Bob on the second one */
    async function seated(rules?: PokerMatchRules, tamper?: Tamper): Promise<SeventeenPokerSession> {
        await table('alice', rules);
        const bob: SeventeenPokerSession = participant('bob', rules, tamper);
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        bob.takeSeat(PokerSeat.TWO);
        await until(() => status() === READY_PROMPT);
        return bob;
    }

    /** Both players ready, Alice reads the cards of the first hand */
    async function dealt(rules?: PokerMatchRules, tamper?: Tamper): Promise<SeventeenPokerSession> {
        const bob: SeventeenPokerSession = await seated(rules, tamper);
        await allReady(local(), bob);
        await until(() => status() === 'Your turn.');
        return bob;
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<PokerPayloads>();
        sessions = [];
        rooms = new Map();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        fixture.destroy();
        sessions.forEach((session: SeventeenPokerSession) => session.destroy());
        vi.restoreAllMocks();
    });

    test('should seat the participants on the free seats, a spectator seeing the table from the seat it may take', async () => {
        // Given
        await table('alice');
        const bob: SeventeenPokerSession = participant('bob');

        // Then: a single seat to take, at the bottom of the table
        expect(status()).toEqual('Waiting for two players to sit.');
        expect(text('#seat-top')).toEqual('Free seat');
        expect(text('#seat-bottom')).toEqual('Free seatSit here');

        // When: Bob sits on the first seat
        bob.takeSeat(PokerSeat.ONE);
        await fixture.whenStable();

        // Then: the second seat comes at the bottom
        expect(text('#seat-top')).toEqual('bob150 chips');
        expect(text('#seat-bottom')).toEqual('Free seatSit here');

        // When: Alice sits there
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => status() === READY_PROMPT);

        // Then
        expect(text('#seat-bottom')).toEqual('alice150 chipsLeave the seat');
        expect(text('#seat-top')).toEqual('bob150 chips');
        expect(text('app-card-deck span')).toEqual('17');
        expect(element().textContent).toContain('Pot 0');
        expect(element().textContent).toContain('Spectators: 0');

        // When
        await click('Leave the seat');
        await until(() => status() === 'Waiting for two players to sit.');

        // Then: the free seat comes back at the bottom
        expect(text('#seat-bottom')).toEqual('Free seatSit here');
        expect(text('#seat-top')).toEqual('bob150 chips');
    });

    test('should show the players ready on their seats, the match starting with the last one', async () => {
        // Given: Alice alone at the table
        await table('alice');
        const bob: SeventeenPokerSession = participant('bob');
        expect([element().querySelector('#setup') !== null, readyButton(), text('#ready-count')]).toEqual([true, null, '']);
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => readyButton() !== null);

        // Then
        expect([status(), text('#ready-count')]).toEqual(['Waiting for two players to sit.', 'Ready: 0/1']);

        // When
        bob.takeSeat(PokerSeat.TWO);
        await until(() => status() === READY_PROMPT);

        // Then: no hand to deal
        expect([readyButton()?.disabled, readyButton()?.getAttribute('aria-pressed'), text('#ready-count')]).toEqual([false, 'false', 'Ready: 0/2']);
        expect(readySeats()).toEqual([]);
        expect(button('Deal')).toBeUndefined();

        // When
        readyButton()?.click();
        await until(() => status() === 'Waiting for bob to be ready.');

        // Then
        expect([readyButton()?.getAttribute('aria-pressed'), text('#ready-count')]).toEqual(['true', 'Ready: 1/2']);
        expect(readySeats()).toEqual(['seat-bottom']);
        expect(text('#seat-bottom .ready')).toEqual('Ready');

        // When: Alice withdraws, then Bob is ready
        readyButton()?.click();
        await until(() => readySeats().length === 0);
        expect(status()).toEqual(READY_PROMPT);
        bob.matchStart.toggle();
        await until(() => readySeats().length === 1);

        // Then
        expect([readySeats(), status(), text('#ready-count')]).toEqual([['seat-top'], READY_PROMPT, 'Ready: 1/2']);
        expect(local().match().hand()).toBeNull();

        // When
        readyButton()?.click();
        await until(() => status() === 'Your turn.');

        // Then: nobody dealt the hand
        expect([element().querySelector('#setup'), readyButton(), readySeats()]).toEqual([null, null, []]);
        expect(hub.types()).not.toContain(SPGameSessionType.DEAL);

        // When: the second hand waits for its dealer
        await click('Check');
        await until(() => status() === 'bob to speak.');
        bob.bet(BetAction.CHECK);
        await until(() => status() === 'Your turn to deal.');

        // Then
        expect(button('Deal')).toBeDefined();
        expect(element().querySelector('#setup')).toBeNull();
    });

    test('should deal the hand, the cards of the player only face up', async () => {
        // When
        await dealt();

        // Then: leaving the page asks to confirm
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(true);
        expect(cards(1)).not.toContain('Face-down card');
        expect(cards(0)).toEqual(FACE_DOWN);
        expect(text('app-card-deck span')).toEqual('7');
        expect(element().textContent).toContain('Pot 10');
        expect(element().textContent).toContain('Hand 1 of 10');
        // The clock started meanwhile
        expect(text('#seat-bottom')).toMatch(/^alice145 chips4[45] s$/);
        expect(element().querySelector('#seat-bottom .seat')?.classList).toContain('acting');
        expect(button('Check')).toBeDefined();
        expect(button('Fold')).toBeUndefined();
    });

    test('should set the amount of a bet within its bounds', async () => {
        // Given
        await dealt();

        // When: the flights of the antes are cancelled
        expect(flights()).toEqual([['5'], ['5']]);
        element().querySelectorAll('.chip-flight').forEach((flight: Element) => flight.dispatchEvent(new Event('animationcancel')));
        await fixture.whenStable();

        // Then
        expect(flights()).toEqual([]);

        // Then
        expect(button('Bet 1')).toBeDefined();
        expect(button('Bet less')?.disabled).toBe(true);

        // When
        await click('Bet more');
        await click('Bet more');

        // Then
        expect(button('Bet 11')).toBeDefined();

        // When
        await click('Max');

        // Then
        expect(button('Bet 145')).toBeDefined();
        expect(button('Bet more')?.disabled).toBe(true);

        // When
        await click('Bet less');
        await click('Min');

        // Then
        expect(button('Bet 1')).toBeDefined();

        // When: the chips move while the page is hidden
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        await click('Bet 1');
        await until(() => status() === 'bob to speak.');

        // Then: they do not fly
        expect(flights()).toEqual([]);
    });

    test('should play a hand to the showdown', async () => {
        // Given
        const bob: SeventeenPokerSession = await dealt();

        // When: Alice bets, Bob raises
        await landed();
        await click('Bet more');
        await click('Bet 6');
        await until(() => status() === 'bob to speak.');

        // Then: her bet lies in front of her, out of the pot, flying there from her stack
        expect(flights()).toEqual([['5', '1']]);
        expect(text('#seat-bottom')).toEqual('alice139 chips');

        // When: the chips land, a chip inside them ending its own animation first
        const flight: HTMLElement = element().querySelector('.chip-flight') as HTMLElement;
        flight.querySelector('.chip')?.dispatchEvent(new Event('animationend', { bubbles: true }));
        await fixture.whenStable();

        // Then
        expect(flights()).toHaveLength(1);

        // When
        flight.dispatchEvent(new Event('animationend'));
        await fixture.whenStable();

        // Then
        expect(flights()).toEqual([]);
        expect(text('#bet-bottom')).toEqual('Bet 6');
        expect(chipValues('#bet-bottom')).toEqual(['5', '1']);
        expect(chipValues('#bet-top')).toEqual([]);
        expect(chipValues('#seat-bottom')).toEqual(['100', '25', '5', '5', '1', '1', '1', '1']);
        expect(element().textContent).toContain('Pot 16');
        expect(chipValues('.pot')).toEqual(['5', '5']);
        expect(element().querySelector('#seat-top .seat')?.classList).toContain('acting');

        // When
        bob.bet(BetAction.RAISE, 12);
        await until(() => status() === 'Your turn.');

        // Then
        expect(button('Call 6')).toBeDefined();
        expect(button('Raise to 13')).toBeDefined();
        expect(button('Fold')).toBeDefined();
        expect(button('Check')).toBeUndefined();

        // When: Alice calls, then discards two cards
        await landed();
        await click('Call 6');
        await until(() => status() === 'Select the cards to discard, then exchange them.');
        const kept: string[] = cards(1).slice(2);
        const hand: HTMLButtonElement[] = Array.from(element().querySelectorAll('app-card-hand')[1].querySelectorAll('button'));
        expect(button('Keep my hand')).toBeDefined();
        hand[0].click();
        hand[1].click();
        await fixture.whenStable();

        // Then: the bets went to the pot
        // Alice's bet and her call, then Bob's bet
        expect(flights()).toEqual([['5', '1'], ['5', '1'], ['5', '5', '1', '1']]);
        expect(button('Exchange 2 cards')).toBeDefined();
        expect(chipValues('#bet-bottom')).toEqual([]);
        expect(chipValues('.pot')).toEqual(['25', '5', '1', '1', '1', '1']);

        // When
        await click('Exchange 2 cards');
        await until(() => status() === 'bob exchanges cards.');

        // Then
        expect(text('app-card-deck span')).toEqual('5');

        // When: Bob keeps his hand, both players check
        bob.exchange([]);
        await until(() => status() === 'Your turn.');
        await click('Check');
        await until(() => status() === 'bob to speak.');
        bob.bet(BetAction.CHECK);
        await until(() => status() === 'Your turn to deal.');

        // Then: both hands are shown, the best one outlined, the other one dimmed
        const outcome = bob.match().hand()?.outcome;
        const categories: string[] = Array.from(element().querySelectorAll('p.table-line'), (line: Element) => line.textContent?.trim() as string);
        expect(categories).toHaveLength(2);
        expect(text('#hand-outcome')).toEqual(latestHand());
        expect(chipValues('.pot')).toEqual([]);
        // The pot flies to the winner once the cards turned over
        const potFlight: HTMLElement | undefined = Array.from(element().querySelectorAll<HTMLElement>('.chip-flight')).at(-1);
        expect(potFlight?.style.getPropertyValue('--flight-delay')).toEqual('800ms');
        const hands: Element[] = Array.from(element().querySelectorAll('app-card-hand'));
        expect(hands[1].classList.contains('opacity-50')).toEqual(outcome?.winner === PokerSeat.TWO);
        expect(hands[0].classList.contains('opacity-50')).toEqual(outcome?.winner === PokerSeat.ONE);
        expect(outcome?.end).toEqual(HandEnd.SHOWDOWN);
        expect(cards(0)).not.toContain('Face-down card');
        expect(cards(1).slice(2)).toEqual(kept);
        expect(element().textContent).toContain('Pot 0');
        expect(latestHand()).toMatch(/^Hand 1: /);
        const outlined = (index: number): boolean => Array.from(element().querySelectorAll('app-card-hand')[index].querySelectorAll('[role="img"]'))
            .every((image: Element) => image.classList.contains('outline-3'));
        expect(outlined(1)).toEqual(outcome?.winner === PokerSeat.ONE);
        expect(outlined(0)).toEqual(outcome?.winner === PokerSeat.TWO);
    });

    test('should play the cards dealt once, and the pot at once, when the user asks for less motion', async () => {
        // Given
        TestBed.configureTestingModule({ providers: [{ provide: ReducedMotionService, useValue: { reduced: signal(true) } }] });
        const bob: SeventeenPokerSession = await seated();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await allReady(local(), bob);
        await until(() => status() === 'Your turn.');

        // Then
        expect(play.mock.calls.filter(([effect]) => effect === SoundEffect.POKER_DEAL)).toEqual([[SoundEffect.POKER_DEAL, 0]]);

        // When Alice bets, then Bob folds
        await click('Bet more');
        await click('Bet 6');
        await until(() => status() === 'bob to speak.');
        play.mockClear();
        bob.bet(BetAction.FOLD);
        await until(() => status() === 'Your turn to deal.');

        // Then
        expect(play.mock.calls).toEqual([[SoundEffect.POKER_FOLD, 0], [SoundEffect.POKER_POT_WON, 0]]);
    });

    test('should play the sounds of the table: the seats taken, the deck shuffled, the cards dealt, the chips bet, a fold and the pot won', async () => {
        // Given
        await table('alice');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const bob: SeventeenPokerSession = participant('bob');

        // When
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => play.mock.calls.length === 1);
        bob.takeSeat(PokerSeat.TWO);
        await until(() => status() === READY_PROMPT);

        // Then
        expect(play.mock.calls).toEqual([[SoundEffect.SEAT_TAKEN, 0], [SoundEffect.SEAT_TAKEN, 0]]);
        play.mockClear();

        // When
        await allReady(local(), bob);
        await until(() => status() === 'Your turn.');

        // Then: the cards of each hand dealt one after the other, the antes paid
        expect(play).toHaveBeenCalledWith(SoundEffect.POKER_SHUFFLE, 0);
        expect(play.mock.calls.filter(([effect]) => effect === SoundEffect.POKER_DEAL).map(([, delay]) => delay))
            .toEqual([0, 1, 2, 3, 4].map((index: number) => index * DEAL_STAGGER));
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);

        // When
        play.mockClear();
        await click('Bet more');
        await click('Bet 6');
        await until(() => status() === 'bob to speak.');

        // Then
        expect(play.mock.calls).toEqual([[SoundEffect.CHIPS, 0]]);

        // When
        play.mockClear();
        bob.bet(BetAction.FOLD);
        await until(() => status() === 'Your turn to deal.');

        // Then
        expect(play.mock.calls).toEqual([[SoundEffect.POKER_FOLD, 0], [SoundEffect.POKER_POT_WON, HAND_ENDING]]);
        // The hand folded fades, then the pot flies to Alice
        expect(element().querySelectorAll('app-card-hand')[0].classList).toContain('opacity-50');
        expect(Array.from(element().querySelectorAll<HTMLElement>('.chip-flight')).at(-1)?.style.getPropertyValue('--flight-delay')).toEqual('800ms');
        expect(element().querySelector('#hand-outcome')?.classList).toContain('after-ending');
        // The stacks of the seats show the chips once the flight landed
        expect(element().querySelector('#seat-top')?.classList).toContain('after-ending');
        expect(element().querySelector('#seat-bottom')?.classList).toContain('after-ending');
    });

    test('should show the deck of a new hand shuffled as long as the sound of its shuffle, its cards, the actions and the clock waiting', async () => {
        // Given: a shuffle sounding longer than the test
        await table('alice', SEVENTEEN_POKER_RULES, 60_000);
        const bob: SeventeenPokerSession = participant('bob');
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        bob.takeSeat(PokerSeat.TWO);
        await until(() => status() === READY_PROMPT);
        const alice: SeventeenPokerSession = local();

        // When the hand is dealt and read
        await allReady(alice, bob);
        await until(() => alice.myTurn());

        // Then the table still shows the deck shuffled
        expect(status()).toEqual('bob shuffles the deck…');
        expect(cards(0)).toEqual([]);
        expect(cards(1)).toEqual([]);
        expect(button('Check')).toBeUndefined();
        // No clock running, the seat not acting
        expect(text('#seat-bottom')).toEqual('alice145 chips');
        expect(element().querySelector('#seat-bottom .seat')?.classList).not.toContain('acting');
        expect(element().querySelector('.turn-clock')).toBeNull();
    });

    describe('the clock of a move', () => {
        /** The clock of the moves runs on fake timers, the room and the decks on real ones */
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

        test('should check for the player once the time of its move is over, and fold against a bet', async () => {
            // Given
            const bob: SeventeenPokerSession = await dealt();

            // When
            await elapse(40);

            // Then: the status tells the time runs out, once
            expect(status()).toEqual('Your turn: time is running out.');

            // When
            await elapse(4);

            // Then
            expect(status()).toEqual('Your turn: time is running out.');
            expect(text('#seat-bottom')).toEqual('alice145 chips1 s');
            expect(text('#seat-top')).toEqual('bob145 chips');

            // When: the time is over
            await elapse(1);
            await until(() => status() === 'bob to speak.');

            // Then: Alice checked, the clock of Bob starts
            expect(bob.match().hand()?.round.bets).toEqual([0, 0]);
            expect(text('#seat-bottom')).toEqual('alice145 chips');
            expect(text('#seat-top')).toEqual('bob145 chips45 s');

            // When
            bob.bet(BetAction.BET, 5);
            await until(() => status() === 'Your turn.');
            await elapse(45);
            await until(() => status() === 'Your turn to deal.');

            // Then
            expect(latestHand()).toEqual('Hand 1: alice folds, bob takes the pot of 15.');
        });

        test('should keep the hand of the player once the time of its exchange is over', async () => {
            // Given
            const bob: SeventeenPokerSession = await dealt();
            await click('Bet 1');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.CALL);
            await until(() => status() === 'Select the cards to discard, then exchange them.');
            const kept: string[] = cards(1);
            element().querySelectorAll('app-card-hand')[1].querySelector('button')?.click();
            await fixture.whenStable();

            // When
            await elapse(40);

            // Then
            expect(status()).toEqual('Exchange your cards: time is running out.');

            // When
            await elapse(5);
            await until(() => status() === 'bob exchanges cards.');

            // Then: the card selected stays in the hand
            expect(bob.match().hand()?.exchanges).toEqual([0, null]);
            expect(cards(1)).toEqual(kept);
            expect(button('Exchange 1 card')).toBeUndefined();
        });

        test('should start the clock again for each move of a seat acting twice in a row', async () => {
            // Given: Alice bets, Bob calls, then Alice exchanges first
            const bob: SeventeenPokerSession = await dealt();
            await elapse(10);
            await click('Bet 1');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.CALL);
            await until(() => status() === 'Select the cards to discard, then exchange them.');

            // Then
            expect(text('#seat-bottom')).toEqual('alice144 chips45 s');
            expect((element().querySelector('#seat-bottom .turn-clock') as HTMLElement).style.width).toEqual('100%');
        });

        test('should give the move 30 more seconds, once, while a seated player is away, then end the match of a player away', async () => {
            // Given
            await dealt();
            await elapse(10);
            participant('carol');
            await fixture.whenStable();

            // Then: a spectator joining changes nothing
            expect(text('#seat-bottom')).toEqual('alice145 chips35 s');

            // When: Bob leaves the room
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);
            await elapse(1);

            // Then: Alice plays meanwhile, with 30 more seconds
            expect(status()).toEqual('Your turn.');
            expect(text('#seat-bottom')).toEqual('alice145 chips64 s');

            // When: Bob comes back, then leaves again
            const back: Room<PokerPayloads> = hub.room('bob');
            await elapse(1);
            hub.leave(back);
            await elapse(1);

            // Then: no more time
            expect(text('#seat-bottom')).toEqual('alice145 chips62 s');

            // When: the time of Alice is over, then the one of Bob, away: 45 seconds and 30 more
            await elapse(62);
            await until(() => status() === 'Waiting for bob to come back…');
            expect(text('#seat-top')).toEqual('bob145 chips45 s');
            await elapse(75);
            await until(() => text('.badge') !== '');

            // Then
            expect(text('.badge')).toEqual('bob ran out of time: alice wins the match.');
            expect(latestHand()).toEqual('Hand 1: bob folds, alice takes the pot of 10.');
            expect(hub.types().filter((type: string) => type === SPGameSessionType.TIMEOUT)).toHaveLength(1);
            // Bob loses his seat, Alice may start a new match once another participant takes it
            expect(text('#seat-top')).toEqual('Free seat');
            expect(button('Play again')).toBeUndefined();
            expect(text('p.muted-note')).toEqual('Checking every deck…');
        });

        test('should play nothing once the time is over while the action of the player waits for the chain', async () => {
            // Given
            await dealt();
            hub.hold('alice');
            await click('Check');

            // When
            await elapse(45);
            hub.release();
            await until(() => status() === 'bob to speak.');

            // Then: the check sent is the move
            expect(hub.types().filter((type: string) => type === SPGameSessionType.BET || type === SPGameSessionType.TIMEOUT)).toEqual([SPGameSessionType.BET]);
        });

        test('should leave the move of the other player to its page', async () => {
            // Given
            await dealt();
            await click('Check');
            await until(() => status() === 'bob to speak.');

            // When
            await elapse(50);

            // Then: the clock of Bob stops at 0, his move awaited
            expect(text('#seat-top')).toEqual('bob145 chips0 s');
            expect(status()).toEqual('bob to speak.');
        });
    });

    describe('the clock of a deal', () => {
        /** The clock runs on fake timers, the room and the decks on real ones */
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

        const deals = (from: string): number => hub.delivered.filter((message: AppMessage) => message.type === SPGameSessionType.DEAL && message.from === from).length;

        /** Bob folds the first hand against a bet of Alice: Alice deals the second one */
        async function firstHandOver(): Promise<SeventeenPokerSession> {
            const bob: SeventeenPokerSession = await dealt();
            await click('Bet 1');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.FOLD);
            await until(() => status() === 'Your turn to deal.');
            return bob;
        }

        /** Alice deals the second hand, then folds it against a bet of Bob: Bob deals the third one */
        async function secondHandOver(): Promise<SeventeenPokerSession> {
            const bob: SeventeenPokerSession = await firstHandOver();
            await click('Deal');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.BET, 1);
            await until(() => status() === 'Your turn.');
            await click('Fold');
            await until(() => status() === 'bob to deal.');
            return bob;
        }

        test('should leave the first hand of a match to the players ready, without clock', async () => {
            // Given
            await seated();

            // When
            await elapse(60);

            // Then
            expect(status()).toEqual(READY_PROMPT);
            expect(text('#seat-top')).toEqual('bob150 chips');
            expect(element().querySelector('#seat-top .seat')?.classList).not.toContain('acting');
            expect(element().querySelector('.turn-clock')).toBeNull();
            expect(local().match().hand()).toBeNull();
            expect(hub.types()).toEqual([SPGameSessionType.SEAT, SPGameSessionType.SEAT]);
        });

        test('should deal the next hand for the dealer once its time is over', async () => {
            // Given
            await firstHandOver();

            // Then: the clock of Alice runs from the hand over
            expect(text('#seat-bottom')).toMatch(/ 45 s$/);
            expect(element().querySelector('#seat-bottom .seat')?.classList).toContain('acting');
            expect(button('Deal')).toBeDefined();

            // When
            await elapse(40);

            // Then: the status tells the time runs out
            expect(status()).toEqual('Your turn to deal: time is running out.');

            // When
            await elapse(4);

            // Then
            expect(deals('alice')).toEqual(0);

            // When: the time is over
            await elapse(1);
            await until(() => status() === 'bob to speak.');

            // Then
            expect(deals('alice')).toEqual(1);
            expect(element().textContent).toContain('Hand 2 of 10');
        });

        test('should leave a late tick of a clock to its own wait: the move over deals nothing, the deal over claims nothing', async () => {
            // Given: the hand over, Alice to deal
            await firstHandOver();

            // When: a late tick of the clock of the last move, the table rendering the hand over after it
            fixture.componentInstance['timeOut']();
            await fixture.whenStable();

            // Then: the deal has its own time
            expect(deals('alice')).toEqual(0);
            expect(text('#seat-bottom')).toMatch(/ 45 s$/);

            // When: Alice deals, Bob leaves, then a late tick of the clock of the deal
            await click('Deal');
            await until(() => status() === 'bob to speak.');
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);
            fixture.componentInstance['dealTimeOut']();
            await fixture.whenStable();

            // Then
            expect(deals('alice')).toEqual(1);
            expect(hub.types()).not.toContain(SPGameSessionType.TIMEOUT);
        });

        test('should deal nothing more once the time is over while the deal waits for the chain', async () => {
            // Given
            await firstHandOver();
            hub.hold('alice');
            await click('Deal');

            // When
            await elapse(45);
            hub.release();
            await until(() => status() === 'bob to speak.');

            // Then: the deal sent is the deal
            expect(deals('alice')).toEqual(1);
        });

        test('should leave the deal of the other player to its page', async () => {
            // Given
            await secondHandOver();

            // When
            await elapse(50);

            // Then: the clock of Bob stops at 0, his deal awaited
            expect(text('#seat-top')).toMatch(/ 0 s$/);
            expect(status()).toEqual('bob to deal.');
            expect(deals('bob')).toEqual(0);
            expect(hub.types()).not.toContain(SPGameSessionType.TIMEOUT);
        });

        test('should run the clock of the dealer for a spectator, without dealing', async () => {
            // Given
            await table('carol');
            const alice: SeventeenPokerSession = participant('alice');
            const bob: SeventeenPokerSession = participant('bob');
            alice.takeSeat(PokerSeat.ONE);
            bob.takeSeat(PokerSeat.TWO);
            await until(() => status() === 'Waiting for alice, bob to be ready.');
            await allReady(alice, bob);
            await until(() => status() === 'alice to speak.');
            alice.bet(BetAction.BET, 1);
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.FOLD);
            await until(() => status() === 'alice to deal.');

            // When
            await elapse(50);

            // Then: Alice sits at the bottom of the table of a spectator
            expect(text('#seat-bottom')).toMatch(/ 0 s$/);
            expect(deals('alice')).toEqual(0);
            expect(hub.types()).not.toContain(SPGameSessionType.TIMEOUT);
        });

        test('should end the match of the dealer away once its time is over, 30 seconds more', async () => {
            // Given
            await secondHandOver();

            // When: Bob leaves the room
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);
            await elapse(1);

            // Then
            expect(status()).toEqual('Waiting for bob to come back…');
            expect(text('#seat-top')).toMatch(/ 74 s$/);

            // When
            await elapse(74);
            await until(() => text('.badge') !== '');

            // Then: no hand ends with the match
            expect(text('.badge')).toEqual('bob ran out of time: alice wins the match.');
            expect(fixture.componentInstance.history()).toHaveLength(2);
            expect(hub.types().filter((type: string) => type === SPGameSessionType.TIMEOUT)).toHaveLength(1);
            expect(text('#seat-top')).toEqual('Free seat');
        });

        test('should end the match of the other player away once the time of the dealer is over: the deck needs both', async () => {
            // Given
            await firstHandOver();

            // When: Bob leaves the room
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);
            await elapse(1);

            // Then
            expect(status()).toEqual('Waiting for bob to come back…');
            expect(button('Deal')).toBeUndefined();

            // When
            await elapse(74);
            await until(() => text('.badge') !== '');

            // Then
            expect(text('.badge')).toEqual('bob ran out of time: alice wins the match.');
            expect(deals('alice')).toEqual(0);
            expect(hub.types().filter((type: string) => type === SPGameSessionType.TIMEOUT)).toHaveLength(1);
        });
    });

    describe('the clock of the deck', () => {
        /** The clock runs on fake timers, the room and the decks on real ones */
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

        /** The keys of a player never reach the chain once dropped, its page connected */
        let dropKeys: boolean;
        const dropping: Tamper = (message: AppMessage) => dropKeys && message.type === MentalDeckMessageType.KEYS ? { ...message, type: 'dropped' } : message;
        const timeouts = (): AppMessage[] => hub.delivered.filter(({ type }: AppMessage) => type === MentalDeckMessageType.TIMEOUT);
        const acting = (seat: string): boolean => element().querySelector(`${ seat } .seat`)?.classList.contains('acting') === true;

        beforeEach(() => {
            dropKeys = false;
        });

        /** Both players ready, the first deck waits for the shuffle of Bob */
        async function shuffling(rules?: PokerMatchRules): Promise<SeventeenPokerSession> {
            const bob: SeventeenPokerSession = await seated(rules);
            await allReady(local(), bob);
            hub.hold('bob');
            await until(() => hub.held.length === 1 && status() === 'bob shuffles the deck…');
            return bob;
        }

        test('should end the match of a player connected not shuffling the deck in time, its clock showing after a second', async () => {
            // Given
            await shuffling();

            // Then: no clock for a step made at once
            expect(text('#seat-top')).toEqual('bob145 chips');
            expect(element().querySelector('app-card-deck .shuffling')).not.toBeNull();

            // When
            await elapse(1);

            // Then
            expect(text('#seat-top')).toEqual('bob145 chips44 s');
            expect([acting('#seat-top'), acting('#seat-bottom')]).toEqual([true, false]);

            // When
            await elapse(43);
            expect(timeouts()).toEqual([]);
            await elapse(1);
            await until(() => text('.badge') !== '');

            // Then
            expect(timeouts()).toHaveLength(1);
            expect(text('.badge')).toEqual('bob ran out of time: alice wins the match.');
            expect(latestHand()).toEqual('Hand 1: bob folds, alice takes the pot of 10.');
            expect(text('#seat-top')).toEqual('Free seat');
            expect([button('Check'), button('Bet 1')]).toEqual([undefined, undefined]);
            expect(element().querySelector('.turn-clock')).toBeNull();
            expect(element().querySelector('app-card-deck .shuffling')).toBeNull();
        });

        test('should give 30 more seconds, once, to a player away while the deck is shuffled', async () => {
            // Given
            await shuffling();

            // When
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);
            await elapse(1);

            // Then
            expect(status()).toEqual('Waiting for bob to come back…');
            expect(text('#seat-top')).toEqual('bob145 chips74 s');

            // When
            await elapse(73);
            expect(timeouts()).toEqual([]);
            await elapse(1);
            await until(() => text('.badge') !== '');

            // Then
            expect(text('.badge')).toEqual('bob ran out of time: alice wins the match.');
        });

        test('should start the clock again at each step of the deck', async () => {
            // Given
            await shuffling();
            await elapse(40);
            expect(text('#seat-top')).toEqual('bob145 chips5 s');

            // When: Bob shuffles, then Alice locks the deck, which waits for his lock
            hub.release();
            hub.hold('bob');
            await until(() => hub.held.length === 1 && local().deck()?.phase() === DeckPhase.LOCKING);
            await elapse(6);

            // Then
            expect(text('#seat-top')).toEqual('bob145 chips39 s');
            expect(timeouts()).toEqual([]);
        });

        test('should name the player not giving its keys at the showdown, then end its match', async () => {
            // Given
            const bob: SeventeenPokerSession = await dealt(SEVENTEEN_POKER_RULES, dropping);
            await click('Bet 1');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.CALL);
            await until(() => status() === 'Select the cards to discard, then exchange them.');
            await click('Keep my hand');
            await until(() => status() === 'bob exchanges cards.');
            bob.exchange([]);
            await until(() => status() === 'Your turn.');
            await click('Check');
            await until(() => status() === 'bob to speak.');
            dropKeys = true;
            bob.bet(BetAction.CHECK);
            await until(() => status() === 'The hands are shown…' && local().deckWaitsFor() === PokerSeat.TWO);

            // When
            await elapse(1);

            // Then
            expect(status()).toEqual('Waiting for the keys of bob…');
            expect(text('#seat-top')).toEqual('bob144 chips44 s');

            // When
            await elapse(44);
            await until(() => text('.badge') !== '');

            // Then
            expect(latestHand()).toEqual('Hand 1: bob folds, alice takes the pot of 12.');
        });

        test('should leave the claim to the other player when the deck waits for the local one', async () => {
            // Given: the shuffle of Alice waits
            const bob: SeventeenPokerSession = await seated();
            await bothSeated(local(), bob);
            hub.hold('alice');
            bob.matchStart.toggle();
            local().matchStart.toggle();
            hub.release();
            hub.hold('alice');
            await until(() => hub.held.length === 1 && status() === 'alice shuffles the deck…');

            // When
            await elapse(45);

            // Then: her clock stops at 0
            expect(text('#seat-bottom')).toEqual('alice145 chips0 s');
            expect(hub.held).toHaveLength(1);

            // When
            bob.claimDeckTimeout();
            await until(() => text('.badge') !== '');

            // Then
            expect(text('.badge')).toEqual('alice ran out of time: bob wins the match.');
        });

        test('should run the clock of the deck for a spectator, without claiming', async () => {
            // Given
            await table('carol');
            const alice: SeventeenPokerSession = participant('alice');
            const bob: SeventeenPokerSession = participant('bob');
            alice.takeSeat(PokerSeat.ONE);
            bob.takeSeat(PokerSeat.TWO);
            await allReady(alice, bob);
            hub.hold('bob');
            await until(() => hub.held.length === 1 && status() === 'bob shuffles the deck…');

            // When
            await elapse(50);

            // Then
            expect(text('#seat-top')).toEqual('bob145 chips0 s');
            expect(timeouts()).toEqual([]);
        });

        test('should show no clock while the deck shows shuffled, which runs already', async () => {
            // Given: a shuffle sounding longer than the test
            await table('alice', SEVENTEEN_POKER_RULES, 60_000);
            const bob: SeventeenPokerSession = participant('bob');
            (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
            bob.takeSeat(PokerSeat.TWO);
            await until(() => status() === READY_PROMPT);
            await allReady(local(), bob);
            hub.hold('bob');
            await until(() => hub.held.length === 1 && local().deckWaitsFor() === PokerSeat.TWO);

            // When
            await elapse(10);

            // Then
            expect(element().querySelector('.turn-clock')).toBeNull();
            expect(acting('#seat-top')).toBe(false);

            // When
            await elapse(35);
            await until(() => text('.badge') !== '');

            // Then
            expect(timeouts()).toHaveLength(1);
        });
    });

    test('should raise or fold against a bet', async () => {
        // Given
        const bob: SeventeenPokerSession = await dealt();
        await click('Bet 1');
        await until(() => status() === 'bob to speak.');
        bob.bet(BetAction.RAISE, 2);
        await until(() => status() === 'Your turn.');

        // When
        await click('Raise to 3');
        await until(() => status() === 'bob to speak.');
        bob.bet(BetAction.RAISE, 4);
        await until(() => status() === 'Your turn.');
        await landed();
        await click('Fold');
        await until(() => status() === 'Your turn to deal.');

        // Then: the pot goes to Bob, at the top of the table
        expect(latestHand()).toEqual('Hand 1: alice folds, bob takes the pot of 17.');
        expect(text('#hand-outcome')).toEqual('Hand 1: alice folds, bob takes the pot of 17.');
        // Alice deals the next hand: her clock runs
        expect(text('#seat-bottom')).toEqual('alice142 chips45 s');
        expect(text('#seat-top')).toEqual('bob158 chips +17');
        // A folded hand is not shown: no kind of hand
        expect(Array.from(element().querySelectorAll('p.table-line'), (line: Element) => line.textContent?.trim())).toEqual(['', '']);
        // The pot flies to Bob, the bets with it
        expect(flights()).toEqual([['1', '1', '1'], ['1', '1', '1', '1'], ['5', '5']]);
    });

    test('should show the hand to a spectator face down, without any action', async () => {
        // Given
        await table('carol');
        const alice: SeventeenPokerSession = participant('alice');
        const bob: SeventeenPokerSession = participant('bob');
        alice.takeSeat(PokerSeat.ONE);
        bob.takeSeat(PokerSeat.TWO);
        await until(() => status() === 'Waiting for alice, bob to be ready.');

        // Then
        expect([readyButton(), text('#ready-count'), readySeats()]).toEqual([null, 'Ready: 0/2', []]);
        expect(button('Deal')).toBeUndefined();
        expect(button('Sit here')).toBeUndefined();

        // When
        bob.matchStart.toggle();
        await until(() => status() === 'Waiting for alice to be ready.');

        // Then
        expect([text('#ready-count'), readySeats()]).toEqual(['Ready: 1/2', ['seat-top']]);

        // When
        alice.matchStart.toggle();
        await until(() => status() === 'alice to speak.');
        alice.bet(BetAction.BET, 5);
        await until(() => status() === 'bob to speak.');

        // Then
        expect(cards(0)).toEqual(FACE_DOWN);
        expect(cards(1)).toEqual(FACE_DOWN);
        expect(text('#seat-bottom')).toEqual('alice140 chips');
        expect(text('#bet-bottom')).toEqual('Bet 5');
        expect(element().textContent).toContain('Spectators: 1');
        expect(button('Check')).toBeUndefined();
        expect(button('Call 5')).toBeUndefined();
    });

    test('should not move the chips of the history of the room to a participant joining late', async () => {
        // Given: a hand played to the showdown, which moves the chips once the cards are opened
        const alice: SeventeenPokerSession = participant('alice');
        const bob: SeventeenPokerSession = participant('bob');
        const turn = async (session: SeventeenPokerSession): Promise<void> => vi.waitFor(() => expect(session.myTurn()).toBe(true));
        alice.takeSeat(PokerSeat.ONE);
        bob.takeSeat(PokerSeat.TWO);
        await allReady(alice, bob);
        await turn(alice);
        alice.bet(BetAction.BET, 5);
        await turn(bob);
        bob.bet(BetAction.CALL);
        await turn(alice);
        alice.exchange([]);
        await turn(bob);
        bob.exchange([]);
        await turn(alice);
        alice.bet(BetAction.CHECK);
        await turn(bob);
        bob.bet(BetAction.CHECK);
        await vi.waitFor(() => expect(alice.match().outcomes()).toHaveLength(1));

        // When: Carol joins, the chain giving her its history, the page showing the hands being opened
        await table('carol');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const lastBet: number = hub.delivered.map((message: AppMessage) => message.type).lastIndexOf('SP_bet') + 1;
        hub.replay(fixture.componentInstance.room(), hub.delivered.slice(0, lastBet));
        await until(() => status() === 'The hands are shown…');
        hub.replay(fixture.componentInstance.room(), hub.delivered.slice(lastBet));
        await until(() => status() === 'alice to deal.');

        // Then
        expect(text('#hand-outcome')).not.toEqual('');
        expect(flights()).toEqual([]);
        expect(play).not.toHaveBeenCalled();

        // When
        alice.deal();
        await until(() => status() === 'bob to speak.');

        // Then: the antes of the next hand fly
        expect(flights()).toEqual([['5'], ['5']]);
        expect(play).toHaveBeenCalledWith(SoundEffect.POKER_SHUFFLE, 0);
    });

    test('should play the live change only of a render catching up with the history of the room too', async () => {
        // Given: the seats taken, Alice ready before Carol joins
        const alice: SeventeenPokerSession = participant('alice');
        const bob: SeventeenPokerSession = participant('bob');
        alice.takeSeat(PokerSeat.ONE);
        bob.takeSeat(PokerSeat.TWO);
        await bothSeated(alice, bob);
        alice.matchStart.toggle();
        await table('carol');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When: the chain gives her its history, then the last ready dealing the first hand live, before the page renders
        hub.replay(fixture.componentInstance.room());
        bob.matchStart.toggle();
        await until(() => status() === 'alice to speak.');

        // Then: the deck shuffled, the antes paid, then the cards dealt, not the seats of the history; the antes fly
        expect(play.mock.calls).toEqual([
            [SoundEffect.POKER_SHUFFLE, 0],
            [SoundEffect.CHIPS, 0],
            ...[0, 1, 2, 3, 4].map((index: number) => [SoundEffect.POKER_DEAL, index * DEAL_STAGGER]),
        ]);
        expect(flights()).toEqual([['5'], ['5']]);
    });

    test('should tell the player the deck waits for', async () => {
        // Given: the keys of Bob do not reach the chain once he shuffled
        let dropKeys: boolean = false;
        const bob: SeventeenPokerSession = await seated(SEVENTEEN_POKER_RULES, (message: AppMessage) => {
            return dropKeys && message.type === MentalDeckMessageType.KEYS ? { ...message, type: 'dropped' } : message;
        });

        // When: the shuffle of Bob waits, both players ready
        await allReady(local(), bob);
        hub.hold('bob');

        // Then: the status tells it once the sound of the shuffle is over too
        await until(() => hub.held.length === 1 && !fixture.componentInstance['held']());
        expect(status()).toEqual('bob shuffles the deck…');
        expect(bob.deck()?.waitingFor()).toEqual(['bob']);

        // When
        dropKeys = true;
        hub.release();

        // Then
        await until(() => status() === 'Waiting for the keys of bob…');
    });

    test('should tell the hands are being shown', async () => {
        // Given
        let dropKeys: boolean = false;
        const bob: SeventeenPokerSession = await dealt(SEVENTEEN_POKER_RULES, (message: AppMessage) => {
            return dropKeys && message.type === MentalDeckMessageType.KEYS ? { ...message, type: 'dropped' } : message;
        });
        await click('Bet 1');
        await until(() => status() === 'bob to speak.');
        bob.bet(BetAction.CALL);
        await until(() => status() === 'Select the cards to discard, then exchange them.');
        await click('Keep my hand');
        await until(() => status() === 'bob exchanges cards.');
        bob.exchange([]);
        await until(() => status() === 'Your turn.');
        await click('Check');
        await until(() => status() === 'bob to speak.');

        // When: the keys of Bob opening the hands do not reach the chain
        dropKeys = true;
        bob.bet(BetAction.CHECK);

        // Then
        await until(() => status() === 'The hands are shown…');
    });

    test('should wait for a seated player who left the room, the local one getting ready once it is back', async () => {
        // Given
        await seated();
        expect(readyButton()?.disabled).toBe(false);

        // When
        hub.leave(rooms.get('bob') as Room<PokerPayloads>);
        await until(() => status() === 'Waiting for bob to come back, or for the seat to be freed.');

        // Then
        expect(readyButton()?.disabled).toBe(true);
        expect(button('Deal')).toBeUndefined();

        // When
        hub.back(rooms.get('bob') as Room<PokerPayloads>);
        await until(() => status() === READY_PROMPT);

        // Then
        expect(readyButton()?.disabled).toBe(false);
    });

    test('should offer the host, a spectator, Free the seat on the seat of a player away, at the bottom of the table too', async () => {
        // Given: Alice hosts the room and watches Bob and Carol, seated
        hub.sequencer.set('alice');
        await table('alice');
        participant('bob').takeSeat(PokerSeat.ONE);
        participant('carol').takeSeat(PokerSeat.TWO);
        await until(() => status() === 'Waiting for bob, carol to be ready.');
        expect(button('Free the seat')).toBeUndefined();

        // When: Bob leaves the room
        hub.leave(rooms.get('bob') as Room<PokerPayloads>);
        await until(() => element().querySelector('#seat-bottom button')?.textContent?.trim() === 'Free the seat');
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();

        // Then
        await until(() => text('#seat-bottom') === 'Free seatSit here');
        expect(hub.types()).toContain(SPGameSessionType.UNSEAT);
    });

    test('should tell the players read their cards once every key is in the chain', async () => {
        // Given: the deals of the table never resolve
        vi.spyOn(MentalDeck.prototype, 'deal').mockReturnValue(new Promise<void>(() => undefined));
        const bob: SeventeenPokerSession = await seated();

        // When
        await allReady(local(), bob);

        // Then
        await until(() => status() === 'Reading the cards…');
    });

    test('should act once on a second click, or a click on a button hidden meanwhile', async () => {
        // Given
        const bob: SeventeenPokerSession = await dealt();

        // When: Alice checks twice
        const check: HTMLButtonElement = button('Check') as HTMLButtonElement;
        check.click();
        check.click();
        await until(() => status() === 'bob to speak.');
        bob.bet(BetAction.BET, 1);
        await until(() => status() === 'Your turn.');
        await click('Call 1');
        await until(() => status() === 'Select the cards to discard, then exchange them.');
        const keep: HTMLButtonElement = button('Keep my hand') as HTMLButtonElement;
        keep.click();
        keep.click();
        await until(() => status() === 'bob exchanges cards.');

        // Then
        expect(hub.delivered.filter((message: AppMessage) => message.type === 'SP_bet' && message.from === 'alice')).toHaveLength(2);
        expect(hub.delivered.filter((message: AppMessage) => message.type === 'SP_exchange')).toHaveLength(1);

        // When: Bob keeps his hand, Alice folds against his bet, then deals the next hand twice
        bob.exchange([]);
        await until(() => status() === 'Your turn.');
        await click('Check');
        await until(() => status() === 'bob to speak.');
        bob.bet(BetAction.BET, 1);
        await until(() => status() === 'Your turn.');
        await click('Fold');
        await until(() => status() === 'Your turn to deal.');
        const deal: HTMLButtonElement = button('Deal') as HTMLButtonElement;
        deal.click();
        deal.click();
        await until(() => status() === 'bob to speak.');

        // Then
        expect(hub.delivered.filter((message: AppMessage) => message.type === 'SP_deal' && message.from === 'alice')).toHaveLength(1);
        expect(hub.reports).toEqual([]);
    });

    test('should stop the match when a deck is cheated', async () => {
        // When: Bob locks the deck with cards not of the deck
        const bob: SeventeenPokerSession = await seated(SEVENTEEN_POKER_RULES, (message: AppMessage) => {
            return message.type === MentalDeckMessageType.LOCK ? { ...message, payload: { ...message.payload as object, cards: ['1'] } } : message;
        });
        await allReady(local(), bob);

        // Then
        await until(() => status() === 'A deck was cheated: the match stops.');
        expect(button('Deal')).toBeUndefined();

        // When: Alice leaves her seat, then takes it again
        await click('Leave the seat');
        await until(() => status() === 'Waiting for two players to sit.');

        // Then: the note tells the cheat meanwhile
        expect(text('p.muted-note')).toEqual('A deck was cheated.');

        // When
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => button('Play again') !== undefined);

        // Then
        expect(status()).toEqual('A deck was cheated: the match stops.');
        expect(text('p.muted-note')).toEqual('');

        // When
        await click('Play again');
        await until(() => status() === READY_PROMPT);

        // Then
        expect(latestMatch()).toEqual('Match 1: Stopped: a deck was cheated.');
    });

    describe('end of the match', () => {
        const rules: PokerMatchRules = { ...SEVENTEEN_POKER_RULES, hands: 1 };

        test('should tell the winner, then the check of the decks', async () => {
            // Given
            const bob: SeventeenPokerSession = await dealt(rules);

            // When
            await click('Bet 1');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.FOLD);
            await until(() => text('.badge') !== '');

            // Then
            expect(text('.badge')).toEqual('alice wins the match with 155 chips.');
            expect(element().querySelector('.badge')?.classList).toContain('badge-win');
            expect(status()).toEqual('');
            expect(button('Deal')).toBeUndefined();
            expect(latestHand()).toEqual('Hand 1: bob folds, alice takes the pot of 11.');
            await until(() => text('p.muted-note') === 'Every deck was fair.');
        });

        test('should tell a draw', async () => {
            // Given
            const bob: SeventeenPokerSession = await dealt(rules);
            await landed();

            // When
            await click('Check');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.CHECK);
            await until(() => text('.badge') !== '');

            // Then: the antes go to the bank
            expect(flights()).toEqual([['5', '5']]);
            expect(text('.badge')).toEqual('Draw: both players end with 145 chips.');
            expect(element().querySelector('.badge')?.classList).toContain('badge-draw');
        });

        test('should play the live change of a render catching up with a history ending with a new match', async () => {
            // Given: a match played, then a new one asked, Alice ready, before Carol joins
            const alice: SeventeenPokerSession = participant('alice', rules);
            const bob: SeventeenPokerSession = participant('bob', rules);
            alice.takeSeat(PokerSeat.ONE);
            bob.takeSeat(PokerSeat.TWO);
            await allReady(alice, bob);
            await vi.waitFor(() => expect(alice.myTurn()).toBe(true));
            alice.bet(BetAction.BET, 1);
            await vi.waitFor(() => expect(bob.myTurn()).toBe(true));
            bob.bet(BetAction.FOLD);
            await vi.waitFor(() => expect(alice.verification()).toEqual(DeckVerification.FAIR));
            alice.rematch();
            await bothSeated(alice, bob);
            alice.matchStart.toggle();
            await table('carol', rules);
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When: the chain gives her its history, then the last ready dealing the first hand of the new match live, both
            // applied before the page renders
            hub.replay(fixture.componentInstance.room());
            bob.matchStart.toggle();
            await until(() => status() === 'alice to speak.');

            // Then
            expect(play).toHaveBeenCalledWith(SoundEffect.POKER_SHUFFLE, 0);
            expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
        });

        test('should play a new match once the match is over', async () => {
            // Given
            const bob: SeventeenPokerSession = await dealt(rules);
            await click('Bet 1');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.FOLD);
            await until(() => text('p.muted-note') === 'Every deck was fair.');
            await landed();
            expect(element().querySelector('#setup')).toBeNull();

            // When: Alice asks for it twice
            const rematch: HTMLButtonElement = button('Play again') as HTMLButtonElement;
            rematch.click();
            rematch.click();
            await until(() => status() === READY_PROMPT);

            // Then: the new match starts from its own chips, without flights
            expect(hub.delivered.filter((message: AppMessage) => message.type === 'SP_rematch')).toHaveLength(1);
            expect(text('.badge')).toEqual('');
            expect(latestMatch()).toEqual('Match 1: alice wins the match with 155 chips. Every deck was fair.');
            expect(text('#seat-bottom')).toEqual('alice150 chipsLeave the seat');
            expect(text('#seat-top')).toEqual('bob150 chips');
            // No hand played in the new match
            expect(fixture.componentInstance.history()).toHaveLength(0);
            expect(cards(1)).toEqual([]);
            expect(flights()).toEqual([]);
            // Both players have to be ready again
            expect([readyButton()?.disabled, text('#ready-count'), readySeats()]).toEqual([false, 'Ready: 0/2', []]);

            // When
            await allReady(local(), bob);
            await until(() => status() === 'Your turn.');

            // Then
            expect(element().textContent).toContain('Hand 1 of 1');
            expect(flights()).toEqual([['5'], ['5']]);
            expect(button('Leave the seat')).toBeUndefined();
        });

        test('should open the seats once the match is over, the match keeping the names of its players', async () => {
            // Given
            const bob: SeventeenPokerSession = await dealt(rules);
            expect(button('Leave the seat')).toBeUndefined();
            await click('Check');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.BET, 1);
            await until(() => status() === 'Your turn.');
            await click('Fold');
            await until(() => button('Leave the seat') !== undefined);

            // When
            await click('Leave the seat');
            await until(() => status() === 'Waiting for two players to sit.');

            // Then
            expect(text('.badge')).toEqual('bob wins the match with 155 chips.');
            expect(latestHand()).toEqual('Hand 1: alice folds, bob takes the pot of 11.');
            expect(text('#seat-bottom')).toEqual('Free seatSit here');
            expect(text('#seat-top')).toEqual('bob155 chips +11');
            expect(cards(1)).toEqual([]);
            expect(cards(0)).toHaveLength(5);
            expect(button('Play again')).toBeUndefined();

            // When: Carol takes the seat of Alice
            participant('carol').takeSeat(PokerSeat.ONE);
            await until(() => text('#seat-bottom') !== 'Free seatSit here');

            // Then: she does not show the chips nor the cards of Alice, but the stack of the next match
            expect(text('#seat-bottom')).toEqual('carol150 chips');
            expect(cards(1)).toEqual([]);
            expect(text('.badge')).toEqual('bob wins the match with 155 chips.');
        });

        test('should deal no card to a player taking back its seat once the match is over', async () => {
            // Given: the match over, Alice leaving her seat
            const bob: SeventeenPokerSession = await dealt(rules);
            await click('Check');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.BET, 1);
            await until(() => status() === 'Your turn.');
            await click('Fold');
            await until(() => button('Leave the seat') !== undefined);
            await click('Leave the seat');
            await until(() => status() === 'Waiting for two players to sit.');
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When: she takes it back, her last hand shown again
            (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
            await until(() => cards(1).length === 5);

            // Then
            expect(play.mock.calls).toEqual([[SoundEffect.SEAT_TAKEN, 0]]);
        });

        test('should let a player free the seat of the other one, away, while the seats are open', async () => {
            // Given
            await seated(rules);
            expect(button('Free the seat')).toBeUndefined();

            // When: Bob leaves the room
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);
            await until(() => button('Free the seat') !== undefined);
            const release: HTMLButtonElement = button('Free the seat') as HTMLButtonElement;
            release.click();
            release.click();
            await until(() => status() === 'Waiting for two players to sit.');

            // Then
            expect(text('#seat-top')).toEqual('Free seat');
            expect(hub.types().filter((type: string) => type === SPGameSessionType.UNSEAT)).toHaveLength(1);
        });

        test('should tell the check of the decks of a former match on its line, once it ends', async () => {
            // Given: the check of the first match lasts until the next one started
            let check: (verification: DeckVerification) => void = () => undefined;
            const disclose = vi.spyOn(MentalDeck.prototype, 'disclose').mockReturnValue(new Promise<DeckVerification>((resolve) => check = resolve));
            const bob: SeventeenPokerSession = await dealt(rules);
            await click('Bet 1');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.FOLD);
            await until(() => text('p.muted-note') === 'Checking every deck…');
            disclose.mockRestore();

            // When
            await click('Play again');
            await until(() => status() === READY_PROMPT);

            // Then
            expect(latestMatch()).toEqual('Match 1: alice wins the match with 155 chips. Checking every deck…');

            // When
            check(DeckVerification.FAIR);

            // Then
            await until(() => latestMatch() === 'Match 1: alice wins the match with 155 chips. Every deck was fair.');
            expect(text('p.muted-note')).toEqual('');
        });

        test.each<{ verification: Promise<DeckVerification>; text: string }>([
            { verification: new Promise<DeckVerification>(() => undefined), text: 'Checking every deck…' },
            { verification: Promise.resolve(DeckVerification.CHEATED), text: 'A deck was cheated.' },
        ])('should tell the check of the decks: $text', async ({ verification, text: told }) => {
            // Given
            vi.spyOn(MentalDeck.prototype, 'disclose').mockReturnValue(verification);
            const bob: SeventeenPokerSession = await dealt(rules);

            // When
            await click('Check');
            await until(() => status() === 'bob to speak.');
            bob.bet(BetAction.CHECK);

            // Then
            await until(() => text('p.muted-note') === told);
        });
    });
});
