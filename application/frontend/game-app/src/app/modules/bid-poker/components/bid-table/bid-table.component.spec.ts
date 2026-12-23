import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { ChipFlight, ChipFlightsComponent } from '@app/modules/game-table/components/chip-flights/chip-flights.component';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { Room } from '@app/services/room-manager/classes/room/room';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { getReady } from '@testing/match-start';
import { RevealTimer, revealTimer } from '@testing/reveal-timer';
import { RoomHub } from '@testing/room-hub';
import { stakeFieldInput } from '@testing/text-field.helper';
import { TestHelper } from '@testing/test.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { BidPokerPayloads, BPGameSessionType } from '../../classes/game-sessions/bid-poker-messages';
import { BidPokerSession } from '../../classes/game-sessions/bid-poker-session';
import { BidPokerGame } from '../../classes/rules/bid-poker-game';
import { BID_POKER_RULES, BidPokerRules } from '../../classes/rules/bid-poker-rules';
import { AUCTION_REVEAL, AuctionRevealTimes } from '../../helpers/auction-reveal';
import { BID_POKER_SESSION_OPTIONS, BidTableComponent } from './bid-table.component';

/** Three lots of 5 cards and a single change session: the specs play a game to its end quickly */
const LIGHT: BidPokerRules = { ...BID_POKER_RULES, deck: BID_POKER_RULES.deck.slice(0, 15), lotSizes: [5], changeSessions: 1 };
const OTHERS: ReadonlyArray<string> = ['bob', 'carol', 'dave'];
/** The time of the chain past any phase: a claim then counts */
const LATER: number = 1_000_000;
/** A lot closed is read at once, but for the specs of its reveal: its steps, each one of its own time */
const AT_ONCE: AuctionRevealTimes = { lead: 0, opening: 0, stay: 0, unsold: 0 };
const HELD: AuctionRevealTimes = { lead: 625, opening: 375, stay: 1625, unsold: 1125 };

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('BidTableComponent', { timeout: 30_000 }, () => {
    let hub: RoomHub<BidPokerPayloads>;
    let fixture: ComponentFixture<BidTableComponent>;
    let others: Map<string, BidPokerSession>;
    let rooms: Map<string, Room<BidPokerPayloads>>;
    let rules: BidPokerRules;
    let times: AuctionRevealTimes;
    let visible: WritableSignal<boolean>;
    let reduced: WritableSignal<boolean>;

    const element = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string => element().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const status = (): string => text('output');
    const buttons = (root: ParentNode = element()): HTMLButtonElement[] => Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
    const button = (label: string, root?: ParentNode): HTMLButtonElement | undefined =>
        buttons(root).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);
    const of = (name: string): BidPokerSession => others.get(name) as BidPokerSession;
    const session = (): BidPokerSession => TestHelper.cast<{ session(): BidPokerSession }>(fixture.componentInstance).session();
    /** The button of the local player ready, none for a spectator */
    const readyButton = (): HTMLButtonElement | null => element().querySelector<HTMLButtonElement>('#ready');
    /** The seats whose player shows ready */
    const readySeats = (): ReadonlyArray<string> => Array.from(element().querySelectorAll('app-bid-seat:has(.ready)'), (seat: Element) => seat.id);
    const history = (): ReadonlyArray<string> => fixture.componentInstance.history().map(translated);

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

    /** The table of Alice, Bob, Carol and Dave in the room, Eve watching */
    async function table(): Promise<void> {
        TestBed.configureTestingModule({
            providers: [
                { provide: BID_POKER_SESSION_OPTIONS, useValue: { rules } }, { provide: AUCTION_REVEAL, useValue: times }, MatchLeaveWarning,
                { provide: PageVisibilityService, useValue: { visible } }, { provide: ReducedMotionService, useValue: { reduced } },
            ],
        });
        fixture = TestBed.createComponent(BidTableComponent);
        const room: Room<BidPokerPayloads> = hub.room('alice');
        rooms.set('alice', room);
        fixture.componentRef.setInput('room', room);
        [...OTHERS, 'eve'].forEach((name: string) => {
            const other: Room<BidPokerPayloads> = hub.room(name);
            rooms.set(name, other);
            others.set(name, new BidPokerSession(other, { rules }));
        });
        await fixture.whenStable();
    }

    /** Alice takes the first seat, the others the next ones */
    async function seated(): Promise<void> {
        await table();
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => status() === 'Click Ready when you want to start.');
    }

    /** Every seated player gets ready, once every page shows the same table: the game starts */
    async function allReady(): Promise<void> {
        const sessions: ReadonlyArray<BidPokerSession> = [session(), ...others.values()];
        await eventually(() => sessions.forEach((page: BidPokerSession) =>
            expect([page.started(), page.pastGames().length, page.players()]).toEqual([false, session().pastGames().length, session().players()])));
        getReady(sessions);
        await until(() => session().started());
    }

    async function started(): Promise<void> {
        await seated();
        await allReady();
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');
    }

    /** Bob, Carol and Dave bid on the lot */
    async function othersBid(amounts: ReadonlyArray<number>): Promise<void> {
        await Promise.all(amounts.map((amount: number, index: number) => of(OTHERS[index]).bid(amount)));
    }

    /** Alice bids nothing on the next lot, once the former one was read */
    async function noBid(): Promise<void> {
        await until(() => button('No bid') !== undefined);
        await click('No bid');
    }

    /** The commitment of a player goes through, its reveal waiting */
    async function revealHeld(name: string, commit: () => Promise<unknown>): Promise<void> {
        hub.hold(name);
        await commit();
        await eventually(() => expect(hub.held).toHaveLength(1));
        hub.send(hub.held.splice(0, 1)[0]);
    }

    async function typeBid(amount: string): Promise<void> {
        const input: HTMLInputElement = stakeFieldInput(element(), 'Your bid');
        input.value = amount;
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('blur'));
        await fixture.whenStable();
        await click('Bid');
    }

    /** The dealing session: Alice buys lot A for 1 coin, Bob lot B, Carol lot C */
    async function dealt(): Promise<void> {
        await typeBid('1');
        await othersBid([0, 0, 0]);
        await until(() => status() === 'Bid on lot B, sealed: 0 for no bid.');
        await click('No bid');
        await othersBid([1, 0, 0]);
        await until(() => status() === 'Bid on lot C, sealed: 0 for no bid.');
        await click('No bid');
        await othersBid([0, 1, 0]);
        await until(() => status() === 'Pick the cards to discard, in their order, or keep yours.');
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<BidPokerPayloads>();
        others = new Map();
        rooms = new Map();
        rules = LIGHT;
        times = AT_ONCE;
        visible = signal(true);
        reduced = signal(false);
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        fixture.destroy();
        others.forEach((other: BidPokerSession) => other.destroy());
        vi.restoreAllMocks();
    });

    test('should show the seats before the game, and start it with the last player ready, 4 seated at least', async () => {
        // Given
        await table();

        // Then
        expect(element().querySelectorAll('app-bid-seat')).toHaveLength(8);
        expect(status()).toEqual('0 players seated: the game starts with 4 at least.');
        expect(TestHelper.cast<{ myCoins(): number }>(fixture.componentInstance).myCoins()).toEqual(0);
        expect([element().querySelector('#ready-count'), readyButton()]).toEqual([null, null]);

        // When
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        of('bob').takeSeat(1);
        of('carol').takeSeat(2);
        of('dave').takeSeat(3);
        await until(() => status() === 'Click Ready when you want to start.');

        // Then no player is ready
        expect(TestHelper.cast<{ myCoins(): number }>(fixture.componentInstance).myCoins()).toEqual(0);
        expect(text('#seat-1')).toContain('bob');
        expect(text('#seat-0')).toContain('Leave');
        expect([text('#ready-count'), readySeats()]).toEqual(['Ready: 0/4', []]);
        expect([readyButton()?.disabled, readyButton()?.getAttribute('aria-pressed')]).toEqual([false, 'false']);

        // When the others are
        getReady(others.values());

        // Then the game waits for Alice
        await until(() => text('#ready-count') === 'Ready: 3/4');
        expect(readySeats()).toEqual(['seat-1', 'seat-2', 'seat-3']);
        expect([status(), session().started()]).toEqual(['Click Ready when you want to start.', false]);

        // When
        readyButton()?.click();

        // Then
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');
        expect([element().querySelector('#setup'), readyButton(), readySeats()]).toEqual([null, null, []]);
        expect(text('#session')).toEqual('Dealing session');
        expect(text('#bank')).toEqual('Bank: 0 coins');
        expect(element().querySelectorAll('#catalogue app-bid-lot')).toHaveLength(3);
        expect(text('#auction h2')).toEqual('Lot A · from the bank');
        expect(text('#seat-0')).toContain('300 coins');
        expect(button('Leave')).toBeUndefined();
    });

    test('should let a participant take any free seat', async () => {
        // Given
        await table();

        // When
        await click('Sit here', element().querySelector('#seat-5') as HTMLElement);

        // Then the table shows from the seat taken
        await until(() => element().querySelector('app-bid-seat:last-child')?.id === 'seat-5');
        expect(text('#seat-5')).toContain('alice');
    });

    test('should tell a spectator the players ready, and the ones the game waits for', async () => {
        // Given
        await table();
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index));
        of('eve').takeSeat(3);

        // Then
        await until(() => status() === 'Waiting for bob, carol, dave, eve to be ready.');
        expect(text('section > div')).toContain('1 spectator');
        expect([text('#ready-count'), readyButton()]).toEqual(['Ready: 0/4', null]);

        // When
        of('carol').matchStart.toggle();

        // Then
        await until(() => status() === 'Waiting for bob, dave, eve to be ready.');
        expect([text('#ready-count'), readySeats()]).toEqual(['Ready: 1/4', ['seat-1']]);
    });

    test('should tell the players the local player ready waits for, who withdraws with a second click', async () => {
        // Given
        await seated();

        // When
        readyButton()?.click();

        // Then
        await until(() => status() === 'Waiting for bob, carol, dave to be ready.');
        expect([readyButton()?.getAttribute('aria-pressed'), text('#ready-count'), readySeats()]).toEqual(['true', 'Ready: 1/4', ['seat-0']]);
        expect(of('bob').matchStart.ready()).toEqual(['alice']);

        // When
        readyButton()?.click();

        // Then
        await until(() => status() === 'Click Ready when you want to start.');
        expect([readyButton()?.getAttribute('aria-pressed'), text('#ready-count'), readySeats()]).toEqual(['false', 'Ready: 0/4', []]);
    });

    test('should tell the players drawing the deck', async () => {
        // Given
        await seated();
        of('dave').matchStart.toggle();
        await until(() => text('#ready-count') === 'Ready: 1/4');
        hub.hold('dave');

        // When
        await allReady();

        // Then
        await until(() => status() === 'The players shuffle the deck: waiting for dave.');
        hub.release();
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');
    });

    test('should seal the bid of the local player, then show the lot sold', async () => {
        // Given
        await started();

        // When
        await typeBid('12');

        // Then
        await until(() => status() === 'Sealed: waiting for bob, carol, dave.');
        expect(text('#actions')).toEqual('Your bid of 12 coins is sealed');
        expect(text('#seat-0')).toContain('Sealed');

        // When the reveal of Dave waits
        await othersBid([3, 0]);
        await revealHeld('dave', () => of('dave').bid(12));

        // Then
        await until(() => status() === 'The bids on lot A are revealed…');
        hub.release();
        await until(() => status() === 'Bid on lot B, sealed: 0 for no bid.');
        expect(text('#catalogue')).toContain('To alice for 12 coins');
        expect(history()).toEqual(['Lot A: alice wins for 12 coins, bid before dave (bids: alice 12, bob 3, carol 0, dave 12)']);
        expect(text('#seat-0')).toContain('288 coins');
        expect(element().querySelectorAll('#my-hand app-playing-card')).toHaveLength(5);
        expect(text('#bank')).toEqual('Bank: 12 coins');
    });

    test.each([
        { amount: '400', error: 'At most your 300 coins' },
        { amount: '-1', error: '0 coins at least' },
        { amount: '1.5', error: 'Bid whole coins' },
    ])('should refuse a bid of $amount', async ({ amount, error }) => {
        // Given
        await started();

        // When
        await typeBid(amount);

        // Then
        expect(text('.form-error')).toEqual(error);
        expect(hub.types()).not.toContain(BPGameSessionType.COMMIT);
    });

    test('should tell a bid the browser could not read', async () => {
        // Given letters typed, the browser giving no value
        await started();
        const input: HTMLInputElement = stakeFieldInput(element(), 'Your bid');
        Object.defineProperty(input, 'validity', { configurable: true, value: { ...input.validity, badInput: true } });

        // When
        await typeBid('');

        // Then
        expect(text('.form-error')).toEqual('Enter a number');
        expect(hub.types()).not.toContain(BPGameSessionType.COMMIT);
    });

    test('should take a lot nobody bids on out of the game', async () => {
        // Given
        await started();

        // When
        await click('No bid');
        await othersBid([0, 0, 0]);

        // Then
        await until(() => text('#catalogue').includes('Unsold: out of the game'));
    });

    test('should auction the discards of the players, then show the standings', async () => {
        // Given
        await started();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        await dealt();

        // Then
        expect(status()).toEqual('Pick the cards to discard, in their order, or keep yours.');
        expect(text('#session')).toEqual('Change session 1 of 1');
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0.35);

        // When Alice picks two of her cards
        const cards: HTMLButtonElement[] = Array.from(element().querySelectorAll<HTMLButtonElement>('#my-hand app-card-hand button'));
        cards[3].click();
        cards[1].click();
        await fixture.whenStable();
        await click('Discard 2 cards');

        // Then
        await until(() => status() === 'Sealed: waiting for bob, carol.');

        // When
        await of('bob').discard([]);
        await of('carol').discard([]);

        // Then the lot of Alice is auctioned, she does not bid on it
        await until(() => status() === 'Lot A on auction: waiting for bob, carol, dave.');
        expect(text('#auction h2')).toEqual('Lot A · from alice');
        expect(play).toHaveBeenCalledWith(SoundEffect.POKER_DEAL, 0);

        // When
        await othersBid([2, 0, 0]);

        // Then the game is over
        await until(() => status() === 'The game is over.');
        const rows: string[] = Array.from(element().querySelectorAll('#standings tbody tr'), (row: Element) => row.textContent ?? '');
        expect(rows).toHaveLength(4);
        expect(rows[0]).toContain('Place 1');
        expect(rows[3]).toContain('Pig');
        expect(text('#standings')).toContain('No hand');
        expect(text('#standings')).toContain('Pig');
        expect(text('#standings')).toContain('Place 1');
        expect(text('#seat-1 .badge-win')).toMatch(/Place [12]/);
        expect(element().querySelectorAll('#seat-1 app-card-tiles .outline-2')).toHaveLength(5);
        expect(play).toHaveBeenCalledWith(SoundEffect.GAME_LOST, 0);

        // The bid of the local player on the last lot no longer shows
        expect(text('#actions')).toEqual('Play again');

        // When
        await click('Play again');

        // Then
        await until(() => status() === 'Click Ready when you want to start.');
        expect(fixture.componentInstance.pastResults().map(pastLine)).toEqual([expect.stringMatching(/^Game 1: (bob|carol) first, 2 pigs: alice, dave$/)]);
    });

    test('should tell a former game without a winner, every player a pig', async () => {
        // Given
        await started();

        // When nobody buys a lot
        for (let lot = 0; lot < 3; lot++) {
            await noBid();
            await othersBid([0, 0, 0]);
            await until(() => session().game()?.committed().length === 0);
        }
        await until(() => status() === 'The game is over.');
        await click('Play again');

        // Then
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(fixture.componentInstance.pastResults().map(pastLine)).toEqual(['Game 1: No winner, 4 pigs: alice, bob, carol, dave']);
    });

    test('should let the host free the first seat, its player away, every seat taken', async () => {
        // Given the host watches every seat taken
        hub.sequencer.set('alice');
        await table();
        const players: string[] = ['frank', 'grace', 'heidi', 'ivan'];
        players.forEach((name: string) => {
            const room: Room<BidPokerPayloads> = hub.room(name);
            rooms.set(name, room);
            others.set(name, new BidPokerSession(room, { rules: LIGHT }));
        });
        [...OTHERS, 'eve', ...players].forEach((name: string, seat: number) => of(name).takeSeat(seat));
        await until(() => session().tableSeats.taken().length === 8);

        // When
        hub.leave(rooms.get('bob') as Room<BidPokerPayloads>);
        await until(() => button('Free the seat', element().querySelector('#seat-0') as HTMLElement) !== undefined);
        await click('Free the seat', element().querySelector('#seat-0') as HTMLElement);

        // Then
        await until(() => text('#seat-0').includes('Free seat'));
    });

    test('should send back the discards nobody bids on, and tell the discards revealed', async () => {
        // Given
        await started();
        await dealt();

        // When Alice keeps her cards, Bob discards one, the reveal of Carol waiting
        await click('Keep my cards');
        await of('bob').discard([of('bob').game()?.holdings()[1][0] as number]);
        await revealHeld('carol', () => of('carol').discard([]));

        // Then
        await until(() => status() === 'The discards are revealed…');
        hub.release();
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');

        // When nobody bids on the lot of Bob
        await click('No bid');
        await Promise.all(['carol', 'dave'].map((name: string) => of(name).bid(0)));

        // Then
        await until(() => text('#catalogue').includes('Unsold: back to its seller'));
    });

    test('should tell the local player without a card what it may still do, until the game is over', async () => {
        // Given
        await started();

        // When Bob, Carol and Dave buy the lots
        for (const amounts of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
            expect(element().querySelector('#hand-note')).toBeNull();
            await noBid();
            await othersBid(amounts);
            await until(() => session().game()?.committed().length === 0);
        }

        // Then Alice discards nothing, and buys the discards of the others to make a hand
        await until(() => status() === 'You hold no card, nothing to discard: waiting for the discards of bob, carol, dave.');
        expect(text('#my-hand #hand-note')).toEqual('You hold no card: buy 5 from the discards of the others to make a hand, else you end as a pig.');
        expect(text('#seat-0')).not.toContain('No card');
        expect(text('#seat-1')).not.toContain('No card');

        // When Bob discards 2 cards, Alice buying them
        await of('bob').discard((of('bob').game()?.holdings()[1] as ReadonlyArray<number>).slice(0, 2));
        await of('carol').discard([]);
        await of('dave').discard([]);
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');
        await typeBid('1');
        await Promise.all(['carol', 'dave'].map((name: string) => of(name).bid(0)));

        // Then
        await until(() => status() === 'The game is over.');
        expect(element().querySelector('#hand-note')).toBeNull();
        expect(text('#seat-0')).not.toContain('No card');
        expect(element().querySelectorAll('#my-hand app-playing-card')).toHaveLength(2);
    });

    test('should not tell a player who withheld its bid it may still avoid ending as a pig', async () => {
        // Given Alice bids on lot A, her reveal lost on its way
        await started();
        hub.hold('alice');
        await typeBid('5');
        await eventually(() => expect(hub.held).toHaveLength(1));
        hub.send(hub.held.splice(0, 1)[0]);
        await othersBid([0, 0, 0]);
        await eventually(() => expect(hub.types().filter((type: string) => type === BPGameSessionType.REVEAL)).toHaveLength(3));
        expect(hub.held).toHaveLength(1);

        // When Bob claims the time of the reveal over
        hub.time = LATER;
        of('bob').claimTimeout();
        await until(() => session().game()?.withheld().includes(0) === true);
        // Her reveal comes too late
        hub.release();

        // Then Bob and Carol buy the other lots, Alice a pig whatever she buys
        for (const amounts of [[1, 0, 0], [0, 1, 0]]) {
            await noBid();
            await othersBid(amounts);
            await until(() => session().game()?.committed().length === 0);
        }
        await until(() => status() === 'You hold no card, nothing to discard: waiting for the discards of bob, carol.');
        expect(element().querySelector('#hand-note')).toBeNull();
        expect(text('#seat-0')).toContain('No card');
    });

    test('should tell the local player the cards missing for a hand during the change sessions', async () => {
        // Given Alice buys lot A, then sells 3 of its cards nobody buys back
        await started();
        await dealt();
        const cards: HTMLButtonElement[] = Array.from(element().querySelectorAll<HTMLButtonElement>('#my-hand app-card-hand button'));
        cards.slice(0, 3).forEach((card: HTMLButtonElement) => card.click());
        await fixture.whenStable();

        // When
        await click('Discard 3 cards');
        await Promise.all(['bob', 'carol'].map((name: string) => of(name).discard([])));

        // Then
        await until(() => status() === 'Lot A on auction: waiting for bob, carol, dave.');
        expect(text('#hand-note')).toEqual('3 cards are missing for a hand: bid on the discards of the others, else you end as a pig.');
    });

    test('should tell a spectator the players discard', async () => {
        // Given Eve watches Bob, Carol, Dave and Frank
        await table();
        const room: Room<BidPokerPayloads> = hub.room('frank');
        rooms.set('frank', room);
        others.set('frank', new BidPokerSession(room, { rules: LIGHT }));
        [...OTHERS, 'frank'].forEach((name: string, seat: number) => of(name).takeSeat(seat));
        await until(() => status() === 'Waiting for bob, carol, dave, frank to be ready.');
        await allReady();
        await until(() => status() === 'Lot A on auction: waiting for bob, carol, dave, frank.');

        // When Bob, Carol and Dave buy the lots
        for (const lot of [0, 1, 2]) {
            await Promise.all([...OTHERS, 'frank'].map((name: string, index: number) => of(name).bid(index === lot ? 1 : 0)));
            await until(() => session().game()?.committed().length === 0);
        }

        // Then
        await until(() => status() === 'The players discard: waiting for bob, carol, dave.');
        expect(element().querySelector('#hand-note')).toBeNull();
        expect(text('#seat-3')).toContain('No card');
    });

    test('should free the seat of a player away, and leave its seat', async () => {
        // Given
        await seated();

        // When
        hub.leave(rooms.get('bob') as Room<BidPokerPayloads>);
        await until(() => button('Free the seat', element().querySelector('#seat-1') as HTMLElement) !== undefined);

        // Then nobody gets ready against a player away
        expect([status(), readyButton()?.disabled]).toEqual(['Waiting for bob to come back, or for the seat to be freed.', true]);

        // When
        await click('Free the seat');

        // Then
        await until(() => text('#seat-1').includes('Free seat'));

        // When
        await click('Leave');

        // Then
        await until(() => status() === '2 players seated: the game starts with 4 at least.');
    });

    test('should hear the seats taken and the catalogue drawn', async () => {
        // Given
        await table();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => status() === 'Click Ready when you want to start.');
        await allReady();
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');

        // Then
        expect(play).toHaveBeenCalledWith(SoundEffect.SEAT_TAKEN, 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.POKER_SHUFFLE, 0);
    });

    test('should raise the bid typed by the quick amounts, up to the coins of the local player', async () => {
        // Given
        await started();
        const typed = (): string => stakeFieldInput(element(), 'Your bid').value;
        expect(text('#actions form p')).toEqual('You have 300 coins');

        // When
        await click('+5');
        await click('+10');
        await click('+1');

        // Then
        expect(typed()).toEqual('16');

        // When
        await click('All');

        // Then no more coin to add
        expect(typed()).toEqual('300');
        await click('+1');
        expect(typed()).toEqual('300');

        // When a bid typed too high comes back to its coins
        await typeBid('999');
        expect(text('.form-error')).toEqual('At most your 300 coins');
        await click('All');

        // Then
        expect(typed()).toEqual('300');
        expect(element().querySelector('.form-error')).toBeNull();
    });

    test('should add to an empty field from nothing', async () => {
        // Given
        await started();
        const input: HTMLInputElement = stakeFieldInput(element(), 'Your bid');
        input.value = '';
        input.dispatchEvent(new Event('input'));
        await fixture.whenStable();

        // When
        await click('+5');

        // Then
        expect(stakeFieldInput(element(), 'Your bid').value).toEqual('5');
    });

    test('should tell what the cards of the local player make, and what they would make with the lot', async () => {
        // Given
        rules = { ...LIGHT, changeSessions: 2 };
        await started();

        // Then the place of a hand shows
        expect(text('#my-hand p')).toEqual('Your hand: 5 cards missing');
        expect(text('#with-lot')).toMatch(/^With this lot: .*better than your hand$/);
        expect(element().querySelectorAll('#my-hand .border-dashed')).toHaveLength(5);

        // When Alice buys the 3 lots: the cards 2 to 10, J, Q, K, A of spades, then 2 and 3 of hearts
        for (const letter of ['A', 'B', 'C']) {
            await until(() => status() === `Bid on lot ${ letter }, sealed: 0 for no bid.`);
            await typeBid('1');
            await othersBid([0, 0, 0]);
        }
        await until(() => status() === 'Pick the cards to discard, in their order, or keep yours.');

        // Then the 5 cards of the best hand are ringed, the highest first
        expect(text('#my-hand p')).toEqual('Your hand: Royal flush');
        expect(text('#with-lot')).toEqual('');
        expect(element().querySelectorAll('#my-hand .border-dashed')).toHaveLength(0);
        const cards: string[] = Array.from(element().querySelectorAll('#my-hand app-playing-card [role="img"]'), (card: Element) => card.getAttribute('aria-label') as string);
        expect(cards.slice(0, 3)).toEqual(['Ace of spades', 'King of spades', 'Queen of spades']);
        expect(element().querySelectorAll('#my-hand app-playing-card .outline-3')).toHaveLength(5);

        // When Alice sells her lowest card to Bob, who discards it in turn
        const lowest: HTMLButtonElement = Array.from(element().querySelectorAll<HTMLButtonElement>('#my-hand app-card-hand button')).at(-1) as HTMLButtonElement;
        lowest.click();
        await fixture.whenStable();
        await click('Discard 1 card');
        await until(() => status() === 'Lot A on auction: waiting for bob, carol, dave.');
        expect(text('#with-lot')).toEqual('');
        await othersBid([1, 0, 0]);
        await until(() => status() === 'Pick the cards to discard, in their order, or keep yours.');
        await click('Keep my cards');
        await of('bob').discard(of('bob').game()?.holdings()[1] as ReadonlyArray<number>);
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');

        // Then it makes a royal flush no better
        expect(text('#with-lot')).toEqual('With this lot: Royal flush');

        // When
        await noBid();
        await Promise.all(['carol', 'dave'].map((name: string) => of(name).bid(0)));

        // Then
        await until(() => status() === 'The game is over.');
        expect(text('#result .badge-win span')).toEqual('Place 1');
        expect(text('#result')).toContain('coins at the end');
    });

    test('should keep two lines of envelopes for 5 players, and tell a place without a prize neither won nor lost', async () => {
        // Given a game without prizes
        rules = { ...LIGHT, prizes: [] };
        await table();
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        [...OTHERS, 'eve'].forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => session().tableSeats.taken().length === 5);
        await allReady();
        await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');

        // Then
        expect(element().querySelector<HTMLElement>('#bids')?.style.getPropertyValue('--rows')).toEqual('2');

        // When Alice buys every lot
        for (const letter of ['A', 'B', 'C']) {
            await until(() => status() === `Bid on lot ${ letter }, sealed: 0 for no bid.`);
            await typeBid('1');
            await Promise.all([...OTHERS, 'eve'].map((name: string) => of(name).bid(0)));
        }
        await until(() => button('Keep my cards') !== undefined);
        await click('Keep my cards');

        // Then
        await until(() => status() === 'The game is over.');
        expect(text('#result .badge-draw span')).toEqual('Place 1');
    });

    describe('a lot revealed, holding the table', () => {
        let timer: RevealTimer;

        /** The envelopes: their player, then what a screen reader tells of them */
        const envelopes = (): string[] => Array.from(element().querySelectorAll('app-bid-envelope'), (envelope: Element) =>
            `${ envelope.querySelector('[title]')?.textContent }: ${ envelope.querySelector('.sr-only')?.textContent }`);
        const seatIds = (): string[] => Array.from(element().querySelectorAll('app-bid-seat'), (seat: Element) => seat.id);

        beforeEach(() => {
            times = HELD;
            timer = revealTimer(Object.values(HELD), () => fixture.whenStable());
        });

        /** The time of each step is over, one after the other */
        const elapse = (...delays: ReadonlyArray<number>): Promise<void> => timer.elapse(...delays);

        /** Alice bids, the others too: the lot closed holds the table */
        async function closed(mine: string | null, amounts: ReadonlyArray<number>): Promise<void> {
            await (mine === null ? noBid() : typeBid(mine));
            await othersBid(amounts);
            await until(() => timer.running !== null);
        }

        /** The dealing session: Alice buys lot A, Bob lot B, up to lot C, sold to Carol, held */
        async function lastLotClosed(): Promise<void> {
            await started();
            await closed('1', [0, 0, 0]);
            await elapse(HELD.lead, HELD.opening, HELD.stay);
            await closed(null, [1, 0, 0]);
            await elapse(HELD.lead, HELD.opening, HELD.stay);
            await closed(null, [0, 1, 0]);
        }

        test('should open the envelopes from the lowest bid, then sell the lot with the hammer, the next one waiting', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When
            await closed('12', [3, 0, 7]);

            // Then nothing is told, the game on its next lot
            expect(session().game()?.lotIndex()).toEqual(1);
            expect(envelopes()).toEqual(['alice: Sealed', 'bob: Sealed', 'carol: Sealed', 'dave: Sealed']);
            expect(status()).toEqual('The bids on lot A are revealed…');
            expect([text('#auction h2'), text('#bank'), text('#actions'), text('#last-lot')]).toEqual(['Lot A · from the bank', 'Bank: 0 coins', '', '']);
            expect(text('#seat-0')).toContain('300 coins');
            expect(text('#with-lot')).toContain('With this lot:');
            expect(element().querySelector('#bid-clock')).toBeNull();
            expect(element().querySelector('app-bid-seat.outline-2')).toBeNull();
            expect(history()).toEqual([]);
            expect(play).not.toHaveBeenCalled();

            // When
            await elapse(HELD.lead);

            // Then the envelopes without a bid first
            expect(envelopes()).toEqual(['alice: Sealed', 'bob: Sealed', 'carol: No bid', 'dave: Sealed']);
            await elapse(HELD.opening);
            expect(envelopes()).toEqual(['alice: Sealed', 'bob: Bid: 3 coins', 'carol: No bid', 'dave: Sealed']);
            await elapse(HELD.opening);
            expect(envelopes()).toEqual(['alice: Sealed', 'bob: Bid: 3 coins', 'carol: No bid', 'dave: Bid: 7 coins']);
            expect(play.mock.calls).toEqual(Array.from({ length: 3 }, () => [SoundEffect.POKER_CARD_TURN, 0]));
            expect(element().querySelector('#bids .outline-3')).toBeNull();
            expect(element().querySelector('.chip-flight')).toBeNull();

            // When
            await elapse(HELD.opening);

            // Then the hammer falls: the coins and the cards move, the next lot waits
            expect(envelopes()[0]).toEqual('alice: Bid: 12 coins');
            expect(element().querySelectorAll('#bids .outline-3')).toHaveLength(1);
            expect(text('#auction')).toContain('Sold');
            expect(element().querySelector('app-card-hand.lot-won')).not.toBeNull();
            expect(element().querySelectorAll('.chip-flight app-coin-stack')).toHaveLength(1);
            expect([text('#bank'), text('#last-lot'), text('#with-lot')]).toEqual(['Bank: 12 coins', 'Lot A: alice wins for 12 coins', '']);
            expect(text('#seat-0')).toContain('288 coins');
            expect(element().querySelectorAll('#my-hand app-playing-card')).toHaveLength(5);
            expect(text('#catalogue')).toContain('To alice for 12 coins');
            expect(text('#lots')).toEqual('Aalice12BC');
            expect(history()).toHaveLength(1);
            expect(play).toHaveBeenCalledWith(SoundEffect.AUCTION_HAMMER, 0);
            expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0.35);
            expect(status()).toEqual('The bids on lot A are revealed…');
            expect(button('No bid')).toBeUndefined();

            // When
            await elapse(HELD.stay);

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual('Bid on lot B, sealed: 0 for no bid.');
            expect(envelopes()).toEqual(['alice: Not sealed', 'bob: Not sealed', 'carol: Not sealed', 'dave: Not sealed']);
            expect(text('#auction h2')).toEqual('Lot B · from the bank');
            expect(text('#auction')).not.toContain('Sold');
            expect(text('#last-lot')).toEqual('Lot A: alice wins for 12 coins');
            expect(element().querySelector('.lot-won')).toBeNull();
        });

        test('should open last the first bid made of the equal highest ones', async () => {
            // Given
            await started();
            await typeBid('9');
            await until(() => session().game()?.committed().length === 1);
            await of('bob').bid(9);
            await until(() => session().game()?.committed().length === 2);
            await of('carol').bid(9);
            await until(() => session().game()?.committed().length === 3);

            // When
            await of('dave').bid(2);
            await until(() => timer.running !== null);
            await elapse(HELD.lead, HELD.opening, HELD.opening);

            // Then
            expect(envelopes()).toEqual(['alice: Sealed', 'bob: Bid: 9 coins', 'carol: Bid: 9 coins', 'dave: Bid: 2 coins']);
            await elapse(HELD.opening);
            expect(text('#last-lot')).toEqual('Lot A: alice wins for 9 coins, the first of 3 equal bids');
        });

        test('should tell a bid never revealed is not counted, and a player who sealed none', async () => {
            // Given Dave seals a bid, its reveal lost, Carol never bids
            await started();
            await typeBid('4');
            await of('bob').bid(0);
            await revealHeld('dave', () => of('dave').bid(12));
            hub.time = LATER;
            await until(() => session().game()?.committed().length === 3);
            of('bob').claimTimeout();
            await until(() => status() === 'The bids on lot A are revealed…');
            hub.time = 2 * LATER;

            // When
            of('bob').claimTimeout();
            await until(() => timer.running !== null);
            await elapse(HELD.lead);

            // Then
            expect(envelopes()).toEqual(['alice: Sealed', 'bob: No bid', 'carol: Not sealed', 'dave: Bid not counted']);
        });

        test('should open every envelope at once for a lot unsold, a shorter while', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When
            await closed(null, [0, 0, 0]);

            // Then
            expect(envelopes()).toEqual(['alice: No bid', 'bob: No bid', 'carol: No bid', 'dave: No bid']);
            expect(text('#auction')).toContain('Unsold');
            expect(text('#last-lot')).toEqual('Lot A: no bid, out of the game');
            expect(element().querySelector('.chip-flight')).toBeNull();
            expect(play.mock.calls).toEqual([[SoundEffect.POKER_CARD_TURN, 0]]);

            // When
            await elapse(HELD.unsold);

            // Then
            expect(status()).toEqual('Bid on lot B, sealed: 0 for no bid.');
        });

        test('should keep the lots of the session until its last one was read', async () => {
            // Given
            await lastLotClosed();

            // Then the game waits for the discards, which the table does not tell yet
            expect(session().game()?.session()).toEqual(1);
            expect(text('#session')).toEqual('Dealing session');
            expect(text('#auction h2')).toEqual('Lot C · from the bank');
            expect(element().querySelectorAll('#catalogue app-bid-lot')).toHaveLength(3);
            expect(text('#seat-3')).not.toContain('No card');
            await elapse(HELD.lead, HELD.opening);
            expect(text('#catalogue')).toContain('To carol for 1 coin');
            expect(element().querySelector('#my-hand app-card-hand button')).toBeNull();

            // When
            await elapse(HELD.stay);

            // Then
            expect(text('#session')).toEqual('Change session 1 of 1');
            expect(text('#auction h2')).toEqual('Change session 1 of 1');
            expect(envelopes()).toEqual(['alice: Not sealed', 'bob: Not sealed', 'carol: Not sealed']);
            expect(element().querySelectorAll('#my-hand app-card-hand button')).toHaveLength(5);
            expect(text('#seat-3')).toContain('No card');
        });

        test('should tell the end of the game once its last lot was read, its coins going to the seller, a seat left meanwhile', async () => {
            // Given Bob discards a card, and each place of the table lies apart
            const launch = vi.spyOn(ChipFlightsComponent.prototype, 'launch');
            const places: Readonly<Record<string, number>> = { bank: 100, lot: 200, 0: 300, 1: 400, 2: 500 };
            vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element): DOMRect {
                return new DOMRect(places[this.getAttribute('data-place') ?? ''] ?? 0, 0, 0, 0);
            });
            await lastLotClosed();
            await elapse(HELD.lead, HELD.opening);
            const flight = (): { amount: number; from: number; to: number } => {
                const [{ amount, from, to }] = launch.mock.lastCall?.[0] as ReadonlyArray<Readonly<ChipFlight>>;
                return { amount, from: from.x, to: to.x };
            };
            expect(flight()).toEqual({ amount: 1, from: 500, to: 100 });
            expect(element().querySelector<HTMLElement>('.lot-won')?.style.getPropertyValue('--won-x')).toEqual('300px');
            await elapse(HELD.stay);
            await click('Keep my cards');
            await of('bob').discard([of('bob').game()?.holdings()[1][0] as number]);
            await of('carol').discard([]);
            await until(() => status() === 'Bid on lot A, sealed: 0 for no bid.');
            expect(envelopes()).toHaveLength(3);
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When Carol buys it, then leaves her seat, the game over
            await noBid();
            await of('carol').bid(2);
            await of('dave').bid(0);
            await until(() => timer.running !== null);
            expect(session().over()).toBe(true);
            of('carol').leaveSeat();
            await until(() => session().tableSeats.taken().length === 3);
            await fixture.whenStable();

            // Then nothing tells it
            const waiting = (): void => {
                expect([text('#result'), text('#standings'), text('#actions'), button('Leave'), button('Sit here'), status()])
                    .toEqual(['', '', '', undefined, undefined, 'The bids on lot A are revealed…']);
                expect(seatIds()).toHaveLength(3);
                expect(play).not.toHaveBeenCalledWith(SoundEffect.GAME_WON, expect.anything());
            };
            waiting();
            await elapse(HELD.lead, HELD.opening);
            waiting();
            expect(flight()).toEqual({ amount: 2, from: 0, to: 400 });

            // When
            await elapse(HELD.stay);

            // Then
            expect(status()).toEqual('The game is over.');
            expect(text('#result .badge-win')).toContain('Place');
            expect(element().querySelectorAll('#standings tbody tr')).toHaveLength(4);
            expect([button('Play again'), button('Leave')]).not.toContain(undefined);
            expect(seatIds()).toHaveLength(8);
            expect(play).toHaveBeenCalledWith(SoundEffect.GAME_WON, 0);
        });

        test('should tell the lots at once on a page hidden, and reveal none of them once shown again', async () => {
            // Given
            await started();
            visible.set(false);

            // When
            await typeBid('12');
            await othersBid([0, 0, 0]);

            // Then
            await until(() => status() === 'Bid on lot B, sealed: 0 for no bid.');
            expect(text('#last-lot')).toEqual('Lot A: alice wins for 12 coins');

            // When
            visible.set(true);
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual('Bid on lot B, sealed: 0 for no bid.');
        });

        test('should let go of the lot for good, the page hidden meanwhile, the time of a step over late', async () => {
            // Given
            await started();
            await closed('12', [3, 0, 7]);
            const late: RevealTimer['running'] = timer.running;

            // When the timer runs before the page told it of the change
            visible.set(false);
            late?.over();
            await fixture.whenStable();
            visible.set(true);
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual('Bid on lot B, sealed: 0 for no bid.');
            expect(text('#last-lot')).toEqual('Lot A: alice wins for 12 coins');
        });

        test('should show the bids and the lot sold at once on a page asking for no motion, the time to read them kept', async () => {
            // Given
            reduced.set(true);
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');

            // When
            await closed('12', [3, 0, 7]);

            // Then
            expect(envelopes()).toEqual(['alice: Bid: 12 coins', 'bob: Bid: 3 coins', 'carol: No bid', 'dave: Bid: 7 coins']);
            expect(text('#last-lot')).toEqual('Lot A: alice wins for 12 coins');
            expect(element().querySelector('.lot-won')).toBeNull();
            expect(element().querySelector('.chip-flight')).toBeNull();
            expect(play.mock.calls).toEqual([[SoundEffect.POKER_CARD_TURN, 0], [SoundEffect.AUCTION_HAMMER, 0], [SoundEffect.CHIPS, 0.35]]);

            // When
            await elapse(HELD.stay);

            // Then
            expect(status()).toEqual('Bid on lot B, sealed: 0 for no bid.');
        });

        test('should reveal the last lot only, several ones closed in one render', async () => {
            // Given a page frozen while two lots were closed
            await started();
            const game: BidPokerGame = session().game() as BidPokerGame;

            // When
            for (const price of [5, 8]) {
                [0, 1, 2, 3].forEach((player: number) => game.commitBid(player));
                [0, 1, 2, 3].forEach((player: number) => game.revealBid(player, player === 1 ? price : 0));
            }
            await fixture.whenStable();

            // Then
            expect(status()).toEqual('The bids on lot B are revealed…');
            expect(text('#last-lot')).toEqual('Lot A: bob wins for 5 coins');
            expect(text('#seat-1')).toContain('295 coins');

            // When
            await elapse(HELD.lead, HELD.opening, HELD.stay);

            // Then
            expect(timer.running).toBeNull();
            expect(text('#last-lot')).toEqual('Lot B: bob wins for 8 coins');
            expect(text('#auction h2')).toEqual('Lot C · from the bank');
        });

        test('should reveal nothing of the history of the room to a page joining it, then the lots it sees', async () => {
            // Given
            await started();
            await closed('12', [3, 0, 7]);
            fixture.destroy();
            expect(timer.running).toBeNull();

            // When Fay joins
            fixture = TestBed.createComponent(BidTableComponent);
            const room: Room<BidPokerPayloads> = hub.room('fay');
            fixture.componentRef.setInput('room', room);
            await fixture.whenStable();
            hub.replay(room);

            // Then
            await until(() => status() === 'Lot B on auction: waiting for alice, bob, carol, dave.');
            expect(timer.running).toBeNull();
            expect(text('#last-lot')).toEqual('Lot A: alice wins for 12 coins');
            expect([element().querySelector('#my-hand'), element().querySelector('#actions')]).toEqual([null, null]);

            // When Alice, gone, is out of time
            await othersBid([1, 0, 0]);
            await eventually(() => expect(of('bob').game()?.committed()).toHaveLength(3));
            hub.time = LATER;
            of('bob').claimTimeout();
            await until(() => timer.running !== null);

            // Then
            expect(status()).toEqual('The bids on lot B are revealed…');
        });

        test('should let go of the lot once a new game starts, the seats of a spectator in their order until the last one was read', async () => {
            // Given Alice watches 4 players
            await table();
            const room: Room<BidPokerPayloads> = hub.room('frank');
            others.set('frank', new BidPokerSession(room, { rules }));
            const players: ReadonlyArray<string> = [...OTHERS, 'frank'];
            players.forEach((name: string, seat: number) => of(name).takeSeat(seat));
            await until(() => session().tableSeats.taken().length === 4);
            const unsold = async (): Promise<void> => {
                await Promise.all(players.map((name: string) => of(name).bid(0)));
                await until(() => timer.running !== null);
            };
            const playing: ReadonlyArray<string> = ['seat-1', 'seat-2', 'seat-3', 'seat-0'];
            const play = async (): Promise<void> => {
                await allReady();
                await until(() => status() === 'Lot A on auction: waiting for bob, carol, dave, frank.');
                await unsold();
                await elapse(HELD.unsold);
                await unsold();
                await elapse(HELD.unsold);
                expect(seatIds()).toEqual(playing);
                await unsold();
            };

            // When nobody buys a lot
            await play();

            // Then
            expect(session().over()).toBe(true);
            expect(seatIds()).toEqual(playing);
            expect(text('#result')).toEqual('');

            // When
            await elapse(HELD.unsold);

            // Then the first free seat comes at the bottom, the one it may take
            expect(seatIds()).toEqual([5, 6, 7, 0, 1, 2, 3, 4].map((index: number) => `seat-${ index }`));
            expect(text('#result .badge-draw')).toEqual('No winner, 4 pigs: bob, carol, dave, frank');

            // When Bob plays again before the last lot of the next game was read
            of('bob').rematch();
            await until(() => session().tableSeats.taken().length === 4 && !session().over());
            await play();
            of('bob').rematch();

            // Then
            await until(() => status() === 'Waiting for bob, carol, dave, frank to be ready.');
            expect(timer.running).toBeNull();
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

        test('should hurry the local player, then claim the time over, the local player late too', async () => {
            // Given
            await started();
            await othersBid([5]);

            // When
            await elapse(LIGHT.catalogueTime + LIGHT.bidTime - 4);

            // Then
            expect(status()).toEqual('Hurry: your time runs out!');
            expect(text('#bid-clock')).toEqual('0:04');

            // When
            hub.time = LATER;
            await elapse(4);

            // Then the local player, absent, bids again when it likes
            await until(() => history().length === 2);
            expect(history()).toEqual(['Lot A: bob wins for 5 coins (bids: bob 5)', 'alice, carol, dave: no bid in time']);
            expect(status()).toEqual('Bid on lot B, sealed: 0 for no bid.');
            expect(text('#seat-0')).toContain('Skipped');
        });

        test('should claim nothing on a late tick of the clock of a phase closed', async () => {
            // Given the clock of lot A
            await started();
            const clock: PhaseClock = TestHelper.cast<{ clock: PhaseClock }>(fixture.componentInstance).clock;
            const clockOfLotA: string = clock.roundKey();
            await noBid();
            await othersBid([0, 0, 0]);
            await until(() => status() === 'Bid on lot B, sealed: 0 for no bid.');

            // When it ticks once lot B is auctioned, before its effect stops it
            clock.timeOut(clockOfLotA);

            // Then
            expect(hub.types()).not.toContain(BPGameSessionType.TIMEOUT);
        });

        test('should close the discards once their time is over, the local player late too', async () => {
            // Given
            hub.time = 0;
            await started();
            await dealt();

            // When
            hub.time = LATER;
            await elapse(LIGHT.discardTime);

            // Then the players late keep their cards
            await until(() => session().over());
            expect(history()[0]).toEqual('Change session 1: no card discarded');
            expect(history()[1]).toEqual('alice, bob, carol: no discard in time');
        });

        test('should claim again a little later, its claim too early on the time of the chain', async () => {
            // Given
            await started();
            await click('No bid');

            // When the time of the chain stands still
            await elapse(LIGHT.catalogueTime + LIGHT.bidTime);

            // Then
            await until(() => session().voidedClaims() === 1);
            expect(text('#bid-clock')).toEqual('0:05');

            // When
            hub.time = LATER;
            await elapse(5);

            // Then
            await until(() => status() === 'Bid on lot B, sealed: 0 for no bid.');
        });

        test('should wait longer for a player away', async () => {
            // Given
            await started();

            // When
            hub.leave(rooms.get('dave') as Room<BidPokerPayloads>);

            // Then the local player to bid reads its own prompt, then the player away
            await until(() => session().awayPlayers().length === 1);
            expect(status()).toEqual('Bid on lot A, sealed: 0 for no bid.');
            await click('No bid');
            await until(() => status() === 'Waiting for dave to come back…');
            expect(text('#bid-clock')).toMatch(/\d:\d\d/);
        });
    });
});
