import { signal, WritableSignal } from '@angular/core';
import { beforeEach, describe, expect, test } from 'vitest';
import { MatchStart, ReadyMessage } from './match-start';

interface Setup {
    readonly time: number;
}

const DEFAULT: Setup = { time: 60 };
const LONG: Setup = { time: 120 };
const LONGEST: Setup = { time: 300 };

describe('MatchStart', () => {
    let start: MatchStart<Setup>;
    let open: WritableSignal<boolean>;
    let away: WritableSignal<ReadonlyArray<string>>;
    let sent: Array<ReadyMessage>;

    /** The start of the table on the page of bob, 2 players enough to play */
    beforeEach(() => {
        open = signal(true);
        away = signal([]);
        sent = [];
        start = new MatchStart<Setup>({
            localName: 'bob',
            defaultSetup: DEFAULT,
            open,
            enough: () => start.players().length >= 2,
            awayPlayers: away,
            transmitReady: (message: ReadyMessage) => sent.push(message),
        });
    });

    /** What a click on Ready sends, seeing the table as it is */
    function click(): ReadyMessage {
        start.toggle();
        return sent.at(-1) as ReadyMessage;
    }

    /** A player gets ready, seeing the table as it is */
    function ready(name: string): boolean {
        return start.onReady(name, { ...click(), ready: true });
    }

    describe('the players', () => {
        test('should be in the order of their arrival, whatever their seats, the next one first once the first one left', () => {
            // When
            start.follow([null, null, 'carol']);
            start.follow(['bob', null, 'carol']);
            start.follow(['bob', 'alice', 'carol']);

            // Then
            expect(start.players()).toEqual(['carol', 'bob', 'alice']);
            expect([start.canPick(), start.seated()]).toEqual([false, true]);

            // When
            start.follow(['bob', 'alice', null]);

            // Then
            expect(start.players()).toEqual(['bob', 'alice']);
            expect(start.canPick()).toEqual(true);
        });

        test('should keep their rank as they change seat', () => {
            // Given
            start.follow(['bob', null, null]);
            start.follow(['bob', 'alice', null]);

            // When
            start.follow([null, 'alice', 'bob']);

            // Then
            expect(start.players()).toEqual(['bob', 'alice']);
        });
    });

    describe('the settings', () => {
        test('should be picked by the first player seated only', () => {
            // Given
            start.follow(['alice', 'bob']);

            // When
            start.onSetup('bob', LONGEST);
            start.onSetup('alice', LONG);
            start.onSetup('eve', LONGEST);

            // Then
            expect([start.setup(), start.shownSetup()]).toEqual([LONG, LONG]);
        });

        test('should be kept as another player becomes the first one', () => {
            // Given
            start.follow(['alice', 'bob']);
            start.onSetup('alice', LONG);

            // When
            start.follow([null, 'bob']);

            // Then
            expect([start.setup(), start.canPick()]).toEqual([LONG, true]);
        });

        test('should ignore the ones the rules do not offer, or sent out of the start', () => {
            // Given
            start.follow(['alice', 'bob']);

            // When
            start.onSetup('alice', undefined);
            open.set(false);
            start.onSetup('alice', LONG);

            // Then
            expect(start.setup()).toEqual(DEFAULT);
            expect(start.canPick()).toEqual(false);
        });

        test('should show the picks of the local player until the chain sent them all back, its ready waiting for them', () => {
            // Given
            start.follow(['bob', 'alice']);

            // When: two picks in a row, ordered the other way round by the chain
            start.pick(LONG);
            start.pick(LONGEST);

            // Then
            expect([start.setup(), start.shownSetup(), start.canToggle()]).toEqual([DEFAULT, LONGEST, false]);

            // When
            start.onSetup('bob', LONGEST);

            // Then
            expect([start.setup(), start.shownSetup(), start.canToggle()]).toEqual([LONGEST, LONGEST, false]);

            // When
            start.onSetup('bob', LONG);

            // Then: the settings of the chain, alike on every page
            expect([start.setup(), start.shownSetup(), start.canToggle()]).toEqual([LONG, LONG, true]);
        });

        test('should let go of the picks the chain did not take, the seat of the local player freed meanwhile', () => {
            // Given
            start.follow(['bob', 'alice']);
            start.pick(LONG);

            // When
            start.follow([null, 'alice']);

            // Then
            expect(start.shownSetup()).toEqual(DEFAULT);

            // When
            start.onSetup('bob', LONG);
            start.follow(['bob', 'alice']);

            // Then
            expect([start.setup(), start.shownSetup(), start.canToggle()]).toEqual([DEFAULT, DEFAULT, true]);
        });
    });

    describe('the players ready', () => {
        beforeEach(() => {
            start.follow(['alice', null, null]);
            start.follow(['alice', 'bob', null]);
        });

        test('should start the match with the last one, whose ready closes it', () => {
            // When
            const first: boolean = ready('bob');

            // Then
            expect(first).toEqual(false);
            expect([start.ready(), start.waitingFor(), start.isReady()]).toEqual([['bob'], ['alice'], true]);

            // When
            const last: boolean = ready('alice');

            // Then: the next match starts from no player ready
            expect(last).toEqual(true);
            expect(start.ready()).toEqual([]);
        });

        test('should count a ready sent twice once', () => {
            // Given
            const twice: ReadyMessage = click();

            // When
            start.onReady('bob', twice);
            start.onReady('bob', twice);

            // Then
            expect(start.ready()).toEqual(['bob']);
        });

        test('should let a ready player withdraw with a second click', () => {
            // Given
            ready('bob');

            // When
            start.onReady('bob', click());

            // Then
            expect(sent.at(-1)?.ready).toEqual(false);
            expect(start.ready()).toEqual([]);
        });

        test('should not start with players too few, the one who arrives having to be ready too', () => {
            // Given
            start.follow(['alice', null, null]);

            // When
            const alone: boolean = ready('alice');
            start.follow(['alice', null, 'bob']);

            // Then
            expect(alone).toEqual(false);
            expect(start.ready()).toEqual(['alice']);
            expect(ready('bob')).toEqual(true);
        });

        test.each([
            ['the settings change', (): void => start.onSetup('alice', LONG)],
            ['a player leaves its seat', (): void => start.follow(['alice', null, null])],
            ['a player changes seat', (): void => start.follow(['alice', null, 'bob'])],
            ['another player takes the seat of one gone', (): void => start.follow(['alice', 'carol', null])],
        ])('should all withdraw as %s, a ready crossing the change void', (_, change) => {
            // Given
            const crossing: ReadyMessage = { ...click(), ready: true };
            ready('alice');

            // When
            change();
            const started: boolean = start.onReady('alice', crossing);

            // Then
            expect(started).toEqual(false);
            expect(start.ready()).toEqual([]);
        });

        test('should stay ready as nobody moved, or as a player arrives', () => {
            // Given
            ready('alice');

            // When
            start.follow(['alice', 'bob', null]);
            start.follow(['alice', 'bob', 'carol']);

            // Then
            expect(start.ready()).toEqual(['alice']);
        });

        test('should be seated, before a match', () => {
            // When
            const spectator: boolean = ready('eve');
            open.set(false);
            ready('alice');
            const started: boolean = ready('bob');

            // Then
            expect([spectator, started, start.ready()]).toEqual([false, false, []]);
            expect(start.canToggle()).toEqual(false);
        });

        test('should wait for the players away, one ready withdrawing still', () => {
            // When
            away.set(['alice']);

            // Then
            expect(start.canToggle()).toEqual(false);

            // When: ready before Alice went away
            ready('bob');

            // Then
            expect(start.canToggle()).toEqual(true);
        });
    });
});
