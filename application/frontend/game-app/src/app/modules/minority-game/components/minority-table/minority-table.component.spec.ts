import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { SeededRandom } from '@app/modules/commit-reveal/classes/seeded-random';
import { PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { ChatPreferencesService } from '@app/services/chat-preferences/chat-preferences.service';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { getReady } from '@testing/match-start';
import { RevealTimer, revealTimer } from '@testing/reveal-timer';
import { RoomHub } from '@testing/room-hub';
import { choiceFieldOption, textFieldInput } from '@testing/text-field.helper';
import { TestHelper } from '@testing/test.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MGGameSessionType, MinorityPayloads } from '../../classes/game-sessions/minority-messages';
import { MinoritySession } from '../../classes/game-sessions/minority-session';
import { MinorityGameState, MinorityPhase } from '../../classes/rules/minority-game-state';
import { MINORITY_RULES, MinorityRules, MinorityVariant, Vote } from '../../classes/rules/minority-rules';
import { VOTE_REVEAL, VoteReveal } from '../../helpers/vote-reveal';
import { MINORITY_SESSION_OPTIONS, MinorityTableComponent } from './minority-table.component';

/** Two rounds in the score variant: the specs play a game to its end quickly */
const LIGHT: MinorityRules = { ...MINORITY_RULES, rounds: 2 };
const OTHERS: ReadonlyArray<string> = ['bob', 'carol', 'dave'];
const QUESTION = 'Do you like rain?';
const SETTINGS = 'Pick the settings, then click Ready.';
/** The time of the chain past any phase: a claim then counts */
const LATER: number = 1_000_000;
/** The votes revealed hold the table for a turn of the event loop */
const AT_ONCE: VoteReveal = { lead: 0, ballot: 0, stay: 0 };
/** Each step of the votes revealed told apart by its time, no other timer lasting as long */
const HELD: VoteReveal = { lead: 625, ballot: 375, stay: 1625 };
const { YES, NO } = Vote;

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('MinorityTableComponent', { timeout: 30_000 }, () => {
    let hub: RoomHub<MinorityPayloads>;
    let fixture: ComponentFixture<MinorityTableComponent>;
    let others: Map<string, MinoritySession>;
    let rooms: Map<string, Room<MinorityPayloads>>;
    let reveal: VoteReveal;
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
    const of = (name: string): MinoritySession => others.get(name) as MinoritySession;
    const session = (): MinoritySession => TestHelper.cast<{ session(): MinoritySession }>(fixture.componentInstance).session();
    const history = (): ReadonlyArray<string> => fixture.componentInstance.history().map(translated);
    const rows = (): string[] => Array.from(element().querySelectorAll('#standings tbody tr'), (row: Element) =>
        Array.from(row.children, (cell: Element) => cell.textContent?.trim()).join(' '));
    /** A camp of the last vote: its count, its side, then its ballots */
    const camp = (vote: Vote | string): string => [`#camp-${ vote } h3`, `#camp-${ vote } ul`]
        .map((selector: string) => Array.from(element().querySelector(selector)?.children ?? [], (part: Element) => part.textContent?.trim()).join(selector.endsWith('ul') ? ', ' : ' ')).join(': ');
    /** What a seat shows, each part apart */
    const seat = (index: number): string => Array.from(element().querySelector(`#seat-${ index }`)?.children ?? [], (part: Element) => part.textContent?.trim()).join(' ');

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

    /** Alice picks a ballot, then seals it */
    async function vote(label: 'Yes' | 'No'): Promise<void> {
        await click(label);
        await click('Vote');
    }

    /** The table of Alice, Bob, Carol and Dave in the room, Eve watching */
    async function table(): Promise<void> {
        TestBed.configureTestingModule({ 
            providers: [
                { provide: MINORITY_SESSION_OPTIONS, useValue: { rules: LIGHT } }, { provide: VOTE_REVEAL, useValue: reveal }, MatchLeaveWarning,
                { provide: PageVisibilityService, useValue: { visible } }, { provide: ReducedMotionService, useValue: { reduced } },
            ],
        });
        fixture = TestBed.createComponent(MinorityTableComponent);
        const room: Room<MinorityPayloads> = hub.room('alice');
        rooms.set('alice', room);
        fixture.componentRef.setInput('room', room);
        [...OTHERS, 'eve'].forEach((name: string) => {
            const other: Room<MinorityPayloads> = hub.room(name);
            rooms.set(name, other);
            others.set(name, new MinoritySession(other, { rules: LIGHT }));
        });
        await fixture.whenStable();
    }

    /** Alice takes the first seat, the others the next ones */
    async function seated(): Promise<void> {
        await table();
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => status() === SETTINGS && text('#ready-count') === 'Ready: 0/4');
    }

    /** Every player gets ready once each page shows the settings of the first one, Alice the last by her button */
    async function everyoneReady(): Promise<void> {
        const setups = (): string[] => [session(), ...others.values()].map((page: MinoritySession) => JSON.stringify(page.matchStart.setup()));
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

    /** Alice starts the game with the options picked: she asks the first question, the askers drawn first in their candidates */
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
        await until(() => status() === 'Ask a question answered by yes or no.');
    }

    /** Alice types her question, then asks it */
    async function ask(question: string): Promise<void> {
        const input: HTMLInputElement = textFieldInput(element(), 'Your question');
        input.value = question;
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('blur'));
        await fixture.whenStable();
        await click('Ask');
    }

    async function asked(): Promise<void> {
        await ask(QUESTION);
        await until(() => session().game()?.phase() === MinorityPhase.VOTING);
    }

    /** Bob, Carol and Dave vote */
    async function othersVote(votes: ReadonlyArray<Vote>): Promise<void> {
        await Promise.all(votes.map((vote: Vote, index: number) => of(OTHERS[index]).vote(vote)));
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<MinorityPayloads>();
        others = new Map();
        rooms = new Map();
        reveal = AT_ONCE;
        visible = signal(true);
        reduced = signal(false);
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        // The first candidate asks: Alice, then the next player
        vi.spyOn(SeededRandom.prototype, 'below').mockResolvedValue(0);
    });

    afterEach(() => {
        fixture.destroy();
        others.forEach((other: MinoritySession) => other.destroy());
        vi.restoreAllMocks();
    });

    test('should show the seats before the game, and start it once 3 players are seated, with the variant and the time picked', async () => {
        // Given
        await table();

        // Then
        expect(element().querySelectorAll('app-minority-seat')).toHaveLength(8);
        expect(status()).toEqual('0 players seated: the game starts with 3 at least.');
        expect(text('#round')).toEqual('');

        // When
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => status() === SETTINGS);
        await start(['Variant', 'Score'], ['Time to vote', '30 s']);

        // Then
        expect(text('#round')).toEqual('Round 1 of 2');
        expect(text('#variant')).toEqual('Score · votes of 30 s');
        expect(element().querySelector('#stakes')).toBeNull();
        expect(of('eve').setup()).toEqual({ variant: 'score', voteTime: 30 });
        expect(text('#question h2')).toEqual('Round 1 of 2, asked by alice');
        expect(text('#seat-0')).toContain('Asks');
        expect(text('#seat-1')).toContain('0 points');
        expect(text('app-minority-seat:not(#seat-0)')).not.toContain('Asks');
    });

    test('should offer the times to vote, a minute by default, and the elimination variant', async () => {
        // When
        await seated();

        // Then
        expect(['30 s', '1 min', '2 min', '5 min'].map((option: string) => choiceFieldOption(element(), 'Time to vote', option).getAttribute('aria-checked')))
            .toEqual(['false', 'true', 'false', 'false']);

        // When
        await everyoneReady();
        await until(() => session().game() !== null);

        // Then
        expect([text('#round'), text('#variant'), text('#stakes')]).toEqual(['Question 1 · 4 players in', 'Elimination · votes of 1 min', 'Prize pool: 400 million']);
    });

    test('should let the first player seated pick the settings on every page, then start once the last player is ready', async () => {
        // Given
        await seated();
        expect(picked('Variant', 'Elimination')).toEqual(['true', true]);
        getReady(others.values());
        await until(() => text('#ready-count') === 'Ready: 3/4');

        // Then
        expect(readySeats()).toEqual(['seat-1', 'seat-2', 'seat-3']);

        // When
        choiceFieldOption(element(), 'Variant', 'Score').click();
        choiceFieldOption(element(), 'Time to vote', '2 min').click();

        // Then the others are to be ready again, for these settings
        await until(() => text('#ready-count') === 'Ready: 0/4' && of('eve').matchStart.setup().voteTime === 120);
        others.forEach((other: MinoritySession) => expect(other.matchStart.setup()).toEqual({ variant: MinorityVariant.SCORE, voteTime: 120 }));
        expect([picked('Variant', 'Score'), picked('Time to vote', '2 min')]).toEqual([['true', true], ['true', true]]);
        expect([readySeats(), status()]).toEqual([[], SETTINGS]);

        // When
        readyButton()?.click();

        // Then
        await until(() => status() === 'Waiting for bob, carol, dave to be ready.');
        expect([text('#ready-count'), readySeats(), readyButton()?.getAttribute('aria-pressed')]).toEqual(['Ready: 1/4', ['seat-0'], 'true']);

        // When
        getReady(others.values());

        // Then
        await until(() => status() === 'Ask a question answered by yes or no.');
        expect(element().querySelector('#setup, .ready')).toBeNull();
        expect(text('#variant')).toEqual('Score · votes of 2 min');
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
        expect([picked('Variant', 'Elimination'), picked('Time to vote', '1 min')]).toEqual([['true', false], ['true', false]]);

        // When
        of('bob').configure({ variant: MinorityVariant.SCORE, voteTime: 30 });

        // Then
        await until(() => picked('Variant', 'Score')[0] === 'true');
        expect([picked('Variant', 'Score'), picked('Time to vote', '30 s'), picked('Time to vote', '1 min')]).toEqual([['true', false], ['true', false], ['false', false]]);

        // When
        getReady(others.values());
        await until(() => text('#ready-count') === 'Ready: 3/4');
        readyButton()?.click();

        // Then
        await until(() => session().game() !== null);
        expect([element().querySelector('#setup'), session().setup()]).toEqual([null, { variant: MinorityVariant.SCORE, voteTime: 30 }]);
    });

    test('should tell a spectator the players to be ready, then the ones drawing who asks', async () => {
        // Given
        await table();
        expect([element().querySelector('#setup') === null, element().querySelector('#ready-count')]).toEqual([false, null]);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));

        // Then
        await until(() => status() === 'Waiting for bob, carol, dave to be ready.');
        expect([readyButton(), picked('Variant', 'Score')]).toEqual([null, ['false', false]]);

        // When
        of('dave').matchStart.toggle();

        // Then
        await until(() => status() === 'Waiting for bob, carol to be ready.');
        expect([text('#ready-count'), readySeats()]).toEqual(['Ready: 1/3', ['seat-3']]);

        // When
        hub.hold('dave');
        getReady(others.values());

        // Then
        await until(() => status() === 'The players draw who asks: waiting for dave.');
        expect(element().querySelector('#setup, .ready')).toBeNull();
    });

    test('should tell the asker is drawn, until it is', async () => {
        // Given the draw of the asker waits, on every page
        vi.mocked(SeededRandom.prototype.below).mockReturnValue(new Promise(() => undefined));

        // When
        await seated();
        await everyoneReady();

        // Then
        await until(() => status() === 'Drawing the player who asks…');
        expect(text('#question h2')).toEqual('');
    });

    test('should refuse a question holding a link, then show the question asked to every player, its offensive words masked', async () => {
        // Given
        await started();

        // When
        await ask('Did you see www.example.com?');

        // Then
        expect(text('mat-error')).toEqual('No link nor e-mail address in a question');
        expect(hub.types()).not.toContain(MGGameSessionType.QUESTION);

        // When
        await ask('Do you fucking care?');

        // Then
        await until(() => text('#question-text') === '“Do you f****** care?”');
        expect(text('#question h2')).toEqual('Question 1, asked by alice');
        expect(status()).toEqual('Vote yes or no, sealed.');
        expect(history()).toEqual(['Question 1, asked by alice: “Do you f****** care?”']);

        // When the setting of the chat shows them
        TestBed.inject(ChatPreferencesService).hideOffensiveWords.set(false);
        await fixture.whenStable();

        // Then
        expect(text('#question-text')).toEqual('“Do you fucking care?”');
    });

    test('should seal the vote of the local player, then show the count, the majority eliminated, and the standings', async () => {
        // Given
        await started();
        await asked();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        expect(TestHelper.cast<{ inMatch(): boolean }>(fixture.componentInstance).inMatch()).toBe(true);

        // When her commitment waits for the chain
        hub.hold('alice');
        await vote('Yes');

        // Then the status waits for the others only
        await until(() => status() === 'Sealed: waiting for bob, carol, dave.');
        expect(session().awaited()).toContain('alice');

        // When the chain orders it
        hub.release();

        // Then
        await until(() => text('#seat-0').includes('Sealed'));
        expect(status()).toEqual('Sealed: waiting for bob, carol, dave.');
        expect(text('#actions')).toEqual('Your vote, yes, is sealed');

        // When the reveal of Dave waits
        hub.hold('dave');
        await othersVote([YES, YES, NO]);
        await eventually(() => expect(hub.held).toHaveLength(1));
        hub.send(hub.held.splice(0, 1)[0]);

        // Then
        await until(() => status() === 'The votes are revealed…');

        // When
        hub.release();

        // Then
        await until(() => status() === 'The game is over.');
        expect(text('#last-vote')).toEqual('Question 1: 3 yes, 1 no. Eliminated: alice, bob, carol');
        expect(text('#winners')).toEqual('Winner: dave');
        expect(rows()).toEqual([
            'Winner dave Still in 300 million',
            'Place 2 alice Out at question 1 -100 million',
            'Place 2 bob Out at question 1 -100 million',
            'Place 2 carol Out at question 1 -100 million',
        ]);
        expect(text('#seat-3')).toContain('Winner');
        expect(camp('no')).toEqual('No 1 Minority: dave');
        expect(camp('yes')).toEqual('Yes 3 Majority: alice, bob, carol');
        expect(element().querySelector('#winners .badge-loss')).not.toBeNull();
        expect(element().querySelectorAll('#standings .text-app-loss')).toHaveLength(3);
        expect(text('#question h2')).toEqual('Question 1, asked by alice');
        expect(text('#actions')).toEqual('Play again');
        expect(play.mock.calls).toEqual([[SoundEffect.POKER_CARD_TURN, 0], [SoundEffect.GAME_LOST, 0]]);
        expect(TestHelper.cast<{ inMatch(): boolean }>(fixture.componentInstance).inMatch()).toBe(false);

        // When
        await click('Play again');

        // Then
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Game 1: Winner: dave');
        expect(status()).toEqual(SETTINGS);
    });

    test('should count the length of a question without its spaces around, and tell the votes revealed next once the others are sealed', async () => {
        // Given
        await started();

        // When
        await ask('a'.repeat(121));

        // Then
        expect(text('mat-error')).toEqual('120 characters at most');

        // When
        await ask(`  ${ 'a'.repeat(120) }  `);

        // Then
        await until(() => text('#question-text') === `“${ 'a'.repeat(120) }”`);

        // When the others are sealed, the commitment of Alice waiting for the chain
        await othersVote([YES, YES, NO]);
        await until(() => session().game()?.committed().length === 3);
        hub.hold('alice');
        await vote('No');

        // Then
        await until(() => status() === 'The votes are revealed…');
        hub.release();
    });

    test('should tell a tie, then a new question of another player', async () => {
        // Given
        await started();
        await asked();

        // When
        await vote('No');
        await othersVote([YES, NO, YES]);

        // Then
        await until(() => status() === 'bob asks a question…');
        expect(text('#last-vote')).toEqual('Question 1: 2 yes, 2 no. Nobody eliminated: a new question');
        expect(text('#round')).toEqual('Question 2 · 4 players in');
        expect([seat(0), seat(1)]).toEqual(['alice', 'bob Asks']);
        expect([camp(YES), camp(NO)]).toEqual(['Yes 2: bob, dave', 'No 2: alice, carol']);
        expect(history()[0]).toEqual('Question 1: 2 yes, 2 no. Nobody eliminated: a new question');

        // When
        of('bob').ask('Is it late?');

        // Then the count of the question before hides
        await until(() => text('#question-text') === '“Is it late?”');
        expect(text('#last-vote')).toEqual('');
        expect([camp(YES), camp(NO)]).toEqual(['Yes 0: ', 'No 0: ']);
        expect(text('#urn-count')).toEqual('Sealed votes: 0/4');

        // When another tie gives the question back to Alice
        await vote('No');
        await othersVote([YES, NO, YES]);

        // Then her form is new, without an error before she types
        await until(() => status() === 'Ask a question answered by yes or no.');
        expect(textFieldInput(element(), 'Your question').value).toEqual('');
        expect(element().querySelector('mat-error')).toBeNull();
    });

    test('should make the local player eliminated a spectator of the rest of the game', async () => {
        // Given
        await started();
        await asked();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        await othersVote([YES, YES, YES]);
        await until(() => session().game()?.committed().length === 3);

        // When the time of the vote is over, Alice not voting
        hub.time = LATER;
        of('bob').claimTimeout();

        // Then
        await until(() => status() === 'bob asks a question…');
        expect(text('#actions')).toEqual('You are eliminated: follow the rest of the game and the chat.');
        expect(text('#seat-0')).toContain('Eliminated');
        expect(text('#seat-0')).not.toContain('Skipped');
        expect(element().querySelector('#seat-0 .opacity-50')).not.toBeNull();
        expect(text('#round')).toEqual('Question 2 · 3 players in');
        expect(play).toHaveBeenCalledWith(SoundEffect.GAME_LOST, 0);
        expect(TestHelper.cast<{ inMatch(): boolean }>(fixture.componentInstance).inMatch()).toBe(false);
        expect(history()).toEqual(['Question 1: 3 yes, 0 no. Eliminated: alice', 'alice: no vote in time', 'Question 1, asked by alice: “Do you like rain?”']);

        // When
        of('bob').ask('Is it late?');

        // Then
        await until(() => status() === 'Waiting for the votes of bob, carol, dave.');
        expect(button('Yes')).toBeUndefined();
    });

    test('should count the points of the minority over the rounds, then the standings by points', async () => {
        // Given
        await started(['Variant', 'Score']);
        await asked();

        // When
        await vote('Yes');
        await othersVote([YES, NO, NO]);

        // Then
        await until(() => status() === 'bob asks a question…');
        expect(text('#last-vote')).toEqual('Round 1: 2 yes, 2 no. Nobody scores');
        expect(text('#round')).toEqual('Round 2 of 2');

        // When
        of('bob').ask('Is it late?');
        await until(() => status() === 'Vote yes or no, sealed.');
        await vote('Yes');
        await othersVote([YES, YES, NO]);

        // Then
        await until(() => status() === 'The game is over.');
        expect(text('#last-vote')).toEqual('Round 2: 3 yes, 1 no. Points: dave +3');
        expect(text('#round')).toEqual('Round 2 of 2');
        expect(text('#winners')).toEqual('Winner: dave');
        expect(rows()).toEqual(['Winner dave 3 points', 'Place 2 alice 0 points', 'Place 2 bob 0 points', 'Place 2 carol 0 points']);
        expect(element().querySelectorAll('#standings th')).toHaveLength(3);
        expect(text('#seat-3')).toContain('3 points');
        expect(text('#seat-3')).toContain('+3');

        // When
        await click('Play again');

        // Then
        await until(() => fixture.componentInstance.pastResults().length === 1);
        expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Game 1: First place, 3 points: dave');
        // The settings of the former game are kept
        expect([status(), picked('Variant', 'Score')]).toEqual([SETTINGS, ['true', true]]);
    });

    test('should let the host free the first seat, its player away, every seat taken', async () => {
        // Given Alice watches, the others take every seat, the first one last
        hub.sequencer.set('alice');
        await table();
        ['bob', 'carol', 'dave', 'eve'].forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        const more: string[] = ['fred', 'gina', 'hugo', 'ivan'];
        more.forEach((name: string, index: number) => {
            const other: Room<MinorityPayloads> = hub.room(name);
            rooms.set(name, other);
            others.set(name, new MinoritySession(other, { rules: LIGHT }));
            of(name).takeSeat(index === 3 ? 0 : index + 5);
        });
        await until(() => session().tableSeats.taken().length === 8);

        // When
        hub.leave(rooms.get('ivan') as Room<MinorityPayloads>);
        await until(() => button('Free the seat', element().querySelector('#seat-0') as HTMLElement) !== undefined);
        await click('Free the seat', element().querySelector('#seat-0') as HTMLElement);

        // Then
        await until(() => session().tableSeats.taken().length === 7);
    });

    test('should free the seat of a player away, and leave its seat', async () => {
        // Given
        await seated();

        // When
        hub.leave(rooms.get('dave') as Room<MinorityPayloads>);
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

    test('should hear the seats taken and the questions asked, nothing while catching up', async () => {
        // Given
        await table();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When
        await click('Sit here', element().querySelector('#seat-0') as HTMLElement);
        OTHERS.forEach((name: string, index: number) => of(name).takeSeat(index + 1));
        await until(() => status() === SETTINGS);
        await start();
        await asked();

        // Then
        expect(play).toHaveBeenCalledWith(SoundEffect.SEAT_TAKEN, 0);
        expect(play).toHaveBeenCalledWith(SoundEffect.CHESS_TURN_START, 0);
    });

    describe('the votes revealed, holding the table', () => {
        let timer: RevealTimer;

        const seatIds = (): string[] => Array.from(element().querySelectorAll('app-minority-seat'), (shown: Element) => shown.id);

        beforeEach(() => {
            reveal = HELD;
            timer = revealTimer(Object.values(HELD), () => fixture.whenStable());
        });

        /** The time of each step is over, one after the other */
        const elapse = (...delays: ReadonlyArray<number>): Promise<void> => timer.elapse(...delays);

        /** Every step of the 4 votes, up to the verdict */
        const toVerdict = (): Promise<void> => elapse(HELD.lead, HELD.ballot, HELD.ballot, HELD.ballot, HELD.ballot);

        /** Alice asks, and everyone votes: the urn opens */
        async function revealed(mine: 'Yes' | 'No', votes: ReadonlyArray<Vote>, ...picked: ReadonlyArray<[string, string]>): Promise<void> {
            await started(...picked);
            await asked();
            await vote(mine);
            await othersVote(votes);
            await until(() => timer.running !== null);
        }

        test('should draw the ballots one by one, then tell the verdict, the next question waiting for it to be read', async () => {
            // Given
            await seated();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            await start(['Variant', 'Score']);
            await asked();
            play.mockClear();
            await vote('Yes');

            // When
            await othersVote([YES, YES, NO]);
            await until(() => timer.running !== null);

            // Then the urn is open, nothing told
            const urn = (): number => element().querySelectorAll('app-minority-urn .slip').length;
            expect(element().querySelector('app-minority-urn')?.classList).toContain('open');
            expect([urn(), camp(YES), camp(NO)]).toEqual([4, 'Yes 0: ', 'No 0: ']);
            expect(status()).toEqual('The votes are revealed…');
            expect([text('#round'), text('#question h2'), text('#question-text')]).toEqual(['Round 1 of 2', 'Round 1 of 2, asked by alice', `“${ QUESTION }”`]);
            expect([text('#urn-count'), text('#last-vote'), text('#actions')]).toEqual(['', '', '']);
            expect([seat(0), seat(3)]).toEqual(['alice Asks 0 points', 'dave 0 points']);
            expect(element().querySelector('#vote-clock')).toBeNull();
            expect(element().querySelector('app-minority-seat.outline-2')).toBeNull();
            expect(history()).toEqual([`Question 1, asked by alice: “${ QUESTION }”`]);
            expect(play.mock.calls).toEqual([0.625, 1, 1.375, 1.75].map((delay: number) => [SoundEffect.POKER_CARD_TURN, delay]));

            // When Bob asks the next question meanwhile
            await eventually(() => expect(of('bob').canAsk()).toBe(true));
            of('bob').ask('Is it late?');
            await until(() => session().game()?.phase() === MinorityPhase.VOTING);
            await elapse(HELD.lead, HELD.ballot, HELD.ballot, HELD.ballot);

            // Then every ballot is out, the verdict still to come
            expect([urn(), camp(YES), camp(NO)]).toEqual([0, 'Yes 3: alice, bob, carol', 'No 1: dave']);
            expect(text('#last-vote')).toEqual('');

            // When
            await elapse(HELD.ballot);

            // Then
            expect([camp(YES), camp(NO)]).toEqual(['Yes 3 Majority: alice, bob, carol', 'No 1 Minority: dave']);
            expect(text('#last-vote')).toEqual('Round 1: 3 yes, 1 no. Points: dave +3');
            expect(seat(3)).toEqual('dave 3 points+3');
            expect(history()).toEqual(['Round 1: 3 yes, 1 no. Points: dave +3', `Question 1, asked by alice: “${ QUESTION }”`]);
            expect(text('#round')).toEqual('Round 1 of 2');
            expect(button('Yes')).toBeUndefined();

            // When
            await elapse(HELD.stay);

            // Then
            expect(timer.running).toBeNull();
            expect([text('#round'), text('#question-text')]).toEqual(['Round 2 of 2', '“Is it late?”']);
            expect(status()).toEqual('Vote yes or no, sealed.');
            expect(button('Yes')).toBeDefined();
            expect(text('#vote-clock')).not.toEqual('');
            expect(camp(YES)).toEqual('Yes 0: ');
            expect(seat(3)).toEqual('dave 3 points');
        });

        test('should tell the local player eliminated with the verdict only', async () => {
            // Given
            await started();
            await asked();
            await othersVote([YES, YES, YES]);
            await until(() => session().game()?.committed().length === 3);

            // When the time of the vote is over, Alice not voting
            hub.time = LATER;
            of('bob').claimTimeout();
            await until(() => timer.running !== null);

            // Then
            expect(session().eliminated()).toBe(true);
            await elapse(HELD.lead, HELD.ballot, HELD.ballot);
            expect(text('#actions')).toEqual('');
            expect(text('#seat-0')).not.toContain('Eliminated');
            expect(text('#round')).toEqual('Question 1 · 4 players in');

            // When
            await elapse(HELD.ballot);

            // Then a unanimous vote parts no camp
            expect(text('#actions')).toEqual('You are eliminated: follow the rest of the game and the chat.');
            expect(text('#seat-0')).toContain('Eliminated');
            expect(text('#round')).toEqual('Question 1 · 3 players in');
            expect(camp(YES)).toEqual('Yes 3: bob, carol, dave');

            // When the others vote again, Alice following: out already as the urn opens
            await elapse(HELD.stay);
            of('bob').ask('Is it late?');
            await until(() => session().game()?.phase() === MinorityPhase.VOTING);
            await othersVote([YES, YES, YES]);
            await until(() => timer.running !== null);

            // Then
            expect(text('#round')).toEqual('Question 2 · 3 players in');
            expect(text('#seat-0')).toContain('Eliminated');
        });

        test('should keep the end of the game for the last verdict read, a single loss heard then', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            await asked();
            await vote('Yes');

            // When
            await othersVote([YES, YES, NO]);
            await until(() => timer.running !== null);

            // Then
            expect(play.mock.calls.filter(([effect]) => effect === SoundEffect.GAME_LOST)).toEqual([[SoundEffect.GAME_LOST, 3.75]]);
            const waiting = (): void => {
                expect([text('#winners'), rows().length, button('Play again'), button('Leave'), status()]).toEqual(['', 0, undefined, undefined, 'The votes are revealed…']);
                expect(seatIds()).toHaveLength(4);
            };
            waiting();
            await toVerdict();
            waiting();
            expect(text('#actions')).toEqual('');

            // When
            await elapse(HELD.stay);

            // Then
            expect(text('#winners')).toEqual('Winner: dave');
            expect(rows()).toHaveLength(4);
            expect([button('Play again'), button('Leave')]).not.toContain(undefined);
            expect(seatIds()).toHaveLength(8);
        });

        test('should let go of the votes once a new game starts', async () => {
            // Given
            await revealed('No', [YES, YES, YES]);

            // When Bob, who read them, plays again
            of('bob').rematch();

            // Then
            await until(() => status() === SETTINGS);
            expect(timer.running).toBeNull();

            // When
            await start();
            await asked();
            await vote('No');
            await othersVote([YES, YES, YES]);
            await until(() => timer.running !== null);
            await toVerdict();
            await elapse(HELD.stay);

            // Then the first count of the new game was revealed, Alice winning it
            expect(element().querySelector('#winners .badge-win')?.textContent).toEqual('Winner: alice');
        });

        test('should tell the votes at once on a page hidden, and reveal none of them once shown again', async () => {
            // Given
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            await asked();
            await vote('Yes');
            visible.set(false);

            // When
            await othersVote([NO, YES, NO]);

            // Then
            await until(() => status() === 'bob asks a question…');
            expect(play.mock.calls.filter(([effect]) => effect === SoundEffect.POKER_CARD_TURN)).toEqual([[SoundEffect.POKER_CARD_TURN, 0]]);

            // When
            visible.set(true);
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual('bob asks a question…');
        });

        test('should leave the votes once the page hides meanwhile', async () => {
            // Given
            await revealed('Yes', [NO, YES, NO]);
            await elapse(HELD.lead);

            // When
            visible.set(false);
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual('bob asks a question…');
            expect(camp(YES)).toEqual('Yes 2: alice, carol');
        });

        test('should let go of the votes for good, the time of a ballot over as the page hides', async () => {
            // Given
            await revealed('Yes', [NO, YES, NO]);
            const late: RevealTimer['running'] = timer.running;

            // When the timer runs before the page told it of the change
            visible.set(false);
            late?.over();
            await fixture.whenStable();
            visible.set(true);
            await fixture.whenStable();

            // Then
            expect(timer.running).toBeNull();
            expect(status()).toEqual('bob asks a question…');
        });

        test('should keep telling a player out it follows the game, until the last verdict was read', async () => {
            // Given Alice eliminated by the first question
            await started();
            await asked();
            await othersVote([YES, YES, YES]);
            await until(() => session().game()?.committed().length === 3);
            hub.time = LATER;
            of('bob').claimTimeout();
            await until(() => timer.running !== null);
            await elapse(HELD.lead, HELD.ballot, HELD.ballot, HELD.ballot, HELD.stay);
            const follows: string = text('#actions');
            of('bob').ask('Is it late?');
            await until(() => session().game()?.phase() === MinorityPhase.VOTING);

            // When the next one ends the game
            await othersVote([YES, YES, NO]);
            await until(() => timer.running !== null);

            // Then nothing tells it
            expect(session().over()).toBe(true);
            expect(follows).toEqual('You are eliminated: follow the rest of the game and the chat.');
            expect(text('#actions')).toEqual(follows);
            await elapse(HELD.lead, HELD.ballot, HELD.ballot, HELD.ballot);
            expect(text('#actions')).toEqual(follows);

            // When
            await elapse(HELD.stay);

            // Then
            expect(text('#actions')).toEqual('Play again');
            expect(text('#winners')).toEqual('Winner: dave');
        });

        test('should show the ballots and the verdict at once on a page asking for no motion, the time to read them kept', async () => {
            // Given
            reduced.set(true);
            await started();
            const play = vi.spyOn(TestBed.inject(SoundService), 'play');
            await asked();
            await vote('Yes');

            // When
            await othersVote([YES, YES, NO]);
            await until(() => timer.running !== null);

            // Then
            expect(camp(YES)).toEqual('Yes 3 Majority: alice, bob, carol');
            expect(text('#last-vote')).toEqual('Question 1: 3 yes, 1 no. Eliminated: alice, bob, carol');
            expect(text('#winners')).toEqual('');
            expect(play).toHaveBeenCalledWith(SoundEffect.POKER_CARD_TURN, 0);
            expect(play).toHaveBeenCalledWith(SoundEffect.GAME_LOST, 1.625);

            // When
            await elapse(HELD.stay);

            // Then
            expect(text('#winners')).toEqual('Winner: dave');
        });

        test('should reveal the last count only, several ones told in one render', async () => {
            // Given a page frozen while two votes were counted
            await started();
            const game: MinorityGameState = session().game() as MinorityGameState;
            const everyone: ReadonlyArray<number> = [0, 1, 2, 3];

            // When
            for (const [asker, yes] of [[0, 2], [1, 4]]) {
                game.appoint(asker);
                game.askQuestion(asker, `Question of ${ asker }?`);
                everyone.forEach((player: number) => game.commitVote(player));
                everyone.forEach((player: number) => game.revealVote(player, player < yes ? YES : NO));
            }
            await fixture.whenStable();

            // Then
            expect([text('#round'), text('#question-text')]).toEqual(['Question 2 · 4 players in', '“Question of 1?”']);
            expect(history()).toHaveLength(3);

            // When
            await toVerdict();

            // Then
            expect(camp(YES)).toEqual('Yes 4: alice, bob, carol, dave');
            expect(history()).toHaveLength(4);
        });

        test('should reveal nothing of the history of the room to a page joining it, then the votes it sees', async () => {
            // Given
            await revealed('Yes', [NO, YES, NO]);
            fixture.destroy();
            expect(timer.running).toBeNull();

            // When Fay joins
            fixture = TestBed.createComponent(MinorityTableComponent);
            const room: Room<MinorityPayloads> = hub.room('fay');
            fixture.componentRef.setInput('room', room);
            await fixture.whenStable();
            hub.replay(room);

            // Then the last count shows, a tie
            await until(() => status() === 'bob asks a question…');
            expect(timer.running).toBeNull();
            expect(camp(YES)).toEqual('Yes 2: alice, carol');

            // When the next votes are counted, Alice, gone, out of time
            of('bob').ask('Is it late?');
            await eventually(() => expect(of('bob').canVote()).toBe(true));
            await othersVote([YES, YES, NO]);
            await eventually(() => expect(of('bob').game()?.committed()).toHaveLength(3));
            hub.time = LATER;
            of('bob').claimTimeout();
            await until(() => timer.running !== null);

            // Then
            expect(status()).toEqual('The votes are revealed…');
            expect([camp(YES), camp(NO)]).toEqual(['Yes 0: ', 'No 0: ']);
            await elapse(HELD.lead, HELD.ballot, HELD.ballot, HELD.ballot);
            expect(camp(YES)).toEqual('Yes 2 Majority: bob, carol');
        });

        test('should keep the seats of a spectator in their order until the last verdict was read, its winners in green', async () => {
            // Given Alice watches
            await table();
            ['bob', 'carol', 'dave'].forEach((name: string, index: number) => of(name).takeSeat(index));
            await until(() => session().tableSeats.taken().length === 3);
            getReady(others.values());
            await until(() => status() === 'bob asks a question…');
            const playing: ReadonlyArray<string> = ['seat-1', 'seat-2', 'seat-0'];
            expect(seatIds()).toEqual(playing);
            of('bob').ask(QUESTION);
            await until(() => session().game()?.phase() === MinorityPhase.VOTING);

            // When
            await othersVote([YES, YES, NO]);
            await until(() => timer.running !== null);

            // Then
            expect(session().over()).toBe(true);
            expect(seatIds()).toEqual(playing);
            await elapse(HELD.lead, HELD.ballot, HELD.ballot, HELD.ballot);
            expect(seatIds()).toEqual(playing);

            // When
            await elapse(HELD.stay);

            // Then the first free seat comes at the bottom, the one it may take
            expect(seatIds()).toEqual([4, 5, 6, 7, 0, 1, 2, 3].map((index: number) => `seat-${ index }`));
            expect(element().querySelector('#winners .badge-win')?.textContent).toEqual('Winner: dave');
        });
    });

    test('should let the local player change the ballot it picked before it seals it, a new vote starting without any', async () => {
        // Given
        await started();
        await asked();
        const pressed = (): (string | null | undefined)[] => ['Yes', 'No'].map((label: string) => button(label)?.getAttribute('aria-pressed'));
        expect(button('Vote')?.disabled).toBe(true);

        // When
        await click('Yes');
        await click('No');

        // Then nothing is sealed yet
        expect(pressed()).toEqual(['false', 'true']);
        expect(session().myVote()).toBeNull();

        // When
        await click('Vote');
        await until(() => text('#actions') === 'Your vote, no, is sealed');
        await othersVote([YES, NO, YES]);
        await until(() => status() === 'bob asks a question…');
        of('bob').ask('Is it late?');
        await until(() => button('Yes') !== undefined);

        // Then
        expect(pressed()).toEqual(['false', 'false']);
        expect(button('Vote')?.disabled).toBe(true);
    });

    test('should tell a spectator nobody won in the neutral colors', async () => {
        // Given Alice watches
        await table();
        ['bob', 'carol', 'dave'].forEach((name: string, index: number) => of(name).takeSeat(index));
        await until(() => session().tableSeats.taken().length === 3);
        getReady(others.values());
        await until(() => status() === 'bob asks a question…');
        of('bob').ask(QUESTION);
        await until(() => session().game()?.phase() === MinorityPhase.VOTING);

        // When nobody votes
        hub.time = LATER;
        of('bob').claimTimeout();

        // Then
        await until(() => status() === 'The game is over.');
        expect(element().querySelector('#winners .badge-draw')?.textContent).toEqual('No winner: every player left was eliminated');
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

        test('should hurry the local player, then claim the time over, another player asking', async () => {
            // Given
            await started();

            // When
            await elapse(LIGHT.questionTime - 4);

            // Then
            expect(status()).toEqual('Hurry: your time runs out!');
            expect(text('#vote-clock')).toEqual('0:04');
            expect(element().querySelector('#vote-clock')?.classList).toContain('clock-low');

            // When
            hub.time = LATER;
            await elapse(4);

            // Then
            await until(() => status() === 'bob asks a question…');
            expect(element().querySelector('mat-error')).toBeNull();
            expect(history()).toEqual(['Question 1: alice did not ask in time, another player asks']);
            expect(text('#seat-0')).toContain('Skipped');
            expect(text('#vote-clock')).toEqual('1:00');
        });

        test('should claim nothing on a late tick of the clock of a phase closed', async () => {
            // Given the clock of the question
            await started();
            const clock: PhaseClock = TestHelper.cast<{ clock: PhaseClock }>(fixture.componentInstance).clock;
            const clockOfTheQuestion: string = clock.roundKey();
            await asked();

            // When it ticks once the vote opened, before its effect stops it
            clock.timeOut(clockOfTheQuestion);

            // Then
            expect(hub.types()).not.toContain(MGGameSessionType.TIMEOUT);
        });

        test('should close the vote once its time is over, nobody voting: every player eliminated, no winner', async () => {
            // Given
            hub.time = 0;
            await started();
            await asked();

            // When
            hub.time = LATER;
            await elapse(60);

            // Then
            await until(() => status() === 'The game is over.');
            expect(text('#winners')).toEqual('No winner: every player left was eliminated');
            expect(rows()).toEqual([
                'Place 1 alice Out at question 1 -100 million',
                'Place 1 bob Out at question 1 -100 million',
                'Place 1 carol Out at question 1 -100 million',
                'Place 1 dave Out at question 1 -100 million',
            ]);

            // When
            await click('Play again');

            // Then
            await until(() => fixture.componentInstance.pastResults().length === 1);
            expect(pastLine(fixture.componentInstance.pastResults()[0])).toEqual('Game 1: No winner');
        });

        test('should claim again a little later, its claim too early on the time of the chain', async () => {
            // Given
            await started();

            // When the time of the chain stands still
            await elapse(LIGHT.questionTime);

            // Then
            await until(() => session().voidedClaims() === 1);
            expect(text('#vote-clock')).toEqual('0:05');

            // When
            hub.time = LATER;
            await elapse(5);

            // Then
            await until(() => status() === 'bob asks a question…');
        });

        test('should wait longer for a player away', async () => {
            // Given
            await started();
            await asked();

            // When
            hub.leave(rooms.get('dave') as Room<MinorityPayloads>);

            // Then the local player to vote reads its own prompt, then the player away
            await until(() => session().awayPlayers().length === 1);
            expect(status()).toEqual('Vote yes or no, sealed.');
            await vote('Yes');
            await until(() => status() === 'Waiting for dave to come back…');
        });

        test('should wait longer for a player away during the draw', async () => {
            // Given the draw waiting for Dave
            await seated();
            await drawnWithoutDave();
            await until(() => status() === 'The players draw who asks: waiting for dave.');

            // When
            hub.leave(rooms.get('dave') as Room<MinorityPayloads>);
            await until(() => session().awayPlayers().length === 1);
            await elapse(LIGHT.drawTime - 1);

            // Then
            expect(text('#vote-clock')).toEqual(`0:${ LIGHT.awayTime + 1 }`);
        });

        test('should wait longer for a player away late to ask, at the vote', async () => {
            // Given Dave drawn to ask among the 4 players, on every page, then the first candidate; Dave away
            vi.mocked(SeededRandom.prototype.below).mockImplementation((count: number) => Promise.resolve(count === 4 ? 3 : 0));
            await seated();
            await everyoneReady();
            await until(() => status() === 'dave asks a question…');
            hub.leave(rooms.get('dave') as Room<MinorityPayloads>);
            await until(() => session().awayPlayers().length === 1);
            hub.time = LATER;
            await elapse(LIGHT.questionTime + LIGHT.awayTime);
            await until(() => status() === 'Ask a question answered by yes or no.');

            // When
            await asked();
            await vote('Yes');
            await othersVote([YES, NO]);
            await elapse(LIGHT.defaultVoteTime - 1);

            // Then
            expect(text('#vote-clock')).toEqual(`0:${ LIGHT.awayTime + 1 }`);
        });

        test('should give no more time to a vote waiting for a player away already late, its seat skipped still', async () => {
            // Given Dave away, late at the first vote of a score game
            await started(['Variant', 'Score']);
            await asked();
            hub.leave(rooms.get('dave') as Room<MinorityPayloads>);
            await until(() => session().awayPlayers().length === 1);
            await vote('Yes');
            await othersVote([YES, NO]);
            await elapse(LIGHT.defaultVoteTime - 1);
            expect(text('#vote-clock')).toEqual(`0:${ LIGHT.awayTime + 1 }`);
            hub.time = LATER;
            await elapse(LIGHT.awayTime + 1);
            await until(() => status() === 'bob asks a question…');
            expect(text('#seat-3')).toContain('Skipped');

            // When the second vote waits for Dave
            of('bob').ask('Is it late?');
            await until(() => status() === 'Vote yes or no, sealed.');
            await vote('Yes');
            await othersVote([YES, NO]);
            await elapse(LIGHT.defaultVoteTime - 1);

            // Then
            expect(text('#vote-clock')).toEqual('0:01');
            expect(text('#seat-3')).toContain('Skipped');
        });
    });
});
