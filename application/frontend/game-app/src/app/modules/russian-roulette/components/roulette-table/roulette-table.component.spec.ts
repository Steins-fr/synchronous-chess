import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatchLeaveWarning } from '@app/modules/room-layout/match-leave-warning';
import { By } from '@angular/platform-browser';
import { CryptoHelper } from '@app/helpers/crypto.helper';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { TEST_GROUP } from '@testing/sra-test-group';
import { TestHelper } from '@testing/test.helper';
import { pastLine, translated } from '@testing/translatable-text.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { CylinderMessageType, CylinderSpinMessage } from '../../classes/cylinder/cylinder-messages';
import { RoulettePayloads, RRGameSessionType, RussianRouletteSession } from '../../classes/game-sessions/russian-roulette-session';
import { RouletteRules, RUSSIAN_ROULETTE_RULES } from '../../classes/rules/roulette-game';
import { RouletteSeat } from '../../classes/rules/roulette-seat';
import { REVOLVER_HOLD, RevolverFire, RouletteRevolverComponent } from '../roulette-revolver/roulette-revolver.component';
import { ROULETTE_SESSION_OPTIONS, RouletteTableComponent } from './roulette-table.component';

const cipher = new ExponentialElGamal(TEST_GROUP);
/** A short game: 6 chambers, a bullet each */
const SHORT: RouletteRules = { ...RUSSIAN_ROULETTE_RULES, chambers: 6, bullets: 1 };
/** The bullets of the manga in fewer chambers, for the specs to run fast */
const LIGHT: RouletteRules = { ...RUSSIAN_ROULETTE_RULES, chambers: 12 };

type Tamper = (message: AppMessage) => AppMessage;

/** A page discloses another key, refused: the game waits for its key */
const withheldKey: Tamper = (message: AppMessage) => message.type === CylinderMessageType.DISCLOSE ? { ...message, payload: { ...(message.payload as object), secret: '2' } } : message;

/** Bob turns the cylinder backwards: the check finds his spin cheated */
const reversedSpin: Tamper = (message: AppMessage) => message.type === CylinderMessageType.SPIN
    ? { ...message, payload: { ...(message.payload as CylinderSpinMessage), chambers: [...(message.payload as CylinderSpinMessage).chambers].reverse() } }
    : message;

/** Waits for a check: loading the bullets checks their proofs, slower when the specs run in parallel */
const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

// A game loads and spins its cylinder, its proofs checked: slower when the specs run in parallel
describe('RouletteTableComponent', { timeout: 30_000 }, () => {
    let hub: RoomHub<RoulettePayloads>;
    let fixture: ComponentFixture<RouletteTableComponent>;
    let sessions: RussianRouletteSession[];
    let rooms: Map<string, Room<RoulettePayloads>>;

    /** The table of the local participant */
    async function table(name: string, rules: RouletteRules = LIGHT, tamper?: Tamper): Promise<void> {
        // The revolver fires at once: the specs end its animations themselves
        // The warning before leaving a match is provided by the page
        TestBed.configureTestingModule({ providers: [{ provide: ROULETTE_SESSION_OPTIONS, useValue: { cipher, rules } }, { provide: REVOLVER_HOLD, useValue: 0 }, MatchLeaveWarning] });
        fixture = TestBed.createComponent(RouletteTableComponent);
        const room: Room<RoulettePayloads> = hub.room(name, tamper);
        rooms.set(name, room);
        fixture.componentRef.setInput('room', room);
        await fixture.whenStable();
    }

    /** Another participant of the room */
    function participant(name: string, rules: RouletteRules = LIGHT, tamper?: Tamper): RussianRouletteSession {
        const room: Room<RoulettePayloads> = hub.room(name, tamper);
        const session = new RussianRouletteSession(room, { cipher, rules });
        rooms.set(name, room);
        sessions.push(session);
        return session;
    }

    const element = (): HTMLElement => fixture.nativeElement;
    const text = (selector: string): string => element().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const status = (): string => text('output');
    /** The session of the page */
    const session = (): RussianRouletteSession => fixture.componentInstance['session']();
    /** The button of the local player ready, none for a spectator */
    const readyButton = (): HTMLButtonElement | null => element().querySelector<HTMLButtonElement>('#ready');
    /** The seats showing their player ready, the top one first */
    const readySeats = (): ReadonlyArray<string> => ['seat-top', 'seat-bottom'].filter((seat: string) => element().querySelector(`#${ seat } .ready`) !== null);
    const button = (label: string | RegExp): HTMLButtonElement | undefined => Array.from(element().querySelectorAll<HTMLButtonElement>(':scope > section > div > div > button'))
        .find((candidate: HTMLButtonElement) => typeof label === 'string' ? candidate.textContent?.trim() === label : label.test(candidate.textContent?.trim() ?? ''));
    const revolver = (): RouletteRevolverComponent => fixture.debugElement.query(By.directive(RouletteRevolverComponent)).componentInstance;
    const chamber = (index: number): HTMLButtonElement => element().querySelectorAll<HTMLButtonElement>('app-roulette-cylinder button')[index];
    /** The moves of the game, as the history of the room shows them: the latest first */
    const history = (): ReadonlyArray<string> => fixture.componentInstance.history().map(translated);
    /** The former games, as the history of the room shows them: the latest first */
    const pastGames = (): ReadonlyArray<string> => fixture.componentInstance.pastResults().map(pastLine);

    /** The animations of the table end, as the browser runs them: the shot of the revolver, the chips flying, the stamp of a pass */
    function animationsEnd(): void {
        element().querySelectorAll('.revolver-body, .chip-flight, .pass-stamp').forEach((animated: Element) => animated.dispatchEvent(new Event('animationend')));
    }

    async function until(check: () => boolean): Promise<void> {
        await eventually(async () => {
            animationsEnd();
            await fixture.whenStable();
            expect(check(), `status: ${ status() } | bottom: ${ text('#seat-bottom') } | last: ${ text('#last-move') } | badge: ${ text('.badge') } | top: ${ text('#seat-top') }`).toBe(true);
        });
    }

    async function click(label: string | RegExp): Promise<void> {
        (button(label) as HTMLButtonElement).click();
        await fixture.whenStable();
    }

    /** Both players seated get ready, once every page shows them: the game starts, its cylinder to load */
    async function bothReady(pages: ReadonlyArray<RussianRouletteSession>): Promise<void> {
        await eventually(() => pages.forEach((page: RussianRouletteSession) => expect(page.matchStart.players()).toHaveLength(2)));
        getReady(pages);
        await eventually(() => pages.forEach((page: RussianRouletteSession) => expect(page.started()).toBe(true)));
    }

    /** Alice, the local player, sits at the bottom of her table, on the first seat; Bob on the second one, both ready: the players load */
    async function seated(rules?: RouletteRules, tampers: { alice?: Tamper; bob?: Tamper } = {}): Promise<RussianRouletteSession> {
        await table('alice', rules, tampers.alice);
        const bob: RussianRouletteSession = participant('bob', rules, tampers.bob);
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([session(), bob]);
        await until(() => status().startsWith('Pick the chambers'));
        return bob;
    }

    /** Both players load their bullets: the game waits for the player drawn */
    async function started(rules: RouletteRules = LIGHT, tampers: { alice?: Tamper; bob?: Tamper } = {}): Promise<RussianRouletteSession> {
        const bob: RussianRouletteSession = await seated(rules, tampers);
        // Bullets no reversed spin keeps: a spin cheated is found
        bob.load(rules.bullets === 1 ? [1] : [6, 8, 11].slice(0, rules.bullets));
        [0, 1, 3].slice(0, rules.bullets).forEach((index: number) => chamber(index).click());
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.' || status() === 'bob shoots or passes…');
        return bob;
    }

    /** The draw gives the first move to Alice: the random parts of both players are the same, drawing the first seat */
    function aliceFirst(): void {
        vi.spyOn(CryptoHelper, 'randomHex').mockReturnValue('0'.repeat(32));
    }

    /** Alice to act: Bob passes when he plays first */
    async function aliceToAct(bob: RussianRouletteSession): Promise<void> {
        if (bob.myTurn()) {
            bob.pass();
        }
        await until(() => status() === 'Your turn: shoot, or pass.');
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<RoulettePayloads>();
        sessions = [];
        rooms = new Map();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        fixture.destroy();
        sessions.forEach((session: RussianRouletteSession) => session.destroy());
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    test('should place the revolver again once the table is resized, and stop observing it once destroyed', async () => {
        // Given
        const observers: Array<{ resize: () => void; disconnect: ReturnType<typeof vi.fn>; targets: Element[] }> = [];
        vi.stubGlobal('ResizeObserver', class {
            public readonly disconnect = vi.fn();
            private readonly targets: Element[] = [];

            public constructor(resize: () => void) {
                observers.push({ resize, disconnect: this.disconnect, targets: this.targets });
            }

            public observe(target: Element): void {
                this.targets.push(target);
            }

            public unobserve(): void {
                // The spec resizes the table only
            }
        });
        await seated();
        const placing = vi.spyOn(TestHelper.cast<{ revolverPoint(): unknown }>(fixture.componentInstance), 'revolverPoint');
        const tableObserver = observers.find(({ targets }) => targets.includes(element().querySelector('section') as Element));

        // When
        tableObserver?.resize();
        await fixture.whenStable();

        // Then
        expect(placing).toHaveBeenCalled();

        // When
        fixture.destroy();

        // Then
        expect(tableObserver?.disconnect).toHaveBeenCalled();
    });

    test('should seat the participants on the free seats, start once both are ready, then let the player pick and load its bullets', async () => {
        // Given the cylinder of the manga
        await table('alice', RUSSIAN_ROULETTE_RULES);
        const bob: RussianRouletteSession = participant('bob', RUSSIAN_ROULETTE_RULES);

        // Then: a single seat to take, at the bottom of the table
        expect(status()).toEqual('Waiting for two players to sit.');
        expect(text('#seat-top')).toEqual('Free seat');
        expect(text('#seat-bottom')).toEqual('Free seatSit here');
        expect(text('#bank')).toEqual('Bank: 0');
        expect(text('#table-chips')).toEqual('Table: 0 chips');
        expect([element().querySelector('#setup') !== null, readyButton(), text('#ready-count')]).toEqual([true, null, '']);

        // When
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => text('#ready-count') === 'Ready: 0/1');

        // Then the table still waits for a player
        expect(status()).toEqual('Waiting for two players to sit.');

        // When
        bob.takeSeat(RouletteSeat.TWO);
        await until(() => text('#ready-count') === 'Ready: 0/2');

        // Then
        expect(status()).toEqual('Click Ready when you want to start.');
        expect(text('#seat-bottom')).toEqual('alice150 chips0 deathsLeave the seat');
        expect(text('#seat-top')).toEqual('bob150 chips0 deaths');
        expect(readySeats()).toEqual([]);
        // No cylinder to load yet, nor game to leave
        expect([button(/^Load/), element().querySelector('app-roulette-cylinder button')]).toEqual([undefined, null]);
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(false);

        // When Alice is ready
        readyButton()?.click();
        await until(() => text('#ready-count') === 'Ready: 1/2');

        // Then
        expect(status()).toEqual('Waiting for bob to be ready.');
        expect([readySeats(), readyButton()?.getAttribute('aria-pressed')]).toEqual([['seat-bottom'], 'true']);

        // When she withdraws, Bob ready
        readyButton()?.click();
        await until(() => text('#ready-count') === 'Ready: 0/2');
        bob.matchStart.toggle();
        await until(() => text('#ready-count') === 'Ready: 1/2');

        // Then
        expect(status()).toEqual('Click Ready when you want to start.');
        expect([readySeats(), readyButton()?.getAttribute('aria-pressed')]).toEqual([['seat-top'], 'false']);

        // When
        readyButton()?.click();
        await until(() => status() === 'Pick the chambers of your 3 bullets, then load them.');

        // Then the game is started, both players loading in their time
        expect([element().querySelector('#setup'), readyButton(), readySeats()]).toEqual([null, null, []]);
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(true);
        expect(text('#seat-bottom')).toEqual('alice150 chips0 deaths45 s');
        expect(text('#seat-top')).toEqual('bob150 chips0 deaths45 s');
        expect(button('Load (0/3)')?.disabled).toBe(true);
        // The cylinder to load lies beside the revolver, larger, in the room of the chips of the table
        expect(element().querySelector('app-roulette-cylinder')?.parentElement?.querySelector('div')?.classList).toContain('w-36');
        expect(element().querySelector('app-roulette-cylinder')?.classList).toContain('large');
        expect(element().querySelector('#table-chips')?.parentElement?.classList).toContain('hidden');

        // When
        [0, 5, 9].forEach((index: number) => chamber(index).click());
        await fixture.whenStable();

        // Then
        expect(button('Load (3/3)')?.disabled).toBe(false);

        // When
        await click('Load (3/3)');
        await until(() => status() === 'Waiting for bob to load…');

        // Then the bullets of Alice show until the spins
        expect(Array.from(element().querySelectorAll('app-roulette-cylinder [role="img"]'), (chamberView: Element) => chamberView.getAttribute('aria-label'))
            .filter((label: string | null) => label?.endsWith('your bullet'))).toEqual(['Chamber 1: your bullet', 'Chamber 6: your bullet', 'Chamber 10: your bullet']);
        expect(text('#seat-top')).toContain('45 s');

        // When
        bob.load([1, 2, 3]);

        // Then
        await until(() => status() === 'Your turn: shoot, or pass.' || status() === 'bob shoots or passes…');
        expect(element().querySelectorAll('app-roulette-cylinder [role="img"]')).toHaveLength(24);
        expect(text('app-roulette-cylinder')).toEqual('');
    });

    test('should tell the players the cylinder waits for, and a spectator the players placing their bullets', async () => {
        // Given Carol watching
        await table('carol');
        const alice: RussianRouletteSession = participant('alice');
        const bob: RussianRouletteSession = participant('bob');
        alice.takeSeat(RouletteSeat.ONE);
        bob.takeSeat(RouletteSeat.TWO);

        // Then
        await until(() => status() === 'Waiting for alice, bob to be ready.');
        expect([readyButton(), text('#ready-count')]).toEqual([null, 'Ready: 0/2']);

        // When
        alice.matchStart.toggle();

        // Then
        await until(() => status() === 'Waiting for bob to be ready.');
        expect([readySeats(), text('#ready-count')]).toEqual([['seat-bottom'], 'Ready: 1/2']);

        // When
        bob.matchStart.toggle();

        // Then
        await until(() => status() === 'The players pick the chambers of their bullets.');
        expect(button(/^Load/)).toBeUndefined();
        expect([element().querySelector('#setup'), readySeats()]).toEqual([null, []]);
        expect(text('#seat-bottom')).toContain('45 s');
        expect(text('#seat-top')).toContain('45 s');

        // When
        alice.load([0, 1, 3]);

        // Then
        await until(() => status() === 'Waiting for bob to load…');

        // When Alice is late to load
        hub.hold('alice');
        bob.load([6, 8, 11]);

        // Then
        await until(() => status() === 'Loading the bullets: alice…');

        // When Bob is late to spin
        hub.release();
        hub.hold('bob');

        // Then
        await until(() => status() === 'Spinning the cylinder: bob…');
        hub.release();
        await until(() => / shoots or passes…$/.test(status()));
    });

    test('should play a game with the buttons, the moves told, until its result', async () => {
        // Given
        const bob: RussianRouletteSession = await started(SHORT);
        await aliceToAct(bob);

        // Then leaving the page asks to confirm
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(true);

        // Then the cylinder spun lies beside the revolver, smaller, the chips of the table below them
        expect(element().querySelector('app-roulette-cylinder')?.parentElement?.querySelector('div')?.classList).toContain('w-36');
        expect(element().querySelector('app-roulette-cylinder')?.classList).not.toContain('large');
        expect(element().querySelector('#table-chips')?.parentElement?.classList).not.toContain('hidden');

        // When
        await click(/^Pass/);
        await until(() => bob.myTurn());

        // Then
        expect(text('#last-move')).toMatch(/^alice passes: [12] chips? on the table\.$/);
        expect(text('#table-chips')).toMatch(/^Table: [13] chips?$/);

        // When
        bob.shoot();
        await until(() => text('#last-move').startsWith('bob fires chamber 1'));
        while (session().game().result() === null) {
            await until(() => button('Shoot') !== undefined || bob.myTurn() || session().game().result() !== null);
            if (button('Shoot')) {
                await click('Shoot');
            } else if (bob.myTurn()) {
                bob.shoot();
            }
            await until(() => !bob.sending() && !session().sending());
        }

        // Then
        await until(() => text('p.muted-note') === 'The cylinder was fair.');
        expect(text('.badge')).toMatch(/^(alice|bob) wins the game: [01] against [12] deaths?, with \d+ chips\.$|^Draw/);
        expect(history().length).toBeGreaterThan(2);
        expect(button('Play again')).toBeDefined();

        // When
        await click('Play again');
        await until(() => status() === 'Click Ready when you want to start.');

        // Then the table waits for both players
        expect([readyButton()?.disabled, text('#ready-count'), button('Play again')]).toEqual([false, 'Ready: 0/2', undefined]);
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(false);
        expect(pastGames()).toEqual([expect.stringMatching(/^Game 1: .+ The cylinder was fair\.$/)]);
        expect(text('.badge')).toEqual('');

        // When
        await bothReady([session(), bob]);

        // Then
        await until(() => status().startsWith('Pick the chambers'));
    });

    test('should play the sounds of the table: the seats taken, the bullets put and loaded, the spin, the hammer, the shot and the chips', async () => {
        // Given: the spins turn the cylinder by 0, Alice plays first, the first chamber holding her bullet
        fixedCylinder();
        await table('alice');
        const sounds: SoundService = TestBed.inject(SoundService);
        const play = vi.spyOn(sounds, 'play');
        const stopSpin = vi.fn();
        const loop = vi.spyOn(sounds, 'loop').mockReturnValue(stopSpin);
        // The audio started by a gesture: jsdom has no Web Audio
        TestHelper.cast<{ isStarted: WritableSignal<boolean> }>(sounds).isStarted.set(true);
        const played = (): ReadonlyArray<unknown> => play.mock.calls.map(([sound]) => sound);
        const bob: RussianRouletteSession = participant('bob');

        // When
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => played().length === 1);
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([session(), bob]);
        await until(() => status().startsWith('Pick the chambers'));

        // Then
        expect(played()).toEqual([SoundEffect.SEAT_TAKEN, SoundEffect.SEAT_TAKEN]);

        // When both players load, Alice picking her chambers: the load of Bob waits for her key
        play.mockClear();
        bob.load([6, 8, 11]);
        [0, 1, 3].forEach((index: number) => chamber(index).click());
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');

        // Then: a bullet put in each chamber, the loads, the cylinder turned while spun
        expect(played().slice(0, 3)).toEqual([SoundEffect.ROULETTE_BULLET, SoundEffect.ROULETTE_BULLET, SoundEffect.ROULETTE_BULLET]);
        expect(played().slice(3)).toContain(SoundEffect.ROULETTE_LOAD);
        expect(new Set(played().slice(3))).toEqual(new Set([SoundEffect.ROULETTE_LOAD]));
        expect(loop).toHaveBeenCalledExactlyOnceWith(SoundEffect.ROULETTE_SPIN);
        expect(stopSpin).toHaveBeenCalledOnce();

        // When
        play.mockClear();
        await click('Shoot');
        await until(() => text('#last-move').startsWith('alice fires chamber 1'));

        // Then: the revolver rises before Alice, fires her bullet, then the chips of her death fly to Bob
        expect(played()).toEqual([SoundEffect.ROULETTE_COCK, SoundEffect.ROULETTE_SHOT, SoundEffect.CHIPS]);
    });

    test('should play the chips of a shot over once the page is hidden, without their flights', async () => {
        // Given: Bob shooting, after a pass of Alice on the table, the revolver fired on the visible page
        const bob: RussianRouletteSession = await started(SHORT);
        await aliceToAct(bob);
        await click(/^Pass/);
        await until(() => status() === 'bob shoots or passes…' && bob.myTurn());
        bob.shoot();
        await eventually(async () => {
            await fixture.whenStable();
            expect(fixture.componentInstance['blasted']()).toBe(true);
        });
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When: the page hidden, the shot over
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        animationsEnd();
        await fixture.whenStable();

        // Then: the chips heard, none flying
        expect(play).toHaveBeenCalledWith(SoundEffect.CHIPS);
        expect(element().querySelector('.chip-flight')).toBeNull();
    });

    test('should play no chips of an empty chamber shot without chips on the table, once the page is hidden', async () => {
        // Given the first chambers empty, Alice playing first, her shot fired on the visible page
        fixedCylinder();
        const bob: RussianRouletteSession = await seated(SHORT);
        bob.load([3]);
        chamber(2).click();
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');
        await click('Shoot');
        await eventually(async () => {
            await fixture.whenStable();
            expect(fixture.componentInstance['blasted']()).toBe(true);
        });
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When: the page hidden, the shot over
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        animationsEnd();
        await fixture.whenStable();

        // Then
        expect(text('#last-move')).toEqual('alice fires chamber 1: empty.');
        expect(play).not.toHaveBeenCalledWith(SoundEffect.CHIPS);
    });

    test('should play the moves at once on a page hidden before them: the chamber fired, then the chips, without their flights', async () => {
        // Given the first chamber empty, the second one holding the bullet of Alice, Alice playing first, the page hidden
        fixedCylinder();
        const bob: RussianRouletteSession = await seated(SHORT);
        bob.load([4]);
        chamber(1).click();
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const played = (): ReadonlyArray<unknown> => play.mock.calls.map(([sound]) => sound);
        const flights = vi.spyOn(fixture.componentInstance['chipFlights'](), 'launch');
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        await fixture.whenStable();

        // When Alice shoots an empty chamber, no chip on the table
        await click('Shoot');
        await until(() => text('#last-move') === 'alice fires chamber 1: empty.');

        // Then: the hammer, the click, no chips
        expect(played()).toEqual([SoundEffect.ROULETTE_COCK, SoundEffect.ROULETTE_CLICK]);

        // When Bob passes, once his page knows it is his turn
        play.mockClear();
        await until(() => bob.myTurn());
        bob.pass();
        await until(() => text('#last-move') === 'bob passes: 1 chip on the table.');

        // Then
        expect(played()).toEqual([SoundEffect.CHIPS]);

        // When Alice shoots her bullet
        play.mockClear();
        await click('Shoot');
        await until(() => text('#last-move').startsWith('alice fires chamber 2'));

        // Then: the hammer, the shot, then the chips of her death and of the table at once
        expect(played()).toEqual([SoundEffect.ROULETTE_COCK, SoundEffect.ROULETTE_SHOT, SoundEffect.CHIPS]);

        // When the players pass until the 5th pass in a row reveals the next chamber, empty
        play.mockClear();
        await passUntilRevealed(bob);

        // Then: the chips of each pass heard once, at once, the 5th one taking the table to the bank included
        expect(played().filter((sound: unknown) => sound === SoundEffect.CHIPS)).toHaveLength(5);
        expect(played().filter((sound: unknown) => sound !== SoundEffect.CHIPS)).toEqual([SoundEffect.ROULETTE_COCK, SoundEffect.ROULETTE_CLICK]);
        expect(play.mock.calls.every(([, delay]) => delay === undefined)).toBe(true);
        expect(flights).not.toHaveBeenCalled();
        expect(element().querySelector('.chip-flight')).toBeNull();
    });

    test('should fire nothing once the revolver fires a shot the table ended already', async () => {
        // Given: a game started, no chamber firing
        aliceFirst();
        await started();
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');

        // When: the timer of a shot ended meanwhile fires
        revolver().blast.emit();
        await fixture.whenStable();

        // Then
        expect(fixture.componentInstance['blasted']()).toBe(false);
        expect(play).not.toHaveBeenCalled();
    });

    test('should play no sound of the history of the room to a participant joining late, then the moves made live', async () => {
        // Given: a game loaded and spun, Alice playing first, the first chamber holding her bullet
        fixedCylinder();
        const alice: RussianRouletteSession = participant('alice');
        const bob: RussianRouletteSession = participant('bob');
        alice.takeSeat(RouletteSeat.ONE);
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([alice, bob]);
        alice.load([0, 1, 3]);
        bob.load([6, 8, 11]);
        await eventually(() => expect(alice.game().first()).not.toBeNull());

        // When Carol joins, the chain giving her its history
        await table('carol');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        hub.replay(fixture.componentInstance.room());
        await until(() => session().game().first() !== null);

        // Then
        expect(play).not.toHaveBeenCalled();

        // When Alice shoots, live
        const flights = vi.spyOn(fixture.componentInstance['chipFlights'](), 'launch');
        alice.shoot();
        await until(() => text('#last-move').startsWith('alice fires chamber 1'));

        // Then: the revolver rises before Alice, fires her bullet, then the chips of her death fly to Bob
        expect(play.mock.calls.map(([sound]) => sound)).toEqual([SoundEffect.ROULETTE_COCK, SoundEffect.ROULETTE_SHOT, SoundEffect.CHIPS]);
        expect(flights).toHaveBeenCalledWith([expect.objectContaining({ amount: LIGHT.death })]);
    });

    test('should play the moves made live from the table the history of the room left, both applied in a single render', async () => {
        // Given: a game loaded and spun, Alice playing first, her pass the latest move
        aliceFirst();
        const alice: RussianRouletteSession = participant('alice');
        const bob: RussianRouletteSession = participant('bob');
        alice.takeSeat(RouletteSeat.ONE);
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([alice, bob]);
        alice.load([0, 1, 3]);
        bob.load([6, 8, 11]);
        await eventually(() => expect(alice.game().first()).not.toBeNull());
        alice.pass();
        await eventually(() => expect(bob.myTurn()).toBe(true));
        await table('carol');
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const flights = vi.spyOn(fixture.componentInstance['chipFlights'](), 'launch');

        // When Carol gets the history of the room, Bob passing right after it: his pass applies with the one of Alice
        hub.replay(fixture.componentInstance.room());
        bob.pass();
        await until(() => text('#last-move').startsWith('bob passes'));

        // Then: none of the history heard nor flying, the pass of Bob played from the table it left
        expect(play.mock.calls.map(([sound]) => sound)).toEqual([SoundEffect.CHIPS]);
        expect(flights).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ amount: 2 })]);
    });

    /** Every random draw of the players is the same: the spins turn the cylinder by 0, and Alice plays first */
    function fixedCylinder(): void {
        aliceFirst();
        vi.spyOn(CryptoHelper, 'randomBigInt').mockReturnValue(0n);
    }

    /** The players pass by turns, until the 5th pass in a row reveals the next chamber */
    async function passUntilRevealed(bob: RussianRouletteSession): Promise<void> {
        const revealed: number = session().game().chambers().length;
        while (session().game().chambers().length === revealed) {
            const moves: number = session().game().actions().length;
            // The button of the next move shows once the chamber revealed is shown
            await until(() => bob.myTurn() || button(/^Pass/) !== undefined);
            if (bob.myTurn()) {
                bob.pass();
            } else {
                await click(/^Pass/);
            }
            await until(() => session().game().actions().length > moves && (bob.myTurn() || button(/^Pass/) !== undefined || session().game().revealing() !== null || session().over()));
            await until(() => session().game().revealing() === null);
        }
        await until(() => !/is revealed…$/.test(status()));
    }

    test('should tell the 5th pass in a row, the bank taking the table and the next chamber revealed', async () => {
        // Given
        fixedCylinder();
        const bob: RussianRouletteSession = await seated(SHORT);
        bob.load([1]);
        chamber(2).click();
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');

        // When
        await click(/^Pass/);

        // Then the pass is stamped on the seat of Alice, its chip flying to the table
        await eventually(async () => {
            await fixture.whenStable();
            expect(text('#seat-bottom .pass-stamp')).toEqual('Pass (1)');
        });
        const flight: Element = element().querySelector('.chip-flight') as Element;

        // When a chip inside the flight ends its own animation, then the flight is cancelled
        flight.querySelector('.chip')?.dispatchEvent(new Event('animationend', { bubbles: true }));
        await fixture.whenStable();
        expect(element().querySelectorAll('.chip-flight')).toHaveLength(1);
        flight.dispatchEvent(new Event('animationcancel'));
        await fixture.whenStable();

        // Then the chips landed
        expect(element().querySelectorAll('.chip-flight')).toHaveLength(0);

        // When
        await passUntilRevealed(bob);

        // Then
        expect(text('#bank')).toEqual('Bank: 31');
        expect(text('#last-move')).toEqual('The 5th pass of alice reveals chamber 1: empty.');
        expect(history()[1]).toEqual('alice passes, 16 chips: the 5th pass in a row, the bank takes the table.');

        // When
        await passUntilRevealed(bob);

        // Then
        expect(text('#last-move')).toEqual('The 5th pass of bob reveals chamber 2: a bullet, spent.');
    });

    test('should end a shot still firing once the next one comes', async () => {
        // Given Alice shooting, her shot still firing on her table
        aliceFirst();
        const bob: RussianRouletteSession = await started({ ...SHORT, chambers: 4 });
        await click('Shoot');
        await eventually(async () => {
            await fixture.whenStable();
            expect(bob.myTurn() || bob.over()).toBe(true);
        });
        expect(status()).toEqual('Chamber 1 fires…');
        const first: Readonly<RevolverFire> | null = revolver().shot();

        // When Bob shoots meanwhile
        if (bob.myTurn()) {
            bob.shoot();
        }

        // Then the shot of Alice is over, the one of Bob firing: a new shot for the revolver, whatever its chamber
        await eventually(async () => {
            await fixture.whenStable();
            expect(['Chamber 2 fires…', '']).toContain(status());
        });
        if (status() !== '') {
            expect(revolver().shot()).not.toBe(first);
            expect(revolver().shot()).not.toBeNull();
        }
        await until(() => /fires chamber 2|fires chamber 1/.test(text('#last-move')));
    });

    test('should send the bank the chips of the passes played together, the 5th in a row among them', async () => {
        // Given
        aliceFirst();
        await started(SHORT);
        const step: number = session().step();
        hub.hold('alice');
        hub.hold('bob');

        // When the 5 passes reach the page at once
        ['alice', 'bob', 'alice', 'bob', 'alice'].forEach((name: string, index: number) =>
            rooms.get(name)?.transmitMessage(RRGameSessionType.PASS, { game: 0, step: step + index }));
        hub.release();

        // Then the chips of the 5 passes fly to the bank
        await eventually(async () => {
            await fixture.whenStable();
            expect(fixture.componentInstance['chipFlights']()['flights']().map(({ amount }) => amount)).toEqual([1, 2, 4, 8, 16, 31]);
        });
    });

    test('should play the chips flying to the table and to the bank once, at once, when the user asks for less motion', async () => {
        // Given
        TestBed.configureTestingModule({ providers: [{ provide: ReducedMotionService, useValue: { reduced: signal(true) } }] });
        aliceFirst();
        await started(SHORT);
        const play = vi.spyOn(TestBed.inject(SoundService), 'play');
        const step: number = session().step();
        hub.hold('alice');
        hub.hold('bob');

        // When the 5 passes reach the page at once, the bank taking the table later
        ['alice', 'bob', 'alice', 'bob', 'alice'].forEach((name: string, index: number) =>
            rooms.get(name)?.transmitMessage(RRGameSessionType.PASS, { game: 0, step: step + index }));
        hub.release();
        await eventually(async () => {
            await fixture.whenStable();
            expect(fixture.componentInstance['chipFlights']()['flights']()).toHaveLength(6);
        });

        // Then
        expect(play.mock.calls.filter(([sound]) => sound === SoundEffect.CHIPS)).toEqual([[SoundEffect.CHIPS, 0]]);
    });

    test('should forget the chambers picked for a cylinder once another one comes', async () => {
        // Given
        const bob: RussianRouletteSession = await seated();
        chamber(0).click();
        chamber(1).click();
        await fixture.whenStable();
        expect(chamber(0).getAttribute('aria-pressed')).toEqual('true');

        // When Alice frees the seat of Bob away, then he sits again: a new cylinder once both are ready
        hub.leave(rooms.get('bob') as Room<RoulettePayloads>);
        await until(() => text('#seat-top button') === 'Free the seat');
        (element().querySelector('#seat-top button') as HTMLButtonElement).click();
        await until(() => status() === 'Waiting for two players to sit.');
        hub.back(rooms.get('bob') as Room<RoulettePayloads>);
        await eventually(() => expect(bob.seats()).toEqual(['alice', null]));
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([session(), bob]);
        await until(() => status().startsWith('Pick the chambers'));

        // Then
        expect(chamber(0).getAttribute('aria-pressed')).toEqual('false');
        expect(chamber(1).getAttribute('aria-pressed')).toEqual('false');
    });

    test('should stop spinning the cylinder of a game lost on time while loaded, and end no shot without one', async () => {
        // Given Alice's page not loading her bullets, her key in the chain
        const bob: RussianRouletteSession = await seated();
        bob.load([6, 8, 11]);
        hub.hold('alice');
        [0, 1, 3].forEach((index: number) => chamber(index).click());
        await fixture.whenStable();
        await click('Load (3/3)');
        await eventually(() => expect(hub.held.map(({ type }) => type)).toContain(CylinderMessageType.KEY));
        hub.held.splice(0).forEach((message: AppMessage) => hub.send(message));
        await until(() => fixture.componentInstance['spinning']());
        expect(fixture.componentInstance['loaded']()).toEqual([0, 1, 3]);

        // When Bob claims the time of her page
        await eventually(() => expect(bob.awaited()).toEqual([{ seat: RouletteSeat.ONE, own: false }]));
        bob.claimTimeout();

        // Then
        await until(() => text('.badge') === 'alice ran out of time: bob wins the game.');
        expect(fixture.componentInstance['spinning']()).toBe(false);
        expect(fixture.componentInstance['loaded']()).toEqual([]);
        expect(() => fixture.componentInstance['fired']()).not.toThrow();
        hub.held.splice(0);
    });

    test('should give the table to the shooter of an empty chamber, its chips flying to its seat', async () => {
        // Given the first chambers empty, Alice passing
        fixedCylinder();
        const bob: RussianRouletteSession = await seated(SHORT);
        bob.load([3]);
        chamber(2).click();
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');
        await click('Pass (1)');
        await until(() => bob.myTurn());

        // When
        bob.shoot();

        // Then
        await until(() => text('#last-move') === 'bob fires chamber 1: empty, and takes 1 chip.');
        expect(text('#seat-top')).toContain('151 chips');
    });

    test('should tell the shot of an empty chamber without chips on the table', async () => {
        // Given the first chambers empty, Alice playing first
        fixedCylinder();
        const bob: RussianRouletteSession = await seated(SHORT);
        bob.load([3]);
        chamber(2).click();
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');

        // When
        await click('Shoot');

        // Then
        await until(() => text('#last-move') === 'alice fires chamber 1: empty.');
    });

    test('should tell a chamber of two bullets revealed', async () => {
        // Given both players loading the first chamber
        fixedCylinder();
        const bob: RussianRouletteSession = await seated(SHORT);
        bob.load([0]);
        chamber(0).click();
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');

        // When
        await passUntilRevealed(bob);

        // Then the game is over, its 2 bullets spent
        expect(text('#last-move')).toEqual('The 5th pass of alice reveals chamber 1: two bullets, spent.');
        await until(() => text('.badge') !== '');
    });

    test('should make the player shoot when it can not pay the pass', async () => {
        // Given no chip
        aliceFirst();
        await started({ ...SHORT, stack: 0 });

        // When
        await until(() => status() === 'Your turn: shoot, or pass.');

        // Then
        expect(button(/^Pass/)?.disabled).toBe(true);
    });

    test('should act once on a second click, or a click on a button hidden meanwhile', async () => {
        // Given
        const bob: RussianRouletteSession = await started();
        await aliceToAct(bob);
        hub.hold('alice');
        const shoot: HTMLButtonElement = button('Shoot') as HTMLButtonElement;
        const pass: HTMLButtonElement = button(/^Pass/) as HTMLButtonElement;

        // When
        shoot.click();
        await fixture.whenStable();
        shoot.click();
        pass.click();
        fixture.componentInstance['shoot']();
        fixture.componentInstance['pass']();
        fixture.componentInstance['load']();
        fixture.componentInstance['rematch']();
        fixture.componentInstance['release'](RouletteSeat.TWO);
        hub.release();

        // Then
        await until(() => text('#last-move').startsWith('alice fires chamber 1'));
        expect(hub.delivered.filter((message: AppMessage) => message.from === 'alice' && [RRGameSessionType.SHOOT, RRGameSessionType.PASS].includes(message.type as RRGameSessionType)))
            .toHaveLength(1);
    });

    test('should show a spectator the seats from the first one, without any move', async () => {
        // Given
        await table('carol');
        const alice: RussianRouletteSession = participant('alice');
        const bob: RussianRouletteSession = participant('bob');
        alice.takeSeat(RouletteSeat.ONE);
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([alice, bob]);
        alice.load([0, 1, 3]);
        bob.load([6, 8, 11]);

        // When
        await until(() => / shoots or passes…$/.test(status()));
        (alice.myTurn() ? alice : bob).shoot();

        // Then
        await until(() => text('#last-move') !== '');
        expect(text('#seat-bottom')).toMatch(/^alice/);
        expect(text('#seat-top')).toMatch(/^bob/);
        expect(button('Shoot')).toBeUndefined();
        expect(text('#seat-bottom button')).toEqual('');
    });

    test('should tell a chamber firing, the shares awaited', async () => {
        // Given
        const bob: RussianRouletteSession = await started();
        await aliceToAct(bob);
        hub.hold('bob');

        // When
        await click('Shoot');

        // Then
        await until(() => status() === 'Chamber 1 fires…');
        // The shares awaited, no seat shows its ring nor its clock: all eyes on the revolver
        expect(element().querySelectorAll('.acting')).toHaveLength(0);
        expect(text('#seat-top')).not.toMatch(/\d s$/);
        expect(text('#seat-bottom')).not.toMatch(/\d s$/);
        hub.release();
        await until(() => text('#last-move').startsWith('alice fires chamber 1'));
    });

    test('should tell the player its page lost its keys', async () => {
        // Given Alice loaded her bullets in a former page
        const former: RussianRouletteSession = participant('alice');
        const bob: RussianRouletteSession = participant('bob');
        former.takeSeat(RouletteSeat.ONE);
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([former, bob]);
        former.load([0, 1, 2]);
        await eventually(() => expect(bob.cylinder()?.keys()).toEqual(1));

        // When her new page, the storage of the tab cleared, gets the chain again
        former.destroy();
        hub.close(rooms.get('alice') as Room<RoulettePayloads>);
        sessionStorage.clear();
        await table('alice');
        hub.replay(rooms.get('alice') as Room<RoulettePayloads>);

        // Then
        await until(() => status() === 'This page lost your keys: you can no longer play this game.');
    });

    test.each<[string, Tamper, string, boolean]>([
        ['naming the cheater of a spin not a cylinder at once, its key awaited', withheldKey, 'bob cheated on the cylinder: alice wins the game.', false],
        ['then gives it to the other player once checked', (message: AppMessage) => message, 'bob cheated on the cylinder: alice wins the game.', true],
    ])('should stop the game when the cylinder is cheated, %s', async (_: string, disclose: Tamper, badge: string, rematch: boolean) => {
        // Given
        const bob: RussianRouletteSession = await seated(undefined, {
            bob: (message: AppMessage) => message.type === CylinderMessageType.SPIN
                ? { ...message, payload: { ...(message.payload as CylinderSpinMessage), chambers: [] } }
                : disclose(message),
        });

        // When
        bob.load([1, 2, 3]);
        [0, 5, 9].forEach((index: number) => chamber(index).click());
        await fixture.whenStable();
        await click('Load (3/3)');

        // Then
        await until(() => text('.badge') === badge);
        expect(button('Play again') !== undefined).toBe(rematch);
        expect(element().querySelector('.badge')?.classList.contains('badge-win')).toBe(true);
    });

    test('should tell the game stopped by a chamber of no count, until the check of the cylinder', async () => {
        // Given Bob hides 3 bullets more in each chamber, the key of both being public, then keeps his key
        const key = (): bigint => cipher.multiplyValues(hub.delivered.filter((message: AppMessage) => message.type === CylinderMessageType.KEY)
            .map((message: AppMessage) => cipher.parseValue((message.payload as { key: string }).key) as bigint));
        const bob: RussianRouletteSession = await started(LIGHT, {
            bob: (message: AppMessage) => message.type === CylinderMessageType.SPIN
                ? {
                    ...message,
                    payload: {
                        ...(message.payload as CylinderSpinMessage),
                        chambers: (message.payload as CylinderSpinMessage).chambers
                            .map((chamber) => ExponentialElGamal.toHex(cipher.multiply(cipher.parseCipherText(chamber) as never, cipher.encrypt(3, key(), 5n)))),
                    },
                }
                : withheldKey(message),
        });

        // When the first chamber fires
        if (bob.myTurn()) {
            bob.shoot();
        } else {
            await click('Shoot');
        }

        // Then
        await until(() => text('.badge') === 'Stopped: the cylinder was cheated.');
        expect(element().querySelector('.badge')?.classList.contains('badge-draw')).toBe(true);
        expect(button('Play again')).toBeUndefined();
    });

    test('should tell a chamber loaded by both players, one death', async () => {
        // Given 2 chambers, both players loading the first one
        aliceFirst();
        const bob: RussianRouletteSession = await seated({ ...SHORT, chambers: 2 });
        bob.load([0]);
        chamber(0).click();
        await fixture.whenStable();
        await click(/^Load/);
        await until(() => status() === 'Your turn: shoot, or pass.');

        // When the chambers fire: the game is over once both bullets fired, maybe at the first shot
        await click('Shoot');
        await until(() => bob.myTurn() || text('.badge') !== '');
        if (bob.myTurn()) {
            bob.shoot();
        }

        // Then
        await until(() => text('.badge') !== '');
        expect(history().join(' ')).toMatch(/fires chamber \d: two bullets, one death\./);
    });

    test('should tell a former game on its line, with the check of its cylinder', async () => {
        // Given a game Bob lost on time, his key disclosed
        aliceFirst();
        await started(SHORT);
        await click(/^Pass/);
        await until(() => status() === 'bob shoots or passes…');
        session().claimTimeout();
        await until(() => text('#seat-top') === 'Free seat' && session().seatsOpen());

        // When Carol takes his seat, then Alice plays again
        const carol: RussianRouletteSession = participant('carol', SHORT);
        hub.replay(rooms.get('carol') as Room<RoulettePayloads>);
        carol.takeSeat(RouletteSeat.TWO);
        await until(() => button('Play again') !== undefined);
        await click('Play again');
        await until(() => pastGames().length > 0);

        // Then
        expect(pastGames()).toEqual(['Game 1: bob ran out of time: alice wins the game. The cylinder was fair.']);
    });

    test('should tell a former game over before its cylinder was spun, without check', async () => {
        // Given Alice not loading her bullets, Bob claims her time
        const bob: RussianRouletteSession = await seated();
        bob.load([6, 8, 11]);
        await eventually(() => expect(bob.awaited()).toEqual([{ seat: RouletteSeat.ONE, own: true }]));
        bob.claimTimeout();
        await until(() => text('#seat-bottom') === 'Free seatSit here');

        // When Alice sits again and plays again
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => button('Play again') !== undefined);
        await click('Play again');

        // Then
        await until(() => pastGames().length > 0);
        expect(pastGames()).toEqual(['Game 1: alice ran out of time: bob wins the game.']);
    });

    describe('results', () => {
        test('should give the game to the other player of a player whose spin was cheated', async () => {
            // Given
            const bob: RussianRouletteSession = await started(LIGHT, { bob: reversedSpin });

            // When the player not to act claims the time of the other one
            (bob.myTurn() ? session() : bob).claimTimeout();

            // Then
            await until(() => text('.badge') === 'bob cheated on the cylinder: alice wins the game.');
            expect(text('p.muted-note')).toEqual('The cylinder was cheated.');
        });

        test('should give no winner when both players cheated on the cylinder', async () => {
            // Given
            const bob: RussianRouletteSession = await started(LIGHT, { alice: reversedSpin, bob: reversedSpin });

            // When the player not to act claims the time of the other one
            (bob.myTurn() ? session() : bob).claimTimeout();

            // Then
            await until(() => text('.badge') === 'Both players cheated on the cylinder: no winner.');
        });

        test('should tell a game lost on time', async () => {
            // Given
            const bob: RussianRouletteSession = await started(SHORT);
            await aliceToAct(bob);

            // When Bob claims the time of Alice
            bob.claimTimeout();

            // Then
            await until(() => text('.badge') === 'alice ran out of time: bob wins the game.');
            await until(() => text('p.muted-note') === 'The cylinder was fair.');
        });

        test('should tell a game lost on a bankruptcy once its shot is over, then among the former games', async () => {
            // Given the spins turning the cylinder by 0, Alice playing first, the first chamber holding her bullet, a death costing every chip
            fixedCylinder();
            await started({ ...LIGHT, stack: 50 });

            // When
            await click('Shoot');
            await eventually(async () => {
                await fixture.whenStable();
                expect(session().game().bankrupt()).toEqual(RouletteSeat.ONE);
            });

            // Then the revolver fires before the result
            expect(status()).toEqual('Chamber 1 fires…');
            expect(text('.badge')).toEqual('');

            // When the shot is over
            await until(() => text('.badge') === 'alice went bankrupt: bob wins the game.');

            // Then the bullets left are not fired
            expect(text('#last-move')).toEqual('alice fires chamber 1: a bullet, one death.');
            expect(text('#seat-bottom')).toMatch(/^alice0 chips1 death/);
            await until(() => text('p.muted-note') === 'The cylinder was fair.');

            // When
            await click('Play again');
            await until(() => pastGames().length > 0);

            // Then
            expect(pastGames()).toEqual(['Game 1: alice went bankrupt: bob wins the game. The cylinder was fair.']);
        });

        test('should tell the bankruptcy of a player withholding its key', async () => {
            // Given Alice bankrupt by the first chamber, her page disclosing another key
            fixedCylinder();
            const bob: RussianRouletteSession = await started({ ...LIGHT, stack: 50 }, { alice: withheldKey });
            await click('Shoot');
            await until(() => text('.badge') === 'alice went bankrupt: bob wins the game.');

            // When
            await eventually(() => expect(bob.awaited()).toEqual([{ seat: RouletteSeat.ONE, own: false }]));
            bob.claimTimeout();

            // Then
            await until(() => session().played().withheld() === RouletteSeat.ONE);
            expect(text('.badge')).toEqual('alice went bankrupt: bob wins the game.');
        });

        test('should tell the result provisional until the keys are disclosed, then a key withheld', async () => {
            // Given 2 chambers, each one loaded by a player, Alice disclosing another key
            const bob: RussianRouletteSession = await started({ ...SHORT, chambers: 2 }, { alice: withheldKey });

            // When the game is over
            for (let shot = 0; shot < 2; shot++) {
                await until(() => bob.myTurn() || button('Shoot') !== undefined);
                if (bob.myTurn()) {
                    bob.shoot();
                } else {
                    await click('Shoot');
                }
                await until(() => session().game().chambers().length === shot + 1);
            }

            // Then
            await until(() => text('.badge') === 'Draw: both players end with as many deaths and chips.');
            expect(text('p.muted-note')).toEqual('Provisional result: the cylinder is checked once both keys are shown.');
            await until(() => status() === 'The players show their keys, to check the cylinder…');
            expect(button('Play again')).toBeUndefined();

            // When
            await eventually(() => expect(bob.awaited()).toEqual([{ seat: RouletteSeat.ONE, own: false }]));
            bob.claimTimeout();

            // Then
            await until(() => text('.badge') === 'alice did not show their key: bob wins the game.');
            expect(status()).toEqual('');
        });

        test('should tell a draw', async () => {
            // Given 2 chambers, each one loaded by a player: each player dies once
            const bob: RussianRouletteSession = await started({ ...SHORT, chambers: 2 });

            // When
            for (let shot = 0; shot < 2; shot++) {
                await until(() => bob.myTurn() || button('Shoot') !== undefined);
                if (bob.myTurn()) {
                    bob.shoot();
                } else {
                    await click('Shoot');
                }
                await until(() => session().game().chambers().length === shot + 1);
            }

            // Then
            await until(() => text('.badge') === 'Draw: both players end with as many deaths and chips.');
            expect(text('#seat-bottom')).toContain('1 death');
        });
    });

    test('should let a player free the seat of the other one, away, once the game is over', async () => {
        // Given
        const bob: RussianRouletteSession = await started(SHORT);
        await aliceToAct(bob);
        bob.claimTimeout();
        await until(() => text('.badge') !== '');
        await until(() => text('#seat-bottom') === 'Free seatSit here');
        // Carol takes the seat of Alice, Alice watches
        const carol: RussianRouletteSession = participant('carol');
        hub.replay(rooms.get('carol') as Room<RoulettePayloads>);
        carol.takeSeat(RouletteSeat.ONE);
        await until(() => text('#seat-bottom').startsWith('carol'));

        // When Bob leaves, then Carol frees his seat
        hub.leave(rooms.get('bob') as Room<RoulettePayloads>);
        await fixture.whenStable();
        carol.unseat(RouletteSeat.TWO);

        // Then Alice sees the table from the seat freed
        await until(() => text('#seat-bottom') === 'Free seatSit here');
        expect(text('#seat-top')).toMatch(/^carol/);

        // When Alice takes it, then frees the seat of Carol gone
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        await until(() => text('#seat-bottom').startsWith('alice'));
        hub.leave(rooms.get('carol') as Room<RoulettePayloads>);
        await until(() => button('Free the seat') === undefined && element().querySelector('#seat-top button')?.textContent?.trim() === 'Free the seat');
        (element().querySelector('#seat-top button') as HTMLButtonElement).click();

        // Then
        await until(() => text('#seat-top') === 'Free seat');

        // When Alice leaves her seat
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();

        // Then
        await until(() => text('#seat-bottom') === 'Free seatSit here');
    });

    test('should offer the host, a spectator, Free the seat on the seat of a player away, at the bottom of the table too', async () => {
        // Given: Alice hosts the room and watches Bob and Carol, seated
        hub.sequencer.set('alice');
        await table('alice');
        participant('bob').takeSeat(RouletteSeat.ONE);
        participant('carol').takeSeat(RouletteSeat.TWO);
        await until(() => text('#seat-bottom').startsWith('bob') && text('#seat-top').startsWith('carol'));
        expect(element().querySelector('#seat-bottom button')).toBeNull();

        // When: Bob leaves the room
        hub.leave(rooms.get('bob') as Room<RoulettePayloads>);
        await until(() => element().querySelector('#seat-bottom button')?.textContent?.trim() === 'Free the seat');
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();

        // Then
        await until(() => text('#seat-bottom') === 'Free seatSit here');
        expect(hub.types()).toContain(RRGameSessionType.UNSEAT);
    });

    test('should wait for a player away before the start, the local player getting ready once it is back', async () => {
        // Given
        await table('alice');
        const bob: RussianRouletteSession = participant('bob');
        (element().querySelector('#seat-bottom button') as HTMLButtonElement).click();
        bob.takeSeat(RouletteSeat.TWO);
        await until(() => status() === 'Click Ready when you want to start.');

        // When
        hub.leave(rooms.get('bob') as Room<RoulettePayloads>);
        await until(() => status() === 'Waiting for bob to come back, or for the seat to be freed.');

        // Then
        expect(readyButton()?.disabled).toBe(true);
        expect(text('#seat-top button')).toEqual('Free the seat');

        // When
        hub.back(rooms.get('bob') as Room<RoulettePayloads>);
        await until(() => status() === 'Click Ready when you want to start.');

        // Then
        expect(readyButton()?.disabled).toBe(false);
    });

    test('should let the other player cancel the start of a player gone right after its ready, until its bullets are loaded', async () => {
        // Given
        await seated();

        // When
        hub.leave(rooms.get('bob') as Room<RoulettePayloads>);
        await until(() => text('#seat-top button') === 'Free the seat');
        (element().querySelector('#seat-top button') as HTMLButtonElement).click();

        // Then the table waits for a player again, nobody ready
        await until(() => status() === 'Waiting for two players to sit.');
        expect([button(/^Load/), readySeats(), text('#ready-count')]).toEqual([undefined, [], 'Ready: 0/1']);
        expect(text('#seat-bottom')).toEqual('alice150 chips0 deathsLeave the seat');
        expect(TestBed.inject(MatchLeaveWarning).inMatch()).toBe(false);

        // When Carol plays instead, gone once Alice loaded her bullets
        const carol: RussianRouletteSession = participant('carol');
        hub.replay(rooms.get('carol') as Room<RoulettePayloads>);
        carol.takeSeat(RouletteSeat.TWO);
        await bothReady([session(), carol]);
        await until(() => status().startsWith('Pick the chambers'));
        [0, 1, 3].forEach((index: number) => chamber(index).click());
        await fixture.whenStable();
        await click('Load (3/3)');
        await until(() => status() === 'Waiting for carol to load…');
        hub.leave(rooms.get('carol') as Room<RoulettePayloads>);
        await until(() => status() === 'Waiting for carol to come back…');

        // Then her seat is final
        expect(element().querySelector('#seat-top button')).toBeNull();
    });

    test('should let the host, a spectator, free the seats of both players gone right after their ready', async () => {
        // Given: Carol hosts the room
        hub.sequencer.set('carol');
        await table('carol');
        const alice: RussianRouletteSession = participant('alice');
        const bob: RussianRouletteSession = participant('bob');
        alice.takeSeat(RouletteSeat.ONE);
        bob.takeSeat(RouletteSeat.TWO);
        await bothReady([alice, bob]);

        // When
        hub.leave(rooms.get('alice') as Room<RoulettePayloads>);
        hub.leave(rooms.get('bob') as Room<RoulettePayloads>);

        // Then
        await until(() => status() === 'Waiting for alice, bob to come back…');
        expect([text('#seat-top button'), text('#seat-bottom button')]).toEqual(['Free the seat', 'Free the seat']);

        // When Carol frees the seat of Bob, the start cancelled: she sees the table from it
        (element().querySelector('#seat-top button') as HTMLButtonElement).click();
        await until(() => status() === 'Waiting for two players to sit.');

        // Then
        expect(text('#seat-bottom')).toEqual('Free seatSit here');
        expect(text('#seat-top')).toEqual('alice150 chips0 deathsFree the seat');

        // When
        (element().querySelector('#seat-top button') as HTMLButtonElement).click();

        // Then
        await until(() => text('#seat-top') === 'Free seat');
        expect(text('#seat-bottom')).toEqual('Free seatSit here');
    });

    describe('the clock of a move', () => {
        /** The clock of the moves runs on fake timers, the room and the cylinder on real ones */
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

        test('should load the chambers picked, completed at random, once the time of the placing is over', async () => {
            // Given
            const bob: RussianRouletteSession = await seated();
            bob.load([1, 2, 3]);
            // The clock starts again for Alice alone, once Bob loaded
            await until(() => text('#seat-bottom').includes('45 s') && !text('#seat-top').includes('45 s'));
            chamber(4).click();

            // When
            await elapse(41);

            // Then
            expect(status()).toEqual('Your turn: time is running out.');
            await elapse(4);
            await until(() => / shoots or passes…$|^Your turn: shoot, or pass\.$/.test(status()));
            expect(session().cylinder()?.bullets()).toHaveLength(3);
            expect(session().cylinder()?.bullets()).toContain(4);
        });

        test('should count the time of the loading from the last ready, for both players', async () => {
            // Given neither Alice nor Bob loading
            const bob: RussianRouletteSession = await seated();
            await until(() => text('#seat-bottom').includes('45 s') && text('#seat-top').includes('45 s'));

            // When
            await elapse(44);

            // Then
            expect([text('#seat-bottom'), text('#seat-top')]).toEqual(['alice150 chips0 deaths1 s', 'bob150 chips0 deaths1 s']);
            expect(session().cylinder()?.keys()).toEqual(0);

            // When
            await elapse(1);

            // Then the page of Alice loads for her, then waits for Bob
            await until(() => status() === 'Waiting for bob to load…');
            expect(session().cylinder()?.bullets()).toHaveLength(3);
            expect(bob.canLoad()).toBe(true);
            expect(hub.types()).not.toContain(RRGameSessionType.TIMEOUT);
        });

        test('should pass for the player once the time of its move is over', async () => {
            // Given
            const bob: RussianRouletteSession = await started(SHORT);
            await aliceToAct(bob);

            // When
            await elapse(45);

            // Then
            await until(() => /^alice passes: [12] chips? on the table\.$/.test(text('#last-move')));
        });

        test('should shoot for the player who can not pay the pass once the time of its move is over', async () => {
            // Given no chip
            aliceFirst();
            await started({ ...SHORT, stack: 0 });
            await until(() => status() === 'Your turn: shoot, or pass.');

            // When
            await elapse(45);

            // Then
            await until(() => /^alice fires chamber \d/.test(text('#last-move')));
        });

        test('should give the move 30 more seconds, once, while a seated player is away, then end the game of a player away', async () => {
            // Given
            const bob: RussianRouletteSession = await started(SHORT);
            await aliceToAct(bob);
            await click(/^Pass/);
            await until(() => status() === 'bob shoots or passes…');

            // When Bob leaves the room
            hub.leave(rooms.get('bob') as Room<RoulettePayloads>);
            await elapse(1);

            // Then
            expect(status()).toEqual('Waiting for bob to come back…');
            expect(text('#seat-top')).toContain('74 s');

            // When
            await elapse(74);

            // Then
            await until(() => text('.badge') === 'bob ran out of time: alice wins the game.');
            expect(hub.types().filter((type: string) => type === RRGameSessionType.TIMEOUT)).toHaveLength(1);
        });

        test('should end the game of a player whose page withholds a share, connected or not', async () => {
            // Given
            const bob: RussianRouletteSession = await started(SHORT);
            await aliceToAct(bob);
            hub.hold('bob');

            // When
            await click('Shoot');
            // Once the share of Alice is in the chain, the game waits for the one of Bob
            await until(() => session().awaited().length === 1);
            await elapse(45);

            // Then
            await until(() => text('.badge') === 'bob ran out of time: alice wins the game.');
            hub.held.splice(0);
        });

        test('should end a shot still firing, its page hidden, once the time of the next move is over', async () => {
            // Given Bob shooting, his shot still firing on the table of Alice: a hidden page plays no animation
            const bob: RussianRouletteSession = await started(SHORT);
            await aliceToAct(bob);
            await click(/^Pass/);
            await until(() => status() === 'bob shoots or passes…');
            bob.shoot();
            await eventually(async () => {
                await fixture.whenStable();
                expect(session().myTurn()).toBe(true);
            });
            expect(status()).toEqual('Chamber 1 fires…');

            // When
            await elapse(45);

            // Then
            await until(() => /^alice passes: 1 chip on the table\.$/.test(text('#last-move')));
        });

        test('should leave the move of the other player, connected, to its page', async () => {
            // Given
            const bob: RussianRouletteSession = await started(SHORT);
            await aliceToAct(bob);
            await click(/^Pass/);
            await until(() => status() === 'bob shoots or passes…');

            // When
            await elapse(50);

            // Then
            expect(text('#seat-top')).toContain('0 s');
            expect(hub.types()).not.toContain(RRGameSessionType.TIMEOUT);
        });
    });
});
