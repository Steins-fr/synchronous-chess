import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { SeededRandom } from '@app/modules/commit-reveal/classes/seeded-random';
import { PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { ChipFlightsComponent } from '@app/modules/game-table/components/chip-flights/chip-flights.component';
import { PrivateConversation } from '@app/modules/private-conversations/classes/private-conversation';
import { PrivatePayloads } from '@app/modules/private-conversations/classes/private-messages';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { getReady } from '@testing/match-start';
import { RevealTimer, revealTimer } from '@testing/reveal-timer';
import { RoomHub } from '@testing/room-hub';
import { choiceFieldOption, stakeFieldInput } from '@testing/text-field.helper';
import { TestHelper } from '@testing/test.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CBGameSessionType, ContrabandPayloads } from '../../classes/game-sessions/contraband-messages';
import { ContrabandSession } from '../../classes/game-sessions/contraband-session';
import { ContrabandGameState, ContrabandPhase } from '../../classes/rules/contraband-game-state';
import { Call, CallKind, CONTRABAND_RULES, ContrabandRules, ContrabandSetup, ContrabandVariant } from '../../classes/rules/contraband-rules';
import { TRUNK_REVEAL, TrunkReveal } from '../contraband-trunk/contraband-trunk.component';
import { CONTRABAND_SESSION_OPTIONS, ContrabandTableComponent } from './contraband-table.component';

type Payloads = ContrabandPayloads & PrivatePayloads;

/** Four games a match: the specs play one to its end quickly */
const LIGHT: ContrabandRules = { ...CONTRABAND_RULES, gameCounts: [4], defaultGames: 4 };
/** The seats of the others: Bob of the North, Carol and Dave of the South */
const OTHERS: ReadonlyArray<[string, number]> = [['bob', 1], ['carol', 4], ['dave', 5]];
/** A trunk revealed holds nothing back: the table shows the game settled at once */
const AT_ONCE: TrunkReveal = { opening: 0, stay: 0 };
/** A trunk revealed holding the table, its opening then its reading told apart by their times */
const HELD: TrunkReveal = { opening: 1500, stay: 1400 };
const PASS: Call = { kind: CallKind.PASS };
const CHECK: Call = { kind: CallKind.CHECK };
/** What the first player seated reads once the countries hold as many players */
const PICK: string = 'Pick the settings, then click Ready.';
/** The time of the chain past any phase: a claim then counts */
const LATER: number = 1_000_000;

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('ContrabandTableComponent', { timeout: 30_000 }, () => {
    let hub: RoomHub<Payloads>;
    let fixture: ComponentFixture<ContrabandTableComponent>;
    let others: Map<string, ContrabandSession>;
    let rooms: Map<string, Room<Payloads>>;
    let trunkReveal: TrunkReveal;

    const element = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string => element().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const status = (): string => text('output');
    const seat = (index: number): HTMLElement => element().querySelector(`#seat-${ index }`) as HTMLElement;
    const buttons = (root: ParentNode = element()): HTMLButtonElement[] => Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
    const button = (label: string, root?: ParentNode): HTMLButtonElement | undefined =>
        buttons(root).find((candidate: HTMLButtonElement) => candidate.textContent?.trim() === label);
    const readyButton = (): HTMLButtonElement | null => element().querySelector<HTMLButtonElement>('#ready');
    /** The seats showing their player ready */
    const readySeats = (): string[] => Array.from(element().querySelectorAll('app-contraband-seat'))
        .filter((candidate: Element) => candidate.querySelector('.ready')?.textContent?.trim() === 'Ready').map((candidate: Element) => candidate.id);
    const of = (name: string): ContrabandSession => others.get(name) as ContrabandSession;
    const session = (): ContrabandSession => TestHelper.cast<{ session(): ContrabandSession }>(fixture.componentInstance).session();
    const phase = (): ContrabandPhase | undefined => session().game()?.phase();
    const history = (): ReadonlyArray<string> => fixture.componentInstance.history().map(translated);
    const rows = (): string[] => Array.from(element().querySelectorAll('#standings tbody tr'), (row: Element) =>
        Array.from(row.children, (cell: Element) => cell.textContent?.trim()).join(' '));
    const inMatch = (): boolean => TestHelper.cast<{ inMatch(): boolean }>(fixture.componentInstance).inMatch();
    const flights = (): ChipFlightsComponent => TestHelper.cast<{ chipFlights(): ChipFlightsComponent }>(fixture.componentInstance).chipFlights();
    const conversations = (): ReadonlyArray<Readonly<PrivateConversation>> => fixture.componentInstance.conversations().conversations();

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

    async function type(label: string, value: string): Promise<void> {
        const input: HTMLInputElement = stakeFieldInput(element(), label);
        input.value = value;
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('blur'));
        await fixture.whenStable();
    }

    function page(name: string, rules: ContrabandRules): void {
        const other: Room<Payloads> = hub.room(name);
        rooms.set(name, other);
        others.set(name, new ContrabandSession(other, { rules }));
    }

    /** The table of Alice in the room, Bob, Carol, Dave and Eve on their pages */
    async function table(rules: ContrabandRules = LIGHT): Promise<void> {
        TestBed.configureTestingModule({
            providers: [{ provide: CONTRABAND_SESSION_OPTIONS, useValue: { rules } }, { provide: TRUNK_REVEAL, useValue: trunkReveal }, MatchLeaveWarning],
        });
        fixture = TestBed.createComponent(ContrabandTableComponent);
        const room: Room<Payloads> = hub.room('alice');
        rooms.set('alice', room);
        fixture.componentRef.setInput('room', room);
        ['bob', 'carol', 'dave', 'eve'].forEach((name: string) => page(name, rules));
        await fixture.whenStable();
    }

    /** Alice takes the first seat of the North, the others their seats: two countries of 2 players */
    async function seated(rules?: ContrabandRules): Promise<void> {
        await table(rules);
        await click('Sit here', seat(0));
        OTHERS.forEach(([name, index]: [string, number]) => of(name).takeSeat(index));
        await until(() => status() === PICK);
    }

    async function clickReady(): Promise<void> {
        (readyButton() as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    /** Every player seated but Alice is ready, the settings she picked shown on their pages */
    async function othersReady(): Promise<void> {
        await until(() => session().matchStart.canToggle());
        await eventually(() => others.forEach((other: ContrabandSession) => expect(other.matchStart.setup()).toEqual(session().matchStart.setup())));
        getReady(others.values());
        await until(() => session().matchStart.waitingFor().join() === 'alice');
    }

    /** Alice picks the options, then every player is ready, Alice the last one: she smuggles first, Carol inspects */
    async function started(picked: ReadonlyArray<[string, string]> = [], rules?: ContrabandRules): Promise<void> {
        await seated(rules);
        for (const [label, option] of picked) {
            choiceFieldOption(element(), label, option).click();
            await fixture.whenStable();
        }
        await othersReady();
        await clickReady();
        await until(() => status() === 'Pack your trunk: it stays sealed until the call.');
    }

    /** The smuggler of the game, another page, packs: the customs open */
    async function packedBy(name: string, amount: number): Promise<void> {
        await eventually(() => expect(of(name).canPack()).toBe(true));
        await of(name).pack(amount);
        await until(() => phase() === ContrabandPhase.CUSTOMS);
    }

    /** The inspector of the game, another page, calls: the trunk is revealed, the next game opens */
    async function calledBy(name: string, call: Call): Promise<void> {
        const step: number = session().step();
        await eventually(() => expect(of(name).canCall()).toBe(true));
        of(name).call(call);
        await until(() => session().step() > step + 1);
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<Payloads>();
        others = new Map();
        rooms = new Map();
        trunkReveal = AT_ONCE;
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        // The pairs in the order of the seats: Alice and Carol, then Bob and Dave
        vi.spyOn(SeededRandom.prototype, 'shuffle').mockImplementation(<T>(items: ReadonlyArray<T>) => Promise.resolve([...items]));
    });

    afterEach(() => {
        fixture.destroy();
        others.forEach((other: ContrabandSession) => other.destroy());
        vi.restoreAllMocks();
    });

    test('should show both countries before the match, and start it once they hold as many players, all ready, with the settings picked', async () => {
        // Given
        await table({ ...LIGHT, gameCounts: [4, 6] });

        // Then the North below for a spectator, the first free seat being of the North
        expect(element().querySelectorAll('app-contraband-seat')).toHaveLength(8);
        expect(Array.from(element().querySelectorAll('[id^="team-"]'), (team: Element) => team.id)).toEqual(['team-south', 'team-north']);
        expect(text('#team-north h2')).toEqual('Northern country');
        expect(status()).toEqual('Northern country: 0, Southern country: 0. The match needs as many players in each, 1 at least.');
        expect(element().querySelector('#crossing')).toBeNull();
        // The settings by default, read only
        expect([choiceFieldOption(element(), 'Variant', 'Classic').getAttribute('aria-checked'), choiceFieldOption(element(), 'Variant', 'Gold Rush').disabled])
            .toEqual(['true', true]);
        expect([readyButton(), element().querySelector('#ready-count')]).toEqual([null, null]);

        // When
        await click('Sit here', seat(0));
        of('bob').takeSeat(1);
        of('carol').takeSeat(4);

        // Then
        await until(() => status() === 'Northern country: 2, Southern country: 1. The match needs as many players in each, 1 at least.');

        // When
        of('dave').takeSeat(5);
        await until(() => status() === PICK);
        choiceFieldOption(element(), 'Variant', 'Gold Rush').click();
        choiceFieldOption(element(), 'Customs', '1 min').click();
        expect(choiceFieldOption(element(), 'Games', '4 games').getAttribute('aria-checked')).toEqual('true');
        choiceFieldOption(element(), 'Games', '6 games').click();
        await fixture.whenStable();

        // Then every page shows the settings of Alice
        const setup: ContrabandSetup = { variant: ContrabandVariant.GOLD_RUSH, customsTime: 60, games: 6 };
        await eventually(() => others.forEach((other: ContrabandSession) => expect(other.matchStart.setup()).toEqual(setup)));
        expect(choiceFieldOption(element(), 'Variant', 'Gold Rush').getAttribute('aria-checked')).toEqual('true');

        // When
        await clickReady();

        // Then
        await until(() => status() === 'Waiting for bob, carol, dave to be ready.');
        expect([readyButton()?.getAttribute('aria-pressed'), text('#ready-count'), readySeats()]).toEqual(['true', 'Ready: 1/4', ['seat-0']]);

        // When
        of('bob').matchStart.toggle();
        of('carol').matchStart.toggle();

        // Then
        await until(() => status() === 'Waiting for dave to be ready.');
        expect([text('#ready-count'), readySeats().sort(), session().started()]).toEqual(['Ready: 3/4', ['seat-0', 'seat-1', 'seat-4'], false]);

        // When
        of('dave').matchStart.toggle();
        await until(() => status() === 'Pack your trunk: it stays sealed until the call.');

        // Then
        expect([element().querySelector('#setup'), readySeats()]).toEqual([null, []]);
        expect(of('eve').setup()).toEqual(setup);
        expect([text('#crossing'), text('#variant')]).toEqual(['Game 1 of 6', 'Gold Rush · customs of 1 min']);
        expect([text('#smuggler'), text('#inspector'), text('#trunk')]).toEqual(['Smuggler: alice', 'Inspector: carol', 'Packing…']);
        expect(text('#team-north h2')).toEqual('Northern country ATMs: 600 million');
        expect(text('#seat-0')).toContain('Smuggler');
        expect(text('#seat-4')).toContain('Inspector');
        expect(text('#seat-1')).toContain('ATM: 300 million');
        expect(text('#seat-1')).toContain('Account: 100 million');
        expect(text('#seat-1')).not.toContain('Smuggler');
        expect([button('Gold bar')?.disabled, button('Iron bar')?.disabled]).toEqual([false, false]);
        expect(inMatch()).toBe(true);
    });

    test('should show the settings of the first player seated to the other ones, the match starting as the last one clicks Ready', async () => {
        // Given Bob seated before Alice
        await table();
        of('bob').takeSeat(1);
        await until(() => !text('#seat-1').startsWith('Free seat'));
        await click('Sit here', seat(0));
        of('carol').takeSeat(4);
        of('dave').takeSeat(5);

        // Then
        await until(() => status() === 'bob picks the settings: click Ready if they suit you.');
        const options = (): HTMLButtonElement[] => buttons(element().querySelector('#setup') as HTMLElement).filter((option: HTMLButtonElement) => option.id !== 'ready');
        const checked = (): string[] => options().filter((option: HTMLButtonElement) => option.getAttribute('aria-checked') === 'true')
            .map((option: HTMLButtonElement) => option.textContent?.trim() ?? '');
        expect(options().every((option: HTMLButtonElement) => option.disabled)).toBe(true);
        expect(checked()).toEqual(['Classic', '2 min', '4 games']);

        // When Alice is ready, then Bob picks other settings
        await clickReady();
        await until(() => text('#ready-count') === 'Ready: 1/4');
        of('bob').configure({ variant: ContrabandVariant.GOLD_RUSH, customsTime: 300, games: 4 });

        // Then she has to agree again
        await until(() => checked().join() === 'Gold Rush,5 min,4 games');
        expect([text('#ready-count'), readyButton()?.getAttribute('aria-pressed'), readySeats()]).toEqual(['Ready: 0/4', 'false', []]);
        expect(status()).toEqual('bob picks the settings: click Ready if they suit you.');

        // When
        await othersReady();
        expect([text('#ready-count'), readySeats().sort(), session().started()]).toEqual(['Ready: 3/4', ['seat-1', 'seat-4', 'seat-5'], false]);
        await clickReady();

        // Then
        await until(() => status() === 'Pack your trunk: it stays sealed until the call.');
        expect(element().querySelector('#setup')).toBeNull();
        expect(text('#variant')).toEqual('Gold Rush · customs of 5 min');
    });

    test('should tell a spectator the players the match waits for, then the draw of the pairs', async () => {
        // Given
        await table();
        of('bob').takeSeat(1);
        of('carol').takeSeat(4);

        // Then
        await until(() => status() === 'Waiting for bob, carol to be ready.');
        expect([readyButton(), text('#ready-count')]).toEqual([null, 'Ready: 0/2']);

        // When
        of('carol').matchStart.toggle();

        // Then
        await until(() => status() === 'Waiting for bob to be ready.');
        expect([text('#ready-count'), readySeats()]).toEqual(['Ready: 1/2', ['seat-4']]);

        // When the commitment of Carol waits
        hub.hold('carol');
        of('bob').matchStart.toggle();

        // Then
        await until(() => status() === 'The players draw the pairs: waiting for carol.');
        expect(text('#seat-4')).not.toContain('ATM');
        hub.release();
    });

    test('should seal the trunk the smuggler types, then settle it once called, its money flying to the players at the customs', async () => {
        // Given
        await started();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const launch = vi.spyOn(flights(), 'launch');

        // When
        await type('Trunk (millions)', '');
        await click('Pack the trunk');

        // Then
        expect(text('.form-error')).toEqual('Type the money of your trunk');

        // When
        await type('Trunk (millions)', '101');
        await click('Pack the trunk');

        // Then
        expect(text('.form-error')).toEqual('At most 100 million');

        // When
        await type('Trunk (millions)', '-1');
        await click('Pack the trunk');

        // Then
        expect(text('.form-error')).toEqual('0 million at least');

        // When
        await type('Trunk (millions)', '2.5');
        await click('Pack the trunk');

        // Then
        expect(text('.form-error')).toEqual('Pack whole millions');
        expect(hub.types()).not.toContain(CBGameSessionType.COMMIT);

        // When its commitment waits for the chain
        hub.hold('alice');
        await type('Trunk (millions)', '40');
        await click('Pack the trunk');

        // Then
        await until(() => status() === 'Your trunk is sealed: the customs open…');
        expect(text('#actions')).toEqual('Your trunk holds 40 million, sealed');

        // When
        hub.release();

        // Then
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        expect(status()).toEqual('carol inspects the trunk of alice…');
        expect(text('#trunk')).toEqual('Sealed');
        expect(text('#actions')).toEqual('Your trunk holds 40 million, sealed');
        expect(of('carol').myTrunk()).toBeNull();
        expect(conversations().map((conversation: Readonly<PrivateConversation>) => [conversation.id, conversation.open]))
            .toEqual([['cb-0-0-north', true], ['cb-0-0-south', true], ['cb-0-0-customs-0', true]]);

        // When the reveal of Alice waits
        hub.hold('alice');
        await eventually(() => expect(of('carol').canCall()).toBe(true));
        of('carol').call({ kind: CallKind.DOUBT, amount: 30 });

        // Then
        await until(() => status() === 'The trunk is revealed…');

        // When
        hub.release();

        // Then
        await until(() => phase() === ContrabandPhase.PACKING && session().game()?.crossing() === 1);
        expect(text('#last-crossing')).toEqual('Game 1: carol doubts 30 million, alice smuggles 40 million and receives 15 million');
        expect(status()).toEqual('carol packs a trunk…');
        expect(text('#seat-0')).toContain('Inspector');
        expect(text('#seat-0')).toContain('ATM: 260 million');
        expect(text('#seat-0')).toContain('Account: 155 million');
        expect(text('#seat-4')).toContain('Account: 85 million');
        expect(launch).toHaveBeenCalledWith([expect.objectContaining({ amount: 40 }), expect.objectContaining({ amount: 15 })]);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHESS_TURN_START, 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.POKER_CARD_TURN, 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
        expect(history()).toEqual(['Game 1: carol doubts 30 million, alice smuggles 40 million and receives 15 million']);
        expect(conversations().at(-1)?.open).toBe(false);
    });

    test('should let the inspector doubt an amount, half a million flying too', async () => {
        // Given Carol smuggles in the second game, Alice inspects
        await started();
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        await calledBy('carol', PASS);
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const launch = vi.spyOn(flights(), 'launch');
        await packedBy('carol', 0);
        expect(status()).toEqual('Pass, or doubt an amount.');

        // When
        await click('Doubt');

        // Then
        expect(text('.form-error')).toEqual('Type the amount you doubt');

        // When
        await type('Doubt (millions)', '101');
        await click('Doubt');

        // Then
        expect(text('.form-error')).toEqual('At most 100 million');

        // When
        await type('Doubt (millions)', '0');
        await click('Doubt');

        // Then
        expect(text('.form-error')).toEqual('1 million at least');

        // When
        await type('Doubt (millions)', '1.5');
        await click('Doubt');

        // Then
        expect(text('.form-error')).toEqual('Doubt whole millions');
        expect(hub.delivered.filter(({ from, type }) => from === 'alice' && type === CBGameSessionType.CALL)).toEqual([]);

        // When
        await type('Doubt (millions)', '1');
        await click('Doubt');

        // Then
        await until(() => session().game()?.crossing() === 2);
        expect(text('#last-crossing')).toEqual('Game 2: alice doubts 1 million of an empty trunk, and pays carol 0.5 million');
        expect(text('#seat-4')).toContain('Account: 100.5 million');
        expect(launch).toHaveBeenCalledWith([expect.objectContaining({ amount: 0.5 })]);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
        expect(status()).toEqual('bob packs a trunk…');
    });

    test('should play a match to its end, then show its standings and start another one', async () => {
        // Given
        await started();
        await type('Trunk (millions)', '40');
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        await calledBy('carol', { kind: CallKind.DOUBT, amount: 30 });
        await packedBy('carol', 0);
        await click('Pass');
        await until(() => session().game()?.crossing() === 2);
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await packedBy('bob', 100);
        await calledBy('dave', PASS);
        await packedBy('dave', 0);
        await calledBy('bob', PASS);

        // Then
        await until(() => session().over());
        expect(status()).toEqual('The match is over.');
        expect(text('#trunk')).toEqual('Empty');
        expect(text('#winners')).toEqual('The Northern country wins by 310 million');
        expect(rows()).toEqual([
            'alice +55 North 40 0 +15 300',
            'bob +100 North 100 0 0 300',
            'carol −85 South 0 0 −15 230',
            'dave −70 South 0 0 0 230',
        ]);
        expect(text('#seat-1')).toContain('+100 million');
        expect(seat(1).querySelector('.badge-win')).not.toBeNull();
        expect(seat(4).querySelector('.badge-loss')?.textContent?.trim()).toEqual('−85 million');
        expect(text('#seat-0')).not.toContain('Smuggler');
        expect(text('#actions')).toEqual('Play again');
        expect(play).toHaveBeenCalledWith(SoundEffect.GAME_WON, 0);
        expect(inMatch()).toBe(false);
        expect(history()).toHaveLength(4);
        expect(conversations().every((conversation: Readonly<PrivateConversation>) => !conversation.open)).toBe(true);

        // When Eve takes a seat left free, out of the match over
        await eventually(() => expect(of('eve').tableSeats.canTake(2)).toBe(true));
        of('eve').takeSeat(2);

        // Then
        await until(() => text('#seat-2').startsWith('eve'));
        expect(text('#seat-2')).not.toContain('ATM');
        const totals: ReadonlyArray<string> = [text('#team-north h2'), text('#team-south h2')];

        // When Bob, of the North, sits in the South for the next match
        of('bob').leaveSeat();
        await until(() => !text('#seat-1').startsWith('bob'));
        of('bob').takeSeat(6);

        // Then his money stays out of the South, his ATM in the total of the North
        await until(() => text('#seat-6').startsWith('bob'));
        expect(text('#seat-6')).not.toContain('ATM');
        expect(seat(6).querySelector('.badge-win')).toBeNull();
        expect([text('#team-north h2'), text('#team-south h2')]).toEqual(totals);

        // When
        await click('Play again');

        // Then
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Match 1: The Northern country wins by 310 million');
        expect(status()).toEqual('Northern country: 2, Southern country: 3. The match needs as many players in each, 1 at least.');
        expect(element().querySelector('#customs')).toBeNull();
        expect(conversations()).toEqual([]);
    });

    test('should tell a tie, a match whose last trunk was never packed', async () => {
        // Given every trunk empty and passed but the last one
        await started();
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        await calledBy('carol', PASS);
        await packedBy('carol', 0);
        await click('Pass');
        await until(() => session().game()?.crossing() === 2);
        await packedBy('bob', 0);
        await calledBy('dave', PASS);

        // When Dave packs nothing in time
        await eventually(() => expect(of('bob').awaited()).toEqual(['dave']));
        hub.time = LATER;
        of('bob').claimTimeout();

        // Then
        await until(() => session().over());
        expect(text('#trunk')).toEqual('No trunk');
        expect(text('#last-crossing')).toEqual('Game 4: dave packs no trunk in time, nothing moves');
        expect(text('#winners')).toEqual('A tie: each player keeps its balance');
        expect(element().querySelector('#winners .badge-draw')).not.toBeNull();
        expect(text('#seat-0')).toContain('0 million');
        expect(rows()[0]).toEqual('alice 0 North 0 0 0 300');

        // When
        await click('Play again');

        // Then
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Match 1: A tie: each player keeps its balance');
    });

    test('should seize the last trunk of a match, not revealed in time', async () => {
        // Given a match of 2 games, Carol packing the second one, Alice passing it
        await started([], { ...LIGHT, gameCounts: [2], defaultGames: 2 });
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        await calledBy('carol', PASS);
        await packedBy('carol', 0);
        hub.hold('carol');
        await click('Pass');
        await until(() => status() === 'The trunk is revealed…');

        // When the time of the reveal is over
        hub.time = LATER;
        session().claimTimeout();

        // Then
        await until(() => session().over());
        expect(text('#trunk')).toEqual('Not revealed');
        expect(text('#last-crossing')).toEqual('Game 2: the trunk of carol is not revealed in time, alice seizes 100 million');
        // Seized or left in the ATM of Carol, the money goes to the North all the same
        expect(text('#winners')).toEqual('A tie: each player keeps its balance');
        hub.release();
    });

    describe('the Gold Rush', () => {
        test('should pack a gold bar, sealed, the inspector checking it seizing the bar', async () => {
            // Given
            await started([['Variant', 'Gold Rush']]);
            const launch = vi.spyOn(flights(), 'launch');

            // When
            hub.hold('alice');
            await click('Gold bar');

            // Then
            await until(() => text('#actions') === 'Your trunk holds a gold bar, sealed');

            // When
            hub.release();
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            await calledBy('carol', CHECK);

            // Then
            expect(text('#last-crossing')).toEqual('Game 1: carol checks and seizes 100 million from alice');
            expect(launch).toHaveBeenCalledWith([expect.objectContaining({ amount: 100 })]);

            // When Carol packs, Alice inspects
            await packedBy('carol', 100);

            // Then
            expect(status()).toEqual('Pass, or check the trunk.');
            expect(text('#call-form p')).toEqual('Gold bar: you seize it. Iron bar: you pay 100 million.');
            expect(button('Doubt')).toBeUndefined();

            // When
            await click('Check');

            // Then
            await until(() => session().game()?.crossing() === 2);
            expect(text('#last-crossing')).toEqual('Game 2: alice checks and seizes 100 million from carol');
        });

        test('should leave an iron bar only once the ATM holds no gold bar, the inspector checking it paying one', async () => {
            // Given an ATM below a gold bar
            await started([['Variant', 'Gold Rush']], { ...LIGHT, atm: 50 });
            const launch = vi.spyOn(flights(), 'launch');

            // Then
            expect(button('Gold bar')?.disabled).toBe(true);

            // When
            hub.hold('alice');
            await click('Iron bar');

            // Then
            await until(() => text('#actions') === 'Your trunk holds an iron bar, sealed');

            // When
            hub.release();
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            await calledBy('carol', CHECK);

            // Then
            expect(text('#last-crossing')).toEqual('Game 1: carol checks an iron bar, and pays alice 100 million');
            expect(launch).toHaveBeenCalledWith([expect.objectContaining({ amount: 100 })]);
        });
    });

    describe('a trunk revealed, holding the table', () => {
        let timer: RevealTimer;

        beforeEach(() => {
            trunkReveal = HELD;
            timer = revealTimer(Object.values(HELD), () => fixture.whenStable());
        });

        /** The time of the reveal is over: the trunk is open, or it was read */
        const elapse = (...delays: ReadonlyArray<number>): Promise<void> => timer.elapse(...delays);

        /** Alice packs the first trunk, Carol calls: the trunk is revealed */
        async function revealed(amount: number, call: Call, rules?: ContrabandRules): Promise<void> {
            await started([], rules);
            await type('Trunk (millions)', `${ amount }`);
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            await calledBy('carol', call);
        }

        const gains = (): string[] => Array.from(element().querySelectorAll('.gain'), (gain: Element) => gain.textContent?.trim() as string);
        const trunk = (): HTMLElement => element().querySelector('app-contraband-trunk') as HTMLElement;

        function hide(hidden: boolean): void {
            vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
            document.dispatchEvent(new Event('visibilitychange'));
        }

        test('should keep the game as it was while its trunk opens, then move its money, then play the next one once it was read', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            const launch = vi.spyOn(flights(), 'launch');
            await type('Trunk (millions)', '40');
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            expect(element().querySelector('#call')).toBeNull();

            // When
            await calledBy('carol', { kind: CallKind.DOUBT, amount: 30 });

            // Then the call stamped on the trunk opening, nothing telling what it holds
            expect(status()).toEqual('The trunk is revealed…');
            expect(text('#crossing')).toEqual('Game 1 of 4');
            expect([text('#smuggler'), text('#inspector'), text('#trunk')]).toEqual(['Smuggler: alice', 'Inspector: carol', 'Sealed']);
            expect(Array.from(element().querySelectorAll('#call span'), (line: Element) => line.textContent)).toEqual(['Doubt', '30 million']);
            expect(text('#trunk-limit')).toEqual('At most 100 million');
            expect(text('#actions')).toEqual('Your trunk holds 40 million, sealed');
            expect(trunk().classList).toContain('opening');
            expect(text('#seat-0')).toContain('ATM: 300 million');
            expect(text('#last-crossing')).toEqual('');
            expect(history()).toEqual([]);
            expect(gains()).toEqual([]);
            expect(element().querySelector('#clock')).toBeNull();
            expect(launch).not.toHaveBeenCalled();
            expect(play).toHaveBeenCalledWith(SoundEffect.POKER_CARD_TURN, 1);
            expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 1.5);

            // When Carol packs the next trunk meanwhile
            await of('carol').pack(0);
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            await elapse(HELD.opening);

            // Then
            expect(text('#crossing')).toEqual('Game 1 of 4');
            expect(text('#trunk')).toEqual('40 million');
            expect(trunk().classList).not.toContain('opening');
            expect(text('#trunk-limit')).toEqual('');
            expect(text('#actions')).toEqual('');
            expect(text('#seat-0')).toContain('ATM: 260 million');
            expect(text('#seat-0')).toContain('Smuggler');
            expect(gains()).toEqual(['−15 million', '+55 million']);
            expect(history()).toEqual([text('#last-crossing')]);
            expect(launch).toHaveBeenCalledExactlyOnceWith([
                expect.objectContaining({ amount: 40, delay: 0 }), expect.objectContaining({ amount: 15, delay: 160 }),
            ]);
            expect(button('Pass')).toBeUndefined();

            // When
            await elapse(HELD.stay);

            // Then
            expect(text('#crossing')).toEqual('Game 2 of 4');
            expect(status()).toEqual('Pass, or doubt an amount.');
            expect(text('#last-crossing')).toEqual('Game 1: carol doubts 30 million, alice smuggles 40 million and receives 15 million');
            expect(element().querySelector('#call')).toBeNull();
            expect(text('#clock')).not.toEqual('');
            expect(button('Pass')).toBeDefined();
            expect(timer.running).toBeNull();
        });

        test('should keep the end of the match for the last trunk read', async () => {
            // Given
            await revealed(20, PASS, { ...LIGHT, gameCounts: [2], defaultGames: 2 });
            await elapse(HELD.opening);
            await elapse(HELD.stay);
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            await packedBy('carol', 0);

            // When
            await click('Pass');
            await until(() => session().over());

            // Then
            expect(play).toHaveBeenCalledWith(SoundEffect.GAME_WON, 2.9);
            for (const delay of [HELD.opening, HELD.stay]) {
                expect([text('#winners'), text('#actions'), status()]).toEqual(['', '', 'The trunk is revealed…']);
                expect(rows()).toEqual([]);
                expect(seat(0).querySelector('.badge-win')).toBeNull();
                expect(element().querySelector('#seat-2')).toBeNull();
                expect(button('Leave')).toBeUndefined();
                await elapse(delay);
            }

            // Then
            expect(status()).toEqual('The match is over.');
            expect(text('#winners')).toEqual('The Northern country wins by 40 million');
            expect(element().querySelector('#winners .badge-win')).not.toBeNull();
            expect(rows()).toHaveLength(4);
            expect(button('Play again')).toBeDefined();
            expect(element().querySelector('#seat-2')).not.toBeNull();
        });

        test('should let go of the trunk once a new match starts', async () => {
            // Given the last trunk of the match
            await revealed(0, PASS, { ...LIGHT, gameCounts: [2], defaultGames: 2 });
            await elapse(HELD.opening);
            await elapse(HELD.stay);
            await packedBy('carol', 0);
            await click('Pass');
            await until(() => session().over());
            expect(text('#crossing')).toEqual('Game 2 of 2');

            // When the page of Bob, done with it, starts another match
            of('bob').rematch();

            // Then
            await until(() => element().querySelector('#customs') === null);
            expect(timer.running).toBeNull();
            expect(status()).toEqual(PICK);
            expect(choiceFieldOption(element(), 'Games', '2 games').getAttribute('aria-checked')).toEqual('true');
        });

        test('should keep a trunk not revealed in time shut, its money seized', async () => {
            // Given
            await started();
            await type('Trunk (millions)', '40');
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            hub.hold('alice');
            await eventually(() => expect(of('carol').canCall()).toBe(true));
            of('carol').call(PASS);
            await until(() => phase() === ContrabandPhase.REVEALING);

            // When
            hub.time = LATER;
            of('carol').claimTimeout();
            await until(() => session().game()?.crossing() === 1);
            await elapse(HELD.opening);

            // Then
            expect(text('#trunk')).toEqual('Not revealed');
            expect(trunk().classList).not.toContain('open');
            expect(gains()).toEqual(['+100 million']);
            hub.release();
        });

        test('should open the trunk at once on a page asking for no motion, still held to be read', async () => {
            // Given
            TestBed.configureTestingModule({ providers: [{ provide: ReducedMotionService, useValue: { reduced: signal(true) } }] });
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            const launch = vi.spyOn(flights(), 'launch');
            await type('Trunk (millions)', '40');
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);

            // When
            await calledBy('carol', { kind: CallKind.DOUBT, amount: 40 });

            // Then
            expect([text('#crossing'), text('#trunk')]).toEqual(['Game 1 of 4', '40 million']);
            expect(gains()).toEqual(['+40 million']);
            expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
            expect(launch).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ amount: 40 })]);

            // When
            await elapse(HELD.stay);

            // Then
            expect(text('#crossing')).toEqual('Game 2 of 4');
        });

        test('should show the game settled at once on a page hidden, from the start or while the trunk opens', async () => {
            // Given
            await revealed(40, PASS);
            expect(text('#crossing')).toEqual('Game 1 of 4');

            // When
            hide(true);
            await fixture.whenStable();

            // Then
            expect(text('#crossing')).toEqual('Game 2 of 4');
            expect(timer.running).toBeNull();

            // When
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            await packedBy('carol', 10);
            await click('Pass');
            await until(() => session().game()?.crossing() === 2);

            // Then its sounds wait for no animation either
            expect(text('#crossing')).toEqual('Game 3 of 4');
            expect(timer.running).toBeNull();
            expect(play).toHaveBeenCalledWith(SoundEffect.POKER_CARD_TURN, 0);
            expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
        });

        test('should open the trunk of the Gold Rush on its bar, the check stamped on it', async () => {
            // Given
            await started([['Variant', 'Gold Rush']]);
            await click('Gold bar');
            await until(() => phase() === ContrabandPhase.CUSTOMS);

            // When
            await calledBy('carol', CHECK);

            // Then
            expect(text('#call')).toEqual('Check');
            expect(text('#trunk')).toEqual('Sealed');

            // When
            await elapse(HELD.opening);

            // Then
            expect(text('#trunk')).toEqual('Gold bar');
            expect(trunk().querySelector('.ingot')?.textContent).toEqual('Au');
            expect(element().querySelector('.chip-flight .ingot')).not.toBeNull();
            expect(gains()).toEqual(['+100 million']);

            // When Carol packs an iron bar, Alice checking it
            await elapse(HELD.stay);
            await packedBy('carol', 0);
            await click('Check');
            await until(() => session().game()?.crossing() === 2);
            await elapse(HELD.opening);

            // Then
            expect(text('#trunk')).toEqual('Iron bar');
            expect(gains()).toEqual(['+100 million', '−100 million']);
            // The indemnity in banknotes
            const indemnity: Element | undefined = Array.from(element().querySelectorAll('.chip-flight')).at(-1);
            expect([indemnity?.querySelector('.ingot'), indemnity?.querySelectorAll('.pile').length]).toEqual([null, 2]);
        });

        test('should open the last trunk only, several ones settled in one render', async () => {
            // Given a page frozen while two games were played
            await started();
            const launch = vi.spyOn(flights(), 'launch');
            const game: ContrabandGameState = session().game() as ContrabandGameState;
            const [alice, carol] = [0, 2];

            // When
            game.pack(alice);
            game.call(carol, PASS);
            game.reveal(alice, 40);
            game.pack(carol);
            game.call(alice, PASS);
            game.reveal(carol, 10);
            await fixture.whenStable();

            // Then
            expect([text('#crossing'), text('#smuggler'), text('#trunk')]).toEqual(['Game 2 of 4', 'Smuggler: carol', 'Sealed']);
            expect(text('#seat-0')).toContain('ATM: 300 million');
            expect(history()).toEqual([]);

            // When
            await elapse(HELD.opening);

            // Then
            expect(text('#trunk')).toEqual('10 million');
            expect(text('#seat-0')).toContain('ATM: 260 million');
            expect(history()).toHaveLength(2);
            expect(launch).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ amount: 10 })]);

            // When
            await elapse(HELD.stay);

            // Then
            expect(text('#crossing')).toEqual('Game 3 of 4');
        });

        test('should leave a trunk for the next one, settled while it opens, the table then as it was before that one', async () => {
            // Given
            await revealed(40, PASS);
            const launch = vi.spyOn(flights(), 'launch');
            const game: ContrabandGameState = session().game() as ContrabandGameState;
            const [alice, carol] = [0, 2];

            // When the next game is played before the first trunk is open
            game.pack(carol);
            await fixture.whenStable();
            expect(text('#crossing')).toEqual('Game 1 of 4');
            game.call(alice, PASS);
            game.reveal(carol, 10);
            await fixture.whenStable();

            // Then the first game is told
            expect([text('#crossing'), text('#smuggler'), text('#trunk')]).toEqual(['Game 2 of 4', 'Smuggler: carol', 'Sealed']);
            expect(text('#seat-0')).toContain('ATM: 260 million');
            expect(text('#seat-4')).toContain('ATM: 300 million');
            expect(history()).toEqual(['Game 1: carol lets alice pass, 40 million smuggled']);

            // When
            await elapse(HELD.opening);

            // Then
            expect(text('#seat-4')).toContain('ATM: 290 million');
            expect(history()).toHaveLength(2);
            expect(launch).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ amount: 10 })]);
        });

        test('should open the first trunk settled live on a page joining the room, its history told before', async () => {
            // Given the trunk of Alice called, her reveal to come
            await started();
            await type('Trunk (millions)', '40');
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            hub.hold('alice');
            await eventually(() => expect(of('carol').canCall()).toBe(true));
            of('carol').call(PASS);
            await eventually(() => expect(hub.held).toHaveLength(1));
            fixture.destroy();

            // When Fay joins, the trunk revealed right after the history
            fixture = TestBed.createComponent(ContrabandTableComponent);
            const room: Room<Payloads> = hub.room('fay');
            fixture.componentRef.setInput('room', room);
            await fixture.whenStable();
            hub.replay(room);
            hub.release();
            await until(() => timer.running !== null);

            // Then
            expect([text('#crossing'), text('#trunk')]).toEqual(['Game 1 of 4', 'Sealed']);
            expect(text('#seat-0')).toContain('ATM: 300 million');
            expect(history()).toEqual([]);

            // When
            await elapse(HELD.opening);

            // Then
            expect(text('#trunk')).toEqual('40 million');
            expect(text('#seat-0')).toContain('ATM: 260 million');
        });

        test('should show a match at once, its first trunk settled in the render showing it', async () => {
            // Given the draw of the pairs in progress
            await seated();
            await othersReady();
            hub.hold('carol');
            await clickReady();
            await until(() => status() === 'The players draw the pairs: waiting for carol.');
            const launch = vi.spyOn(flights(), 'launch');
            const game = new ContrabandGameState(LIGHT, 2, { variant: ContrabandVariant.CLASSIC, customsTime: 120, games: 4 }, [
                { smuggler: 0, inspector: 2 }, { smuggler: 2, inspector: 0 }, { smuggler: 1, inspector: 3 }, { smuggler: 3, inspector: 1 },
            ]);

            // When
            game.pack(0);
            game.call(2, PASS);
            game.reveal(0, 40);
            session().played().start(game);
            await fixture.whenStable();

            // Then
            expect(text('#crossing')).toEqual('Game 2 of 4');
            expect(text('#seat-0')).toContain('ATM: 260 million');
            expect(history()).toHaveLength(1);

            // When its time to open is over
            await elapse(HELD.opening);

            // Then no money flies either
            expect(text('#crossing')).toEqual('Game 2 of 4');
            expect(launch).not.toHaveBeenCalled();
        });
    });

    test('should type an amount picked by a click, then tell what a doubt costs', async () => {
        // Given an ATM holding less than a full trunk
        await started([], { ...LIGHT, atm: 60 });
        const quick = (): HTMLButtonElement[] => Array.from(element().querySelectorAll<HTMLButtonElement>('.quick-amount'));
        const hint = (): string => text('#call-form p');

        // Then
        expect(quick().map((amount: HTMLButtonElement) => [amount.textContent?.trim(), amount.disabled]))
            .toEqual([['25', false], ['50', false], ['75', true], ['100', true]]);
        expect(text('#trunk-limit')).toEqual('At most 60 million');

        // When
        quick()[1].click();
        await fixture.whenStable();

        // Then the trunk fills with the money typed
        expect(stakeFieldInput(element(), 'Trunk (millions)').value).toEqual('50');
        expect(element().querySelectorAll('app-contraband-trunk .banknotes')).toHaveLength(5);

        // When
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        await calledBy('carol', PASS);
        await packedBy('carol', 0);

        // Then
        expect(hint()).toEqual('Doubt (millions)');

        // When
        quick()[0].click();
        await fixture.whenStable();

        // Then
        expect(hint()).toEqual('Up to 25 million: you seize it. Empty, or more: you pay 12.5 million.');

        // When all the trunk may hold
        await type('Doubt (millions)', '60');

        // Then
        expect(hint()).toEqual('Up to 60 million: you seize it. Empty: you pay 30 million.');
    });

    test('should show no error of the doubt before the player types it, in each game it inspects', async () => {
        // Given Alice, alone in the North, inspects every other game
        await table();
        await click('Sit here', seat(0));
        of('carol').takeSeat(4);
        await until(() => status() === PICK);
        await othersReady();
        await clickReady();
        await until(() => status() === 'Pack your trunk: it stays sealed until the call.');

        // Then the seats left free are out of the match
        expect(element().querySelectorAll('app-contraband-seat')).toHaveLength(2);

        for (const game of [0, 2]) {
            // When
            await type('Trunk (millions)', '');
            expect(text('.form-error')).toEqual('Type the money of your trunk');
            await type('Trunk (millions)', '0');
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);
            await calledBy('carol', PASS);
            await packedBy('carol', 0);

            // Then
            expect(element().querySelector('.form-error')).toBeNull();
            expect(stakeFieldInput(element(), 'Doubt (millions)').value).toEqual('');

            // When
            await type('Doubt (millions)', '30');
            await click('Doubt');
            await until(() => session().over() || session().game()?.crossing() === game + 2);
        }

        // Then the match lost by the player paying its doubts
        expect(session().over()).toBe(true);
        expect(element().querySelector('#winners .badge-loss')).not.toBeNull();
        expect(text('#winners')).toEqual('The Southern country wins by 60 million');
    });

    test('should hear the money moved, without its flights, on a page hidden', async () => {
        // Given
        await started();
        await type('Trunk (millions)', '10');
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const launch = vi.spyOn(flights(), 'launch');

        // When
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        await calledBy('carol', PASS);

        // Then
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
        expect(launch).not.toHaveBeenCalled();
    });

    test('should fly the money of the last game to its smuggler at the customs, gone from its seat before the table shows it', async () => {
        // Given the last game of the match, Dave smuggling 10 million
        await started();
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);
        await calledBy('carol', PASS);
        await packedBy('carol', 0);
        await click('Pass');
        await until(() => session().game()?.crossing() === 2);
        await packedBy('bob', 0);
        await calledBy('dave', PASS);
        await packedBy('dave', 10);
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const launch = vi.spyOn(flights(), 'launch');
        // Dave leaves his seat as the match is over, in the same turn as his reveal
        const game: ContrabandGameState = session().game() as ContrabandGameState;
        const reveal: ContrabandGameState['reveal'] = game.reveal.bind(game);
        vi.spyOn(game, 'reveal').mockImplementation((player: number, contents: unknown): Applied => {
            const applied: Applied = reveal(player, contents);
            session().tableSeats.free(5);
            return applied;
        });

        // When
        await calledBy('bob', PASS);

        // Then
        await until(() => session().over());
        expect(text('#seat-5')).not.toContain('dave');
        expect(text('#last-crossing')).toEqual('Game 4: bob lets dave pass, 10 million smuggled');
        expect(launch).toHaveBeenCalledWith([expect.objectContaining({ amount: 10 })]);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS, 0);
    });

    test('should hear the seats taken and the customs open, nothing while catching up', async () => {
        // Given
        await table();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await click('Sit here', seat(0));
        OTHERS.forEach(([name, index]: [string, number]) => of(name).takeSeat(index));
        await until(() => status() === PICK);
        await othersReady();
        await clickReady();
        await until(() => status() === 'Pack your trunk: it stays sealed until the call.');
        await click('Pack the trunk');
        await until(() => phase() === ContrabandPhase.CUSTOMS);

        // Then
        expect(play).toHaveBeenCalledWith(SoundEffect.SEAT_TAKEN, 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHESS_TURN_START, 0);
    });

    test('should let the host free a seat of a player away, and a player leave its seat for the South', async () => {
        // Given
        await seated();

        // When
        hub.leave(rooms.get('dave') as Room<Payloads>);
        await until(() => button('Free the seat', seat(5)) !== undefined);
        expect(status()).toEqual('Waiting for dave to come back, or for the seat to be freed.');
        expect(readyButton()?.disabled).toBe(true);
        await click('Free the seat', seat(5));

        // Then
        await until(() => session().players().length === 3);

        // When
        await click('Leave', seat(0));
        await until(() => session().players().length === 2);
        await click('Sit here', seat(6));

        // Then the South below
        await until(() => session().tableSeats.mySeat() === 6);
        expect(Array.from(element().querySelectorAll('[id^="team-"]'), (team: Element) => team.id)).toEqual(['team-north', 'team-south']);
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

        test('should hurry the local player, then claim the time over, its trunk not packed', async () => {
            // Given
            await started();

            // When
            await elapse(LIGHT.packingTime - 4);

            // Then
            expect(status()).toEqual('Hurry: your time runs out!');
            expect(text('#clock')).toEqual('0:04');

            // When
            hub.time = LATER;
            await elapse(4);

            // Then
            await until(() => status() === 'carol packs a trunk…');
            expect(history()).toEqual(['Game 1: alice packs no trunk in time, nothing moves']);
            expect(text('#seat-0')).toContain('Late');
            expect(text('#clock')).toEqual('1:00');
        });

        test('should claim nothing on a late tick of the clock of a phase closed', async () => {
            // Given the clock of the packing
            await started();
            const clock: PhaseClock = TestHelper.cast<{ clock: PhaseClock }>(fixture.componentInstance).clock;
            const clockOfThePacking: string = clock.roundKey();
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);

            // When it ticks once the customs opened, before its effect stops it
            clock.timeOut(clockOfThePacking);

            // Then
            expect(hub.types()).not.toContain(CBGameSessionType.TIMEOUT);
        });

        test('should claim again a little later, its claim too early on the time of the chain', async () => {
            // Given
            await started();

            // When the time of the chain stands still
            await elapse(LIGHT.packingTime);

            // Then
            await until(() => session().voidedClaims() === 1);
            expect(text('#clock')).toEqual('0:05');

            // When
            hub.time = LATER;
            await elapse(5);

            // Then
            await until(() => status() === 'carol packs a trunk…');
        });

        test('should wait longer for a player away, once only after the phase it missed', async () => {
            // Given Carol inspects, away
            await started();
            await click('Pack the trunk');
            await until(() => phase() === ContrabandPhase.CUSTOMS);

            // When
            hub.leave(rooms.get('carol') as Room<Payloads>);

            // Then
            await until(() => status() === 'Waiting for carol to come back…');
            await elapse(LIGHT.defaultCustomsTime - 1);
            expect(text('#clock')).toEqual(`0:${ LIGHT.awayTime + 1 }`);

            // When the customs close, Carol late
            hub.time = LATER;
            await elapse(LIGHT.awayTime + 1);
            await until(() => phase() === ContrabandPhase.PACKING);
            expect(text('#seat-4')).toContain('Late');
            expect(text('#last-crossing')).toEqual('Game 1: carol does not call in time and lets alice pass, 0 million smuggled');

            // Then the packing of Carol, absent, gets no more time
            await elapse(LIGHT.packingTime - 1);
            expect(text('#clock')).toEqual('0:01');
        });
    });
});
