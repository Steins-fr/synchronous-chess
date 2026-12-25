import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ChatMessengerType } from '@app/modules/chat-page/components/chat/chat.component';
import { SeededRandom } from '@app/modules/commit-reveal/classes/seeded-random';
import { ChipFlight, ChipFlightsComponent } from '@app/modules/game-table/components/chip-flights/chip-flights.component';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { ChatPreferencesService } from '@app/services/chat-preferences/chat-preferences.service';
import { OffensiveWordsService } from '@app/services/offensive-words/offensive-words.service';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { getReady } from '@testing/match-start';
import { OffensiveWordsMock } from '@testing/offensive-words.mock';
import { RevealTimer, revealTimer } from '@testing/reveal-timer';
import { RoomHub } from '@testing/room-hub';
import { TestHelper } from '@testing/test.helper';
import { choiceFieldOption, stakeFieldInput, textFieldInput } from '@testing/text-field.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, MockInstance, test, vi } from 'vitest';
import { ThreeTaboosPayloads } from '../../classes/game-sessions/three-taboos-messages';
import { ComposedCard, ThreeTaboosSession } from '../../classes/game-sessions/three-taboos-session';
import { Trunk } from '../../classes/rules/attack';
import { Taboo, TabooKind, TrunkChoice } from '../../classes/rules/taboo';
import { ThreeTaboosPhase } from '../../classes/rules/three-taboos-game-state';
import { THREE_TABOOS_RULES, ThreeTaboosRules } from '../../classes/rules/three-taboos-rules';
import { TABOO_REVEAL, TabooReveal } from '../../helpers/turn-view';
import { ChatNotice } from '../taboo-notice/taboo-notice.component';
import { THREE_TABOOS_SESSION_OPTIONS, ThreeTaboosTableComponent } from './three-taboos-table.component';

/** An attack each by default, whose card is read at once: the specs play a match to its end quickly */
const LIGHT: ThreeTaboosRules = { ...THREE_TABOOS_RULES, attackCounts: [1, 2], defaultAttacks: 1, readTime: 0 };
/** Three different times, to tell the stages apart */
const REVEAL: TabooReveal = { suspense: 41, opened: 42, settled: 43 };

const TAKE_OVER: Taboo = { kind: TabooKind.TAKE_OVER, param: 20 };
const CLOSE: Taboo = { kind: TabooKind.CLOSE, param: null };
const WORD: Taboo = { kind: TabooKind.WORD, param: 'gold' };
const CARD: ComposedCard = { taboos: [TAKE_OVER, CLOSE, WORD], truth: null, left: 60 };
/** The words of the taboos of the card */
const CARD_TEXTS: ReadonlyArray<string> = ['Take more than 20 million at once', 'Close a trunk', 'Write the word “gold”'];

const YOUR_ATTACK: string = 'Your attack: take what you can, and mind the taboos.';
const COMPOSE: string = 'You defend: compose your card.';

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('ThreeTaboosTableComponent', { timeout: 30_000 }, () => {
    let hub: RoomHub<ThreeTaboosPayloads>;
    let fixture: ComponentFixture<ThreeTaboosTableComponent>;
    let others: Map<string, ThreeTaboosSession>;
    let rooms: Map<string, Room<ThreeTaboosPayloads>>;
    let written: number;

    const element = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string, root: ParentNode = element()): string => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const status = (): string => text('output');
    const seat = (place: 'top' | 'bottom'): HTMLElement => element().querySelector(`#seat-${ place }`) as HTMLElement;
    const button = (label: string, root: ParentNode = element()): HTMLButtonElement | undefined =>
        [...root.querySelectorAll('button')].find((candidate: HTMLButtonElement) => (candidate.getAttribute('aria-label') ?? candidate.textContent.trim()) === label);
    /** A button acting on nothing for now, which keeps the focus */
    const isDisabled = (label: string): boolean => button(label)?.getAttribute('aria-disabled') === 'true';
    const of = (name: string): ThreeTaboosSession => others.get(name) as ThreeTaboosSession;
    const session = (): ThreeTaboosSession => TestHelper.cast<{ session(): ThreeTaboosSession }>(fixture.componentInstance).session();
    const phase = (): ThreeTaboosPhase | undefined => session().game()?.phase();
    const inMatch = (): boolean => TestHelper.cast<{ inMatch(): boolean }>(fixture.componentInstance).inMatch();
    const history = (): ReadonlyArray<string> => fixture.componentInstance.history().map(translated);
    const notice = (): Readonly<ChatNotice> | null => fixture.componentInstance.notice();
    /** What a seat shows: its player, its part in the attack, its money and its outs */
    const seatOf = (place: 'top' | 'bottom'): ReadonlyArray<string | null> => [
        text('span.min-w-0', seat(place)), text('.role', seat(place)) || null, text('.money', seat(place)) || null,
        seat(place).querySelector('.outs')?.getAttribute('aria-label') ?? null,
    ];
    const gainOf = (place: 'top' | 'bottom'): string => text('.gain', seat(place));
    const saidBy = (place: 'top' | 'bottom'): string => text('.said', seat(place));
    /** What each trunk holds, as the local player knows it */
    const trunks = (): ReadonlyArray<string> => [...element().querySelectorAll('#trunks .holds')].map((held: Element) => (held.textContent as string).trim());
    /** What was stamped on each taboo of the card, once the envelope is open */
    const stamps = (): ReadonlyArray<string> => [...element().querySelectorAll('#card app-taboo-card')].map((card: Element) => text('.stamp', card));
    const has = (selector: string): boolean => element().querySelector(selector) !== null;
    const flights = (): ChipFlightsComponent => fixture.debugElement.query(By.directive(ChipFlightsComponent)).componentInstance;
    /** The piles of banknotes launched so far, in millions */
    const flown = (launch: MockInstance<ChipFlightsComponent['launch']>): ReadonlyArray<number> => launch.mock.calls.flatMap(([piles]) => piles.map(({ amount }: ChipFlight) => amount));
    const cards = (): number => element().querySelectorAll('#card app-taboo-card').length;
    const slip = (): string => text('.slip .sr-only');

    async function until(check: () => boolean): Promise<void> {
        await eventually(async () => {
            await fixture.whenStable();
            expect(check(), `status: ${ status() } | phase: ${ phase() } | awaited: ${ session().awaited() } | held: ${ hub.held.map(({ from, type }) => `${ from } ${ type }`) }`).toBe(true);
        });
        // The table shows what the check read
        await fixture.whenStable();
    }

    async function click(label: string, root?: ParentNode): Promise<void> {
        (button(label, root) as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    /** A participant writes in the chat of the room */
    function write(from: string, sentence: string): void {
        hub.send({ from, type: ChatMessengerType.CHAT_MESSAGE, payload: { id: `m${ written++ }`, text: sentence, at: 0 } });
    }

    /** The table of Alice in the room, Bob and Eve on their pages */
    async function table(rules: ThreeTaboosRules = LIGHT): Promise<void> {
        TestBed.configureTestingModule({
            providers: [
                { provide: THREE_TABOOS_SESSION_OPTIONS, useValue: { rules } }, { provide: TABOO_REVEAL, useValue: REVEAL },
                MatchLeaveWarning,
            ],
        });
        fixture = TestBed.createComponent(ThreeTaboosTableComponent);
        const room: Room<ThreeTaboosPayloads> = hub.room('alice');
        rooms.set('alice', room);
        fixture.componentRef.setInput('room', room);
        ['bob', 'eve'].forEach((name: string) => {
            const other: Room<ThreeTaboosPayloads> = hub.room(name);
            rooms.set(name, other);
            others.set(name, new ThreeTaboosSession(other, { rules }));
        });
        await fixture.whenStable();
    }

    /** Both players get ready, once every page shows the same table: the match starts */
    async function allReady(): Promise<void> {
        const sessions: ReadonlyArray<ThreeTaboosSession> = [session(), ...others.values()];
        await eventually(() => sessions.forEach((page: ThreeTaboosSession) =>
            expect([page.started(), page.pastGames().length, page.players()]).toEqual([false, session().pastGames().length, session().players()])));
        getReady(sessions);
        await until(() => session().game() !== null);
    }

    /** Alice in the first seat, the attacker of the first turn, Bob in the other one */
    async function started(rules?: ThreeTaboosRules): Promise<void> {
        await table(rules);
        await click('Sit here', seat('bottom'));
        of('bob').takeSeat(1);
        await until(() => session().players().length === 2);
        await allReady();
    }

    /** Bob in the first seat, Eve in the other one: Alice watches */
    async function watched(rules?: ThreeTaboosRules): Promise<void> {
        await table(rules);
        of('bob').takeSeat(0);
        of('eve').takeSeat(1);
        await until(() => session().players().length === 2);
        await allReady();
    }

    /** A player gives its card on its page: the attack is on */
    async function carded(name: string, card: Partial<ComposedCard> = {}): Promise<void> {
        await eventually(() => expect(of(name).canCompose()).toBe(true));
        await of(name).compose({ ...CARD, ...card });
        await until(() => phase() === ThreeTaboosPhase.ATTACK && !status().startsWith('The attack is over'));
    }

    /** Alice finishes her attack through the table */
    async function finished(): Promise<void> {
        await click('Finish');
        await until(() => !isDisabled('End my attack'));
        await click('End my attack');
        await until(() => phase() !== ThreeTaboosPhase.ATTACK && phase() !== ThreeTaboosPhase.REVEALING);
    }

    /** Another player finishes its attack on its page */
    async function finishedBy(name: string): Promise<void> {
        await eventually(() => expect(of(name).canAttack()).toBe(true));
        of(name).finish();
        await until(() => phase() !== ThreeTaboosPhase.ATTACK && phase() !== ThreeTaboosPhase.REVEALING);
    }

    /** Alice seals the card her composer starts from, a bluff */
    async function sealed(): Promise<void> {
        await until(() => status() === COMPOSE);
        await click('None, a bluff');
        await click('Seal the card');
        await until(() => phase() === ThreeTaboosPhase.ATTACK);
    }

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        hub = new RoomHub<ThreeTaboosPayloads>();
        others = new Map();
        rooms = new Map();
        written = 0;
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        // The player of the first seat attacks first
        vi.spyOn(SeededRandom.prototype, 'below').mockResolvedValue(0);
    });

    afterEach(() => {
        fixture.destroy();
        others.forEach((other: ThreeTaboosSession) => other.destroy());
        vi.restoreAllMocks();
    });

    test('should show the two seats before the match, and start it once both players are ready, with the settings the first one picked', async () => {
        // Given
        await table();

        // Then the first seat at the bottom for a spectator, the only one offered
        expect(status()).toEqual('0 players seated: the match needs two players.');
        expect([seatOf('top'), seatOf('bottom')]).toEqual([['Free seat', null, null, null], ['Free seat', null, null, null]]);
        expect(button('Sit here', seat('top'))).toBeUndefined();
        expect(['#vault', '#turn', '#clock'].map((selector: string) => element().querySelector(selector))).toEqual([null, null, null]);
        expect([history(), notice(), inMatch()]).toEqual([[], null, false]);

        // When
        await click('Sit here', seat('bottom'));

        // Then
        await until(() => status() === '1 player seated: the match needs two players.');
        expect(button('Leave', seat('bottom'))).toBeDefined();

        // When
        of('bob').takeSeat(1);
        await until(() => status() === 'Pick the settings, then click Ready.');
        choiceFieldOption(element(), 'Attacks of each player', '2 attacks').click();
        choiceFieldOption(element(), 'Time of an attack', '1 min').click();

        // Then every page shows them
        await until(() => ['bob', 'eve'].every((name: string) => JSON.stringify(of(name).matchStart.setup()) === JSON.stringify({ attacks: 2, attackTime: 60 })));

        // When
        of('bob').matchStart.toggle();
        await until(() => seat('top').querySelector('.ready') !== null);
        hub.hold('bob');
        element().querySelector<HTMLButtonElement>('#ready')?.click();

        // Then the draw waits for Bob
        await until(() => status() === 'The match starts: waiting for bob.');
        expect(element().querySelector('#vault')).toBeNull();
        hub.release();
        await until(() => status() === 'bob composes a card…');
        expect([text('#turn'), text('#terms')]).toEqual(['Attack 1 of 4', '2 attacks each · 1 min per attack']);
        expect([seatOf('bottom'), seatOf('top')]).toEqual([['alice', 'Attacks', '100 million', '0 outs of 2'], ['bob', 'Defends', '100 million', '0 outs of 2']]);
        expect(text('#vault-name')).toEqual('Vault of bob');
        // The places of the three taboos, the envelope hidden
        expect([cards(), element().querySelectorAll('#card li').length, element().querySelector('app-taboo-envelope')?.closest('.invisible')]).toEqual([0, 3, expect.anything()]);
        expect([element().querySelector('#setup'), inMatch()]).toEqual([null, true]);
        expect(text('#clock')).toEqual('2:00');
    });

    test('should follow the settings of the first player seated, the local player seated second', async () => {
        // Given
        await table();
        of('bob').takeSeat(0);
        await until(() => session().players().length === 1);
        await click('Sit here', seat('bottom'));

        // Then
        await until(() => status() === 'bob picks the settings: click Ready if they suit you.');
        expect(choiceFieldOption(element(), 'Attacks of each player', '2 attacks').disabled).toBe(true);

        // When
        await click('Leave', seat('bottom'));

        // Then
        await until(() => session().tableSeats.mySeat() === null);
    });

    describe('the attack of the local player', () => {
        test('should open the trunks of the defender, take its money, then finish', async () => {
            // Given
            await started();
            await carded('bob');

            // Then its card shows, its secrets hidden
            expect(status()).toEqual(YOUR_ATTACK);
            expect([cards(), stamps(), slip()]).toEqual([3, ['', '', ''], '']);
            expect(trunks()).toEqual(['?', '?']);
            expect(element().textContent).not.toContain('only you see it');
            expect(text('#last')).toEqual('Attack 1: bob defends with this card');
            expect(notice()?.taboos.map((taboo) => translated(taboo.text))).toEqual(CARD_TEXTS);
            expect(text('#clock')).toEqual('2:00');

            // When a trunk opens, the page of Bob holding its split
            hub.hold('bob');
            await click('Open the left trunk');

            // Then
            await until(() => status() === 'bob unlocks the trunks…');
            expect([isDisabled('Open the left trunk'), has('#trunks .forced')]).toEqual([true, true]);
            // The time of the attack stands still
            expect(text('#clock')).toEqual('2:00');
            expect(notice()).not.toBeNull();

            // When
            hub.release();
            await until(() => status() === YOUR_ATTACK);

            // Then
            expect(trunks()).toEqual(['60 million', '40 million']);

            // When
            await click('+10', element().querySelector('#take-form') as Element);
            await click('Take');
            await until(() => trunks()[0] === '50 million');

            // Then
            expect(text('#last')).toEqual('alice takes 10 million from the left trunk');
            expect([seatOf('bottom')[2], seatOf('top')[2]]).toEqual(['110 million', '90 million']);

            // When a taboo is broken, which may be the true one
            await click('Close the left trunk');
            await until(() => button('Open the left trunk') !== undefined);

            // Then no page tells more
            expect(text('#broken')).toEqual('Taboo 2: Broken, no alarm');
            expect(element().querySelectorAll('#card app-taboo-card')[1].textContent).toContain('Broken, no alarm');
            expect(status()).toEqual(YOUR_ATTACK);

            // When
            await finished();

            // Then the next turn is the one of Alice
            await until(() => status() === COMPOSE);
            expect(text('#turn')).toEqual('Attack 2 of 2');
            expect([seatOf('bottom'), seatOf('top')]).toEqual([['alice', 'Defends', '110 million', '0 outs of 2'], ['bob', 'Attacks', '90 million', '0 outs of 2']]);
            expect(history()).toEqual([
                'alice breaks no true taboo and leaves with 10 million', 'No taboo was true: a bluff',
                'alice finishes the attack', 'alice closes the left trunk', 'alice takes 10 million from the left trunk',
                'The trunks of bob held 60 million on the left, 40 million on the right', 'alice opens the left trunk',
                'Attack 1: bob defends with this card', ...CARD_TEXTS,
            ]);
        });

        test('should wait for the card to be read', async () => {
            // Given
            await started({ ...LIGHT, readTime: 5 });
            await carded('bob');

            // Then
            expect([status(), text('#clock')]).toEqual(['Read the card: the attack opens in a moment…', '0:05']);
            expect([isDisabled('Open the left trunk'), isDisabled('Finish')]).toEqual([true, true]);

            // When the time of the chain passes, told by any message
            hub.time += 5000;
            write('eve', 'hello');

            // Then
            await until(() => status() === YOUR_ATTACK);
            expect([isDisabled('Open the left trunk'), text('#clock')]).toEqual([false, '2:00']);
        });

        test('should tell the reveal of a page slow to open its envelope', async () => {
            // Given
            await started();
            await carded('bob');

            // When
            hub.hold('bob');
            await click('Finish');
            await until(() => !isDisabled('End my attack'));
            await click('End my attack');

            // Then
            await until(() => status() === 'The envelope of bob opens…');
            expect(notice()).toBeNull();
            // The clock of the chain stands still in the hub, not the one of the page
            expect(text('#clock')).toMatch(/^0:1[345]$/);
            hub.release();
            await until(() => status() === COMPOSE);
        });

        test('should end with its time, claimed by the page: the next card of the local player holds two taboos', async () => {
            // Given
            await started();
            await carded('bob');

            // When its last seconds come
            hub.time += 115_000;
            write('eve', 'hurry');

            // Then
            await until(() => element().querySelector('#clock.clock-low') !== null);
            expect(status()).toEqual(YOUR_ATTACK);
            expect(text('#hurry')).toEqual('10 seconds left');

            // When
            hub.time += 7000;
            write('eve', 'over');

            // Then
            await until(() => status() === COMPOSE);
            expect(history()).toContain('The time of alice runs out');
            expect(text('#reduced')).toEqual('Your last attack ran out of time: this card holds 2 taboos only.');
            expect(element().querySelectorAll('.slot')).toHaveLength(2);
            expect(text('#hurry')).toEqual('');
        });
    });

    test('should tell the pages waiting for a card that it lost a taboo to the time', async () => {
        // Given Bob attacking Eve
        await watched();
        await carded('eve');
        expect(has('.cut')).toBe(false);

        // When its time runs out
        hub.time += 125_000;
        write('alice', 'over');

        // Then its own card has 2 places, the third one cut
        await until(() => status() === 'bob composes a card…');
        expect([element().querySelectorAll('#card li').length, has('.cut')]).toEqual([3, true]);

        // When it gives its card
        await carded('bob', { taboos: [TAKE_OVER, CLOSE] });

        // Then
        expect([cards(), has('.cut')]).toEqual([2, false]);
    });

    describe('the defense of the local player', () => {
        /** Bob attacks Alice, her card sealed through the composer */
        async function defended(): Promise<void> {
            await started();
            await carded('bob');
            await finished();
            await sealed();
        }

        test('should seal the card of the composer, its secrets shown to its player only', async () => {
            // Given
            await started();
            await carded('bob');
            await finished();
            await until(() => status() === COMPOSE);
            expect(element().querySelector('#card')).toBeNull();

            // When its message is on its way
            hub.hold('alice');
            await click('Taboo 2 is true');
            await click('Seal the card');

            // Then the composer gives way to the places of the card
            await until(() => status() === 'Your card is on its way…');
            expect([element().querySelector('#composer'), element().querySelectorAll('#card li').length]).toEqual([null, 3]);

            // When
            hub.release();
            await until(() => status() === 'bob is at your trunks: make them slip.');

            // Then
            expect(element().querySelectorAll('#card app-taboo-card')[1].textContent).toContain('True, only you see it');
            expect(trunks()).toEqual(['50 million', '50 million']);
            expect(text('#trunks')).toContain('Only you see it');
            expect(button('Open the left trunk')).toBeUndefined();
            expect(text('#actions')).toContain('all you have left is the chat.');

            // When
            const talk = vi.fn();
            fixture.componentInstance.talk.subscribe(talk);
            await click('Make them talk');

            // Then
            expect(talk).toHaveBeenCalledOnce();
        });

        test('should tell the page lost the secrets of the card, in another tab', async () => {
            // Given
            await defended();

            // When the page of Alice opens again without its storage
            sessionStorage.clear();
            hub.close(rooms.get('alice') as Room<ThreeTaboosPayloads>);
            const room: Room<ThreeTaboosPayloads> = hub.room('alice');
            fixture.componentRef.setInput('room', room);
            await fixture.whenStable();
            hub.replay(room);

            // Then
            await until(() => status() === 'This page lost the secrets of your card: it can not reveal them.');
            expect(trunks()).toEqual(['?', '?']);
        });

        test('should go on with the time of the card on a page reloaded', async () => {
            // Given a minute of the card gone, on the clock of the chain
            hub.time = Date.now() - 60_000;
            await started();
            await carded('bob');
            await finished();
            await until(() => status() === COMPOSE);

            // When
            hub.close(rooms.get('alice') as Room<ThreeTaboosPayloads>);
            const room: Room<ThreeTaboosPayloads> = hub.room('alice');
            fixture.componentRef.setInput('room', room);
            await fixture.whenStable();
            hub.replay(room);

            // Then
            await until(() => status() === COMPOSE);
            // Some seconds more or less: the clock of the system may be set meanwhile
            expect(text('#clock')).toMatch(/^(1:0\d|0:5\d)$/);
        });

        test('should seal the card by itself once its time is about to run out', async () => {
            // Given a card composed in 3 seconds
            await started({ ...LIGHT, composeTime: 3 });
            await carded('bob');

            // When
            await finished();

            // Then
            await until(() => phase() === ThreeTaboosPhase.ATTACK && status() === 'bob is at your trunks: make them slip.');
            expect(cards()).toEqual(3);
        });

        test('should refuse a word the chat would hide, whatever the setting of the chat', async () => {
            // Given
            await started();
            await carded('bob');
            await finished();
            await until(() => status() === COMPOSE);
            await click('Words');
            await click('A word');

            // When
            const input: HTMLInputElement = textFieldInput(element(), 'Forbidden word');
            input.value = 'fuck';
            input.dispatchEvent(new Event('input'));
            await click('None, a bluff');
            await click('Seal the card');

            // Then
            expect(text('mat-error')).toEqual('The chat hides this word: pick another one');
            expect(phase()).toEqual(ThreeTaboosPhase.COMPOSING);
        });
    });

    describe('a turn settled', () => {
        test('should hold the table while the envelope opens, then the money moves', async () => {
            // Given
            const timer: RevealTimer = revealTimer(Object.values(REVEAL), () => fixture.whenStable());
            await started();
            await carded('bob', { truth: 0 });
            await click('Open the left trunk');
            await until(() => trunks()[0] === '60 million');
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            const launch = vi.spyOn(flights(), 'launch');

            // When Alice breaks the true taboo
            const amount: HTMLInputElement = stakeFieldInput(element(), 'Take (millions)');
            amount.value = '30';
            amount.dispatchEvent(new Event('input'));
            await click('Take');
            await until(() => timer.running !== null);

            // Then nothing tells it yet: neither the seats, the history nor the next turn
            expect(status()).toEqual('The attack is over: the envelope opens…');
            expect([stamps(), slip(), trunks()]).toEqual([['', '', ''], '', ['30 million', '40 million']]);
            expect([seatOf('bottom'), gainOf('bottom')]).toEqual([['alice', 'Attacks', '130 million', '0 outs of 2'], '']);
            expect(text('#last')).toEqual('alice takes 30 million from the left trunk');
            expect(['#composer', '#take-form', '#clock'].map((selector: string) => element().querySelector(selector))).toEqual([null, null, null]);
            expect(notice()).toBeNull();
            expect([has('app-vault-alarm.tense'), has('.stamped'), has('app-vault-doors.shutting')]).toEqual([true, false, false]);
            expect(flown(launch)).toEqual([20, 10]);

            // When
            await timer.elapse(REVEAL.suspense);

            // Then the envelope tells the true taboo, the take breaking it goes back
            expect([stamps(), slip(), trunks()]).toEqual([['True', 'False', 'False'], 'Taboo 1 was true', ['60 million', '40 million']]);
            expect([seatOf('bottom')[2], gainOf('bottom')]).toEqual(['100 million', '']);
            expect(flown(launch)).toEqual([20, 10, 20, 10]);

            // When
            await timer.elapse(REVEAL.opened);

            // Then the fine is paid
            expect([seatOf('bottom'), gainOf('bottom')]).toEqual([['alice', 'Attacks', '0 million', '1 out of 2'], '−100 million']);
            expect([seatOf('top'), gainOf('top')]).toEqual([['bob', 'Defends', '200 million', '0 outs of 2'], '+100 million']);
            expect(text('#last')).toEqual('Out! alice breaks the true taboo and pays 100 million to bob');
            // Its player stamped out, the doors shutting on the turn
            expect([text('.stamped'), has('#vault.shaken'), has('app-vault-doors.shutting')]).toEqual(['Outalice', true, true]);
            expect(flown(launch)).toEqual([20, 10, 20, 10, 20, 20, 20, 20, 20]);

            // When
            await timer.elapse(REVEAL.settled);

            // Then the next turn shows
            expect(status()).toEqual(COMPOSE);
            expect([has('.stamped'), has('#vault.shaken'), has('app-vault-doors.shutting')]).toEqual([false, false, false]);
            expect(play.mock.calls.map(([effect]) => effect)).toEqual([
                SoundEffect.BANKNOTES, SoundEffect.TABOO_DOUBT, SoundEffect.BANKNOTES, SoundEffect.TABOO_UNSEALED, SoundEffect.AUCTION_HAMMER,
                SoundEffect.BANKNOTES, SoundEffect.TABOO_ALARM, SoundEffect.VAULT_DOOR, SoundEffect.CHESS_TURN_START,
            ]);
            expect(gainOf('bottom')).toEqual('');
        });

        test('should tell a card missed at once, no envelope to open', async () => {
            // Given
            const timer: RevealTimer = revealTimer(Object.values(REVEAL), () => fixture.whenStable());
            await started();

            // When Bob gives no card in time
            hub.time += (LIGHT.composeTime + LIGHT.awayTime) * 1000;
            of('eve').claimTimeout();
            session().claimTimeout();
            await until(() => timer.running !== null);

            // Then
            expect(status()).toEqual('The time is over: bob gave no card…');
            expect([cards(), element().querySelector('app-taboo-envelope')?.closest('.invisible')]).toEqual([0, expect.anything()]);
            await timer.elapse(REVEAL.suspense);
            expect(text('#last')).toEqual('Out! bob gives no card in time and pays 100 million to alice');
            expect(gainOf('bottom')).toEqual('+100 million');
            await timer.elapse(REVEAL.settled);
            expect(status()).toEqual(COMPOSE);
        });

        test('should fly no money to a player who left its seat, the match over on its page', async () => {
            // Given the last turn of the match, Bob its attacker
            const timer: RevealTimer = revealTimer(Object.values(REVEAL), () => fixture.whenStable());
            await started();
            await carded('bob');
            await click('Finish');
            await until(() => !isDisabled('End my attack'));
            await click('End my attack');
            await until(() => timer.running !== null);
            await timer.elapse(REVEAL.suspense);
            await timer.elapse(REVEAL.opened);
            await timer.elapse(REVEAL.settled);
            await sealed();
            await eventually(() => expect(of('bob').canAttack()).toBe(true));
            of('bob').openTrunk(Trunk.LEFT);
            await eventually(() => expect(of('bob').canAttack()).toBe(true));
            const launch = vi.spyOn(flights(), 'launch');
            hub.hold('alice');
            of('bob').finish();
            await until(() => session().game()?.phase() === ThreeTaboosPhase.REVEALING);

            // When the reveal never comes: Bob wins the match, and leaves its seat before Alice reads it
            hub.time += (LIGHT.revealTime + LIGHT.awayTime) * 1000;
            of('eve').claimTimeout();
            of('bob').claimTimeout();
            await until(() => timer.running !== null);
            of('bob').leaveSeat();
            await until(() => seatOf('top')[0] === 'Free seat');
            await timer.elapse(REVEAL.suspense);
            await timer.elapse(REVEAL.opened);

            // Then
            expect(text('.stamped .name')).toEqual('alice');
            expect(flown(launch)).toEqual([]);
        });
    });

    test('should end the match after its attacks, its last turn on the table, then clear it for another one', async () => {
        // Given Alice took 10 million
        await started();
        await carded('bob');
        await click('Open the left trunk');
        await until(() => trunks()[0] === '60 million');
        await click('+10', element().querySelector('#take-form') as Element);
        await click('Take');
        await until(() => trunks()[0] === '50 million');
        await finished();
        await sealed();

        // When
        await finishedBy('bob');

        // Then
        await until(() => status() === 'The match is over.');
        expect(text('#result')).toEqual('alice wins, 110 million to 90 million');
        expect([has('#result .badge-win'), has('app-vault-doors .gold')]).toEqual([true, true]);
        expect(slip()).toEqual('No taboo was true: a bluff');
        expect(text('#turn')).toEqual('Attack 2 of 2');
        expect([seatOf('bottom'), seatOf('top')]).toEqual([['alice', null, '110 million', '0 outs of 2'], ['bob', null, '90 million', '0 outs of 2']]);
        expect([inMatch(), notice()]).toEqual([false, null]);

        // When Bob gives his seat to Eve
        of('bob').leaveSeat();
        await until(() => seatOf('top')[0] === 'Free seat');
        of('eve').takeSeat(1);
        await until(() => seatOf('top')[0] === 'eve');

        // Then she played no attack of the match
        expect(seatOf('top')).toEqual(['eve', null, null, null]);

        // When
        await click('Play again');

        // Then
        await until(() => status() === 'Pick the settings, then click Ready.');
        expect([element().querySelector('#vault'), history()]).toEqual([null, []]);
        expect(fixture.componentInstance.pastResults().map(pastLine)).toEqual(['Match 1: alice wins, 110 million to 90 million']);
    });

    test('should end the match with the second out of a player, all its money lost', async () => {
        // Given Alice out once
        await started({ ...LIGHT, defaultAttacks: 2 });
        await carded('bob', { truth: 1 });
        await click('Open the left trunk');
        await until(() => trunks()[0] === '60 million');
        await click('Close the left trunk');
        await until(() => status() === COMPOSE);
        expect(seatOf('bottom')).toEqual(['alice', 'Defends', '0 million', '1 out of 2']);

        // Then the bundles of Bob hold twice more, he holds all of the money
        await sealed();
        await finishedBy('bob');
        await carded('bob', { taboos: [{ kind: TabooKind.OPEN, param: TrunkChoice.ANY }, CLOSE, WORD], truth: 0, left: 200 });
        expect(TestHelper.cast<{ bundle(): number }>(fixture.componentInstance).bundle()).toEqual(20);

        // When
        await click('Open the left trunk');

        // Then
        await until(() => status() === 'The match is over.');
        expect(text('#result')).toEqual('bob wins: alice is out twice');
        expect([has('#result .badge-loss'), has('app-vault-doors .gold')]).toEqual([true, false]);
        expect(seatOf('bottom')).toEqual(['alice', null, '0 million', '2 outs of 2']);
    });

    test('should tell the sudden death of two players tied', async () => {
        // Given
        await started();
        await carded('bob');
        await finished();
        await sealed();

        // When
        await finishedBy('bob');

        // Then
        await until(() => status() === 'bob composes a card…');
        expect(text('#turn')).toEqual('Sudden death');
        expect(text('app-vault-doors .band')).toEqual('Sudden death');
    });

    test('should celebrate no match over before the page was reloaded', async () => {
        // Given
        await started();
        await carded('bob');
        await click('Open the left trunk');
        await until(() => trunks()[0] === '60 million');
        await click('All');
        await click('Take');
        await until(() => trunks()[0] === '0 million');
        await finished();
        await sealed();
        await finishedBy('bob');
        await until(() => status() === 'The match is over.');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        hub.close(rooms.get('alice') as Room<ThreeTaboosPayloads>);
        const room: Room<ThreeTaboosPayloads> = hub.room('alice');
        fixture.componentRef.setInput('room', room);
        await fixture.whenStable();
        hub.replay(room);

        // Then
        await until(() => status() === 'The match is over.');
        expect([has('#result .badge-win'), has('app-vault-doors .gold')]).toEqual([true, false]);
        expect(play).not.toHaveBeenCalled();
    });

    test('should hear a page hidden, without the money flying over it', async () => {
        // Given
        const visible = signal<boolean>(true);
        TestBed.overrideProvider(PageVisibilityService, { useValue: { visible } });
        await started();
        await carded('bob');
        await click('Open the left trunk');
        await until(() => trunks()[0] === '60 million');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const launch = vi.spyOn(flights(), 'launch');

        // When
        visible.set(false);
        session().takeFrom(Trunk.LEFT, 10);
        await until(() => trunks()[0] === '50 million');

        // Then
        expect(play.mock.calls).toEqual([[SoundEffect.BANKNOTES, 0]]);
        expect(launch).not.toHaveBeenCalled();
    });

    test('should tell a spectator the attack of the players', async () => {
        // Given
        await watched();
        expect(status()).toEqual('eve composes a card…');

        // When
        await carded('eve');

        // Then
        expect(status()).toEqual('bob robs eve…');
        expect([element().querySelector('#take-form'), button('Make them talk'), element().querySelector('#actions.hidden')]).toEqual([null, undefined, expect.anything()]);
        expect(notice()?.taboos).toHaveLength(3);

        // When Bob breaks the word of the card, a dummy
        write('bob', 'All your gold');

        // Then
        await until(() => element().querySelectorAll('#card app-taboo-card')[2].textContent.includes('Broken, no alarm'));
        expect(saidBy('bottom')).toEqual('All your gold');

        // When
        of('bob').openTrunk(Trunk.RIGHT);
        await until(() => trunks()[1] === '40 million');
        await eventually(() => expect(of('bob').canAttack()).toBe(true));
        of('bob').takeFrom(Trunk.RIGHT, 5);
        await until(() => trunks()[1] === '35 million');
        await finishedBy('bob');
        await carded('bob');
        await finishedBy('eve');

        // Then a spectator reads the result as a win
        await until(() => status() === 'The match is over.');
        expect(text('#result')).toEqual('bob wins, 105 million to 95 million');
        expect(element().querySelector('#result .badge-win')).not.toBeNull();
        expect([button('Play again'), element().querySelector('#actions.hidden')]).toEqual([undefined, null]);
    });

    describe('what the players say', () => {
        test('should show the last message of each player, its offensive words masked as in the chat', async () => {
            // Given
            await started();
            await carded('bob', { taboos: [TAKE_OVER, CLOSE, { kind: TabooKind.WORD, param: 'fuck' }] });

            // When
            write('bob', 'oh fuck');

            // Then
            await until(() => saidBy('top') === 'oh f***');
            expect(text('#card li:last-child')).toContain('Write the word “f***”');

            // When
            TestBed.inject(ChatPreferencesService).hideOffensiveWords.set(false);
            await fixture.whenStable();

            // Then
            expect(saidBy('top')).toEqual('oh fuck');
            expect(text('#card li:last-child')).toContain('Write the word “fuck”');

            // When the messages of Bob are hidden in the chat
            fixture.componentRef.setInput('hiddenAuthors', new Set(['bob']));
            await fixture.whenStable();

            // Then
            expect(saidBy('top')).toEqual('');
        });

        test('should mask nothing until the lists of the words are loaded', async () => {
            // Given
            TestBed.overrideProvider(OffensiveWordsService, { useValue: new OffensiveWordsMock(false) });
            await started();
            await carded('bob');

            // When
            write('bob', 'oh fuck');

            // Then
            await until(() => saidBy('top') === 'oh fuck');
            expect(TestHelper.cast<{ isOffensive(): (word: string) => boolean }>(fixture.componentInstance).isOffensive()('fuck')).toBe(false);
        });
    });

    describe('a player away', () => {
        test('should tell the wait for the defender, away', async () => {
            // Given
            await started();

            // When
            hub.leave(rooms.get('bob') as Room<ThreeTaboosPayloads>);

            // Then
            await until(() => status() === 'Waiting for bob to come back…');
        });

        test('should let a player free the seat of the other one, away', async () => {
            // Given
            await table();
            await click('Sit here', seat('bottom'));
            of('bob').takeSeat(1);
            await until(() => session().players().length === 2);

            // When
            hub.leave(rooms.get('bob') as Room<ThreeTaboosPayloads>);
            await until(() => button('Free the seat', seat('top')) !== undefined);
            await click('Free the seat', seat('top'));

            // Then
            await until(() => seatOf('top')[0] === 'Free seat');
        });

        test('should let the host, a spectator, free the seat below', async () => {
            // Given
            await table();
            hub.sequencer.set('alice');
            of('bob').takeSeat(0);
            of('eve').takeSeat(1);
            await until(() => session().players().length === 2);

            // When
            hub.leave(rooms.get('bob') as Room<ThreeTaboosPayloads>);
            await until(() => button('Free the seat', seat('bottom')) !== undefined);
            await click('Free the seat', seat('bottom'));

            // Then
            await until(() => session().players().length === 1);
        });
    });
});
