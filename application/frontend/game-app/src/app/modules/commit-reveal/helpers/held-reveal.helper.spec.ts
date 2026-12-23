import { Signal, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { RevealTimer, revealTimer } from '@testing/reveal-timer';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HeldReveal, heldReveal, HeldRevealOptions, RevealingSession } from './held-reveal.helper';

/** A move of the game, or a result revealed in as many steps */
interface Item {
    readonly name: string;
    readonly steps?: number;
    readonly atOnce?: boolean;
}

type Game = WritableSignal<ReadonlyArray<Item>>;

/** Told apart by their delays: the first step, the next ones, the last one read */
const [LEAD, STEP, STAY] = [625, 375, 1625];
/** A new item each time, as the events of a game */
const move = (): Item => ({ name: 'move' });
const two = (): Item => ({ name: 'two', steps: 2 });
const one = (): Item => ({ name: 'one', steps: 1 });

class FakeSession implements RevealingSession<Game> {
    public readonly game: WritableSignal<Game | null> = signal<Game | null>(null);
    public readonly caughtUp = new Subject<void>();

    public constructor(...history: ReadonlyArray<Item>) {
        this.start(...history);
    }

    public start(...items: ReadonlyArray<Item>): void {
        this.game.set(signal<ReadonlyArray<Item>>(items));
    }

    public play(...items: ReadonlyArray<Item>): void {
        this.game()?.update((played: ReadonlyArray<Item>) => [...played, ...items]);
    }
}

describe('heldReveal', () => {
    let session: WritableSignal<FakeSession>;
    let visible: WritableSignal<boolean>;
    let reduced: WritableSignal<boolean>;
    let timer: RevealTimer;
    let reached: ReturnType<typeof vi.fn<(subject: Item, atOnce: boolean) => void>>;
    let held: Signal<Readonly<HeldReveal<Item>> | null>;

    /** The result held as `name step/last` */
    const shown = (): string | null => {
        TestBed.tick();
        const current: Readonly<HeldReveal<Item>> | null = held();
        return current === null ? null : `${ current.subject.name } ${ current.step }${ current.last ? ' last' : '' }`;
    };

    function reveal(options: Partial<HeldRevealOptions<Game, Item, Item>> = {}): void {
        held = TestBed.runInInjectionContext(() => heldReveal<Game, Item, Item>(session, {
            items: (game: Game) => game(),
            subject: (untold: ReadonlyArray<Item>) => untold.filter((item: Item) => item.steps !== undefined).at(-1),
            steps: ({ steps }: Item) => steps as number,
            atOnce: ({ atOnce }: Item) => atOnce === true,
            waitOf: ({ step, last }: Readonly<HeldReveal<Item>>) => {
                if (last) {
                    return STAY;
                }
                return step === 0 ? LEAD : STEP;
            },
            reached,
            ...options,
        }));
        TestBed.tick();
    }

    /** The session applies its first live message */
    function live(...items: ReadonlyArray<Item>): void {
        session().caughtUp.next();
        session().play(...items);
    }

    beforeEach(() => {
        session = signal(new FakeSession(two()));
        visible = signal(true);
        reduced = signal(false);
        reached = vi.fn();
        timer = revealTimer([LEAD, STEP, STAY], async () => TestBed.tick());
        TestBed.configureTestingModule({
            providers: [{ provide: PageVisibilityService, useValue: { visible } }, { provide: ReducedMotionService, useValue: { reduced } }],
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('should hold a result live step by step, then until it was read, its last step reached before it shows', async () => {
        // Given
        reveal();
        const before: Array<string | null> = [];
        reached.mockImplementation(({ name }: Item, atOnce: boolean) => before.push(`${ name } ${ held()?.step } ${ atOnce }`));

        // When
        live(move(), two());

        // Then
        expect(shown()).toEqual('two 0');
        await timer.elapse(LEAD);
        expect(shown()).toEqual('two 1');
        expect(reached).not.toHaveBeenCalled();
        await timer.elapse(STEP);
        expect(shown()).toEqual('two 2 last');
        expect(before).toEqual(['two 1 false']);
        await timer.elapse(STAY);
        expect([shown(), timer.running]).toEqual([null, null]);
        expect(reached).toHaveBeenCalledOnce();
    });

    test('should hold nothing of the history, told before the first live message', () => {
        // Given
        const caughtUp = vi.fn();
        reveal({ caughtUp });

        // Then
        expect(shown()).toBeNull();
        expect(caughtUp).not.toHaveBeenCalled();

        // When
        live(move());

        // Then
        expect(shown()).toBeNull();
        expect(caughtUp).toHaveBeenCalledOnce();

        // When
        session().play(one());

        // Then
        expect(shown()).toEqual('one 0');
    });

    test('should hold the last one of several results, and leave a result for the next one', async () => {
        // Given
        reveal();
        live(one(), two());
        expect(shown()).toEqual('two 0');
        await timer.elapse(LEAD);

        // When
        session().play(one());

        // Then from its first step
        expect(shown()).toEqual('one 0');
        await timer.elapse(LEAD, STAY);
        expect(shown()).toBeNull();
        expect(reached).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'one' }), false);
    });

    test('should show the last step at once on a page asking for no motion, or for a result told so, reached once rendered', async () => {
        // Given
        reveal();
        live({ ...two(), atOnce: true });

        // Then
        expect(shown()).toEqual('two 2 last');
        expect(reached).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'two' }), true);
        await timer.elapse(STAY);
        expect(shown()).toBeNull();

        // When
        reduced.set(true);
        session().play(one());

        // Then the motion back meanwhile changes nothing
        expect(shown()).toEqual('one 1 last');
        reduced.set(false);
        expect(shown()).toEqual('one 1 last');
        expect(reached).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'one' }), true);
        expect(reached).toHaveBeenCalledTimes(2);
    });

    test('should tell the results at once on a page hidden, and hold none of them once shown again', () => {
        // Given
        reveal();
        live(one());
        expect(shown()).toEqual('one 0');

        // When
        visible.set(false);

        // Then
        expect([shown(), timer.running]).toEqual([null, null]);

        // When
        session().play(two());
        TestBed.tick();
        visible.set(true);

        // Then
        expect(shown()).toBeNull();
        session().play(one());
        expect(shown()).toEqual('one 0');
    });

    test('should tell nothing on a page hidden before its session caught up', () => {
        // Given
        visible.set(false);
        reveal();
        visible.set(true);

        // When
        session().play(one());

        // Then the history goes on
        expect(shown()).toBeNull();
    });

    test('should not reach the last step of a result let go, the time of the step before over as the page hides', async () => {
        // Given
        reveal();
        live(two());
        expect(shown()).toEqual('two 0');
        await timer.elapse(LEAD);
        const late: RevealTimer['running'] = timer.running;

        // When the timer runs before the page told it of the change
        visible.set(false);
        late?.over();
        TestBed.tick();
        visible.set(true);

        // Then
        expect([shown(), timer.running]).toEqual([null, null]);
        expect(reached).not.toHaveBeenCalled();
    });

    test('should show a result from its first step, the time of the one it replaces over meanwhile', async () => {
        // Given
        reveal();
        live(two());
        expect(shown()).toEqual('two 0');
        await timer.elapse(LEAD);
        const late: RevealTimer['running'] = timer.running;

        // When the timer runs before the page told it of the next result
        session().play(one());
        late?.over();

        // Then
        expect(shown()).toEqual('one 0');
        await timer.elapse(LEAD, STAY);
        expect(shown()).toBeNull();
    });

    test('should let go of a result once a new game starts, then hold the first one of the game', () => {
        // Given
        reveal();
        live(move(), move(), two());
        expect(shown()).toEqual('two 0');

        // When
        session().game.set(null);

        // Then
        expect([shown(), timer.running]).toEqual([null, null]);

        // When fewer items than the former game told
        session().start(one());

        // Then
        expect(shown()).toEqual('one 0');
    });

    test('should let go of a result once the room changes, its history told apart', () => {
        // Given
        reveal();
        const former: FakeSession = session();
        live(two());
        expect(shown()).toEqual('two 0');

        // When
        session.set(new FakeSession(two(), one()));

        // Then
        expect([shown(), timer.running]).toEqual([null, null]);
        former.caughtUp.next();
        expect(shown()).toBeNull();

        // When
        live(one());

        // Then
        expect(shown()).toEqual('one 0');
    });

    test('should tell with a result the items the game tells with it', async () => {
        // Given a result telling the one right after it
        reveal({
            subject: (untold: ReadonlyArray<Item>) => untold.find((item: Item) => item.steps !== undefined),
            told: (subject: Item, items: ReadonlyArray<Item>) => items.indexOf(subject) + 2,
        });
        live(one(), one());

        // When
        expect(shown()).toEqual('one 0');
        await timer.elapse(LEAD, STAY);

        // Then
        expect(shown()).toBeNull();
    });

    test('should wait for no timer at a step lasting no time', () => {
        // Given
        reveal({ waitOf: () => 0 });

        // When
        live(two());

        // Then
        expect([shown(), timer.running]).toEqual([null, null]);
        expect(reached).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'two' }), false);
    });
});
