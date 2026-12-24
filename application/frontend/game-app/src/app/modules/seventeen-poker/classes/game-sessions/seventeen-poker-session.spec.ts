import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { DeckVerification } from '@app/modules/mental-poker/classes/mental-deck';
import { DeckPhase } from '@app/modules/mental-poker/classes/mental-deck-state';
import { SraCipher } from '@app/modules/mental-poker/classes/sra-cipher';
import { MentalDeckMessageType } from '@app/modules/mental-poker/mental-deck-messages';
import { PlayingCard } from '@app/modules/playing-cards/types/playing-card';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { TEST_GROUP } from '@testing/sra-test-group';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { BetAction } from '../rules/betting-round';
import { compareHands, evaluateHand } from '@app/modules/playing-cards/helpers/hand-evaluator.helper';
import { HandEnd, HandPhase, PokerMatchRules, SEVENTEEN_POKER_RULES } from '../rules/poker-match';
import { PokerSeat } from '../rules/poker-seat';
import { LiveTable, pokerBlockChains, PokerPayloads, SeventeenPokerSession, SPGameSessionType } from './seventeen-poker-session';

const cipher = new SraCipher(TEST_GROUP);
const SALT: string = 'a'.repeat(32);
const { ONE, TWO } = PokerSeat;
/** No change of the table applied live */
const NO_LIVE: LiveTable = { deals: 0, draws: [0, 0], chips: 0, outcomes: 0, forfeits: 0 };

type Tamper = (message: AppMessage) => AppMessage;

/**
 * The wait for the sessions to apply the cipher of the decks, slow on a machine loaded by the other specs: the default of
 * a second fails the full run now and then
 */
const CIPHER_WAIT = { timeout: 5_000 } as const;

/** Lets the sessions apply the messages delivered */
const flush = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve));

// The tests holding several deals, each one waited for up to CIPHER_WAIT
describe('SeventeenPokerSession', { timeout: 30_000 }, () => {
    let hub: RoomHub<PokerPayloads>;
    let rooms: Map<string, Room<PokerPayloads>>;
    let sessions: SeventeenPokerSession[];

    function page(name: string, rules?: PokerMatchRules, tamper?: Tamper): SeventeenPokerSession {
        const room: Room<PokerPayloads> = hub.room(name, tamper);
        const session = new SeventeenPokerSession(room, { cipher, rules });
        rooms.set(name, room);
        sessions.push(session);
        return session;
    }

    /** Alice on the first seat, Bob on the second one, Carol watching */
    function table(rules?: PokerMatchRules, tampers: { bob?: Tamper } = {}): [SeventeenPokerSession, SeventeenPokerSession, SeventeenPokerSession] {
        const alice: SeventeenPokerSession = page('alice', rules);
        const bob: SeventeenPokerSession = page('bob', rules, tampers.bob);
        const carol: SeventeenPokerSession = page('carol', rules);
        alice.takeSeat(ONE);
        bob.takeSeat(TWO);
        return [alice, bob, carol];
    }

    /** The cards of a seat the session reads */
    const read = (session: SeventeenPokerSession, seat: PokerSeat): Array<PlayingCard | null> => session.cards()[seat].map(({ card }) => card);
    const known = (session: SeventeenPokerSession, seat: PokerSeat): boolean => read(session, seat).length === 5 && read(session, seat).every((card: PlayingCard | null) => card !== null);

    /** Waits until every participant applied the messages of the chain, the deals read */
    async function settled(of: ReadonlyArray<SeventeenPokerSession>, check: (session: SeventeenPokerSession) => boolean): Promise<void> {
        await vi.waitFor(() => of.forEach((session: SeventeenPokerSession) => {
            expect(check(session)).toBe(true);
            expect(session.dealing()).toBe(false);
        }), CIPHER_WAIT);
    }

    /** Both players get ready, once their pages show both seats taken: the first hand of the match is dealt */
    async function ready(one: SeventeenPokerSession, two: SeventeenPokerSession): Promise<void> {
        await settled([one, two], (session: SeventeenPokerSession) => session.matchStart.players().length === 2);
        getReady([one, two]);
    }

    /** The hand is dealt, the first one as both players are ready, the next ones by their dealer, Alice first, then each player reads its cards */
    async function deal(alice: SeventeenPokerSession, bob: SeventeenPokerSession, carol: SeventeenPokerSession, index: number = 0): Promise<void> {
        if (index === 0) {
            await ready(alice, bob);
        } else {
            (index % 2 === 0 ? bob : alice).deal();
        }
        await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.index === index);
        await settled([alice], (session: SeventeenPokerSession) => known(session, ONE));
        await settled([bob], (session: SeventeenPokerSession) => known(session, TWO));
    }

    function messagesOf(type: string, from?: string): AppMessage[] {
        return hub.delivered.filter((message: AppMessage) => message.type === type && (from === undefined || message.from === from));
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<PokerPayloads>();
        rooms = new Map();
        sessions = [];
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        sessions.forEach((session: SeventeenPokerSession) => session.destroy());
        vi.restoreAllMocks();
    });

    test('should route the game and its decks to the chain of the poker', () => {
        expect(pokerBlockChains).toEqual({
            [SPGameSessionType.SEAT]: BlockChainName.POKER,
            [SPGameSessionType.READY]: BlockChainName.POKER,
            [SPGameSessionType.DEAL]: BlockChainName.POKER,
            [SPGameSessionType.BET]: BlockChainName.POKER,
            [SPGameSessionType.EXCHANGE]: BlockChainName.POKER,
            [SPGameSessionType.TIMEOUT]: BlockChainName.POKER,
            [SPGameSessionType.REMATCH]: BlockChainName.POKER,
            [SPGameSessionType.UNSEAT]: BlockChainName.POKER,
            [MentalDeckMessageType.SHUFFLE]: BlockChainName.POKER,
            [MentalDeckMessageType.LOCK]: BlockChainName.POKER,
            [MentalDeckMessageType.KEYS]: BlockChainName.POKER,
            [MentalDeckMessageType.DISCLOSE]: BlockChainName.POKER,
            [MentalDeckMessageType.TIMEOUT]: BlockChainName.POKER,
        });
    });

    describe('seats', () => {
        test('should seat the first participant asking for a free seat, each one on a single seat', async () => {
            // Given
            const alice: SeventeenPokerSession = page('alice');
            const bob: SeventeenPokerSession = page('bob');
            page('carol');

            // When
            alice.takeSeat(ONE);
            bob.takeSeat(ONE);
            alice.takeSeat(TWO);
            bob.takeSeat(ONE);
            await settled(sessions, (session: SeventeenPokerSession) => session.seats()[ONE] === 'bob');

            // Then
            expect(sessions.map((session: SeventeenPokerSession) => session.seats())).toEqual([['bob', 'alice'], ['bob', 'alice'], ['bob', 'alice']]);
            expect(alice.mySeat()).toEqual(TWO);
            expect(bob.mySeat()).toEqual(ONE);
            expect(sessions[2].mySeat()).toBeNull();
            expect(alice.spectatorNumber()).toEqual(1);
            expect(alice.seatsOpen()).toBe(true);
            expect(alice.inMatch()).toBe(false);
        });

        test('should free the seat a participant leaves', async () => {
            // Given
            const alice: SeventeenPokerSession = page('alice');
            alice.takeSeat(TWO);

            // When
            alice.leaveSeat();
            await flush();

            // Then
            expect(alice.seats()).toEqual([null, null]);
            expect(alice.mySeat()).toBeNull();
        });

        test.each<{ name: string; payload: unknown }>([
            { name: 'a seat that does not exist', payload: { seat: 2, salt: SALT } },
            { name: 'a seat without salt', payload: { seat: TWO } },
            { name: 'a seat of a salt not hexadecimal', payload: { seat: TWO, salt: 'z'.repeat(32) } },
            { name: 'a seat of a short salt', payload: { seat: TWO, salt: 'a'.repeat(31) } },
            { name: 'a seat of a salt not a text', payload: { seat: TWO, salt: 3 } },
        ])('should ignore a request for $name', async ({ payload }) => {
            // Given
            const alice: SeventeenPokerSession = page('alice');

            // When
            hub.send({ from: 'bob', type: SPGameSessionType.SEAT, payload });
            alice.takeSeat(ONE);
            await flush();

            // Then
            expect(alice.seats()).toEqual(['alice', null]);
        });

        test('should draw a new salt for each seat taken', async () => {
            // Given
            const alice: SeventeenPokerSession = page('alice');

            // When
            alice.takeSeat(ONE);
            alice.takeSeat(TWO);
            await flush();

            // Then
            const [first, second] = messagesOf(SPGameSessionType.SEAT).map((message: AppMessage) => (message.payload as { salt: string }).salt);
            expect(first).toMatch(/^[0-9a-f]{32}$/);
            expect(second).toMatch(/^[0-9a-f]{32}$/);
            expect(second).not.toEqual(first);
        });

        test('should tell the seated players who left the room', async () => {
            // Given
            const [alice] = table();
            await flush();

            // When
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);

            // Then
            expect(alice.awayPlayers()).toEqual(['bob']);
        });

        test('should keep the seats once the first hand is dealt', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);

            // When
            alice.leaveSeat();
            carol.takeSeat(ONE);
            alice.deal();
            bob.deal();
            await flush();

            // Then: the players play the match, the spectator does not
            expect(carol.match().hand()?.index).toEqual(0);
            expect(carol.seatsOpen()).toBe(false);
            expect(carol.seats()).toEqual(['alice', 'bob']);
            expect([alice, bob, carol].map((session: SeventeenPokerSession) => session.inMatch())).toEqual([true, true, false]);
        });
    });

    describe('ready', () => {
        /** The players ready, as each page tells them */
        const readyPlayers = (): ReadonlyArray<ReadonlyArray<string>> => sessions.map((session: SeventeenPokerSession) => session.matchStart.ready());

        /** Alice and Bob seated on every page */
        async function seated(): Promise<[SeventeenPokerSession, SeventeenPokerSession, SeventeenPokerSession]> {
            const players = table({ ...SEVENTEEN_POKER_RULES, hands: 1 });
            await settled(players, (session: SeventeenPokerSession) => session.matchStart.players().length === 2);
            return players;
        }

        test('should deal the first hand with the last ready, on every page, nobody sending the deal', async () => {
            // Given
            const [alice, bob, carol] = await seated();

            // When
            alice.matchStart.toggle();
            await flush();

            // Then
            expect(readyPlayers()).toEqual([['alice'], ['alice'], ['alice']]);
            expect(carol.matchStart.waitingFor()).toEqual(['bob']);
            expect(carol.match().hand()).toBeNull();

            // When
            bob.matchStart.toggle();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.index === 0);

            // Then
            expect(messagesOf(SPGameSessionType.READY)).toHaveLength(2);
            expect(messagesOf(SPGameSessionType.DEAL)).toEqual([]);
            expect(readyPlayers()).toEqual([[], [], []]);
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 1 });
            expect(carol.seatsOpen()).toBe(false);
        });

        test('should wait for a player who withdraws, a spectator telling itself ready for nothing', async () => {
            // Given
            const [alice, bob, carol] = await seated();
            alice.matchStart.toggle();
            await flush();

            // When
            alice.matchStart.toggle();
            carol.matchStart.toggle();
            bob.matchStart.toggle();
            await flush();

            // Then
            expect(readyPlayers()).toEqual([['bob'], ['bob'], ['bob']]);
            expect(carol.match().hand()).toBeNull();
            expect(hub.reports).toEqual([]);
        });

        test('should keep a player alone at the table waiting, ready before the other one arrives', async () => {
            // Given
            const alice: SeventeenPokerSession = page('alice');
            const bob: SeventeenPokerSession = page('bob');
            alice.takeSeat(TWO);
            await flush();

            // When
            alice.matchStart.toggle();
            await flush();

            // Then
            expect(readyPlayers()).toEqual([['alice'], ['alice']]);
            expect(alice.match().hand()).toBeNull();

            // When
            bob.takeSeat(ONE);
            await flush();
            expect(readyPlayers()).toEqual([['alice'], ['alice']]);
            bob.matchStart.toggle();
            await settled([alice, bob], (session: SeventeenPokerSession) => session.match().hand()?.index === 0);

            // Then
            expect(alice.deck()?.players).toEqual(['bob', 'alice']);
        });

        test('should withdraw the players ready once one leaves its seat, the next one having to agree with the player staying', async () => {
            // Given
            const [alice, bob, carol] = await seated();
            alice.matchStart.toggle();
            await flush();

            // When
            bob.leaveSeat();
            carol.takeSeat(TWO);
            await flush();

            // Then
            expect(readyPlayers()).toEqual([[], [], []]);

            // When
            carol.matchStart.toggle();
            await flush();

            // Then
            expect(readyPlayers()).toEqual([['carol'], ['carol'], ['carol']]);
            expect(alice.match().hand()).toBeNull();

            // When
            alice.matchStart.toggle();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.index === 0);

            // Then
            expect(bob.deck()?.players).toEqual(['alice', 'carol']);
        });

        test('should not let a player get ready against a player away, whose seat freed withdraws the players ready', async () => {
            // Given
            const [alice, bob, carol] = await seated();
            bob.matchStart.toggle();
            await flush();
            expect(alice.matchStart.canToggle()).toBe(true);

            // When
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);

            // Then
            expect(alice.matchStart.canToggle()).toBe(false);
            expect(carol.matchStart.ready()).toEqual(['bob']);

            // When
            alice.unseat(TWO);
            await flush();

            // Then
            expect(alice.matchStart.canToggle()).toBe(true);
            expect([alice.matchStart.ready(), carol.matchStart.ready()]).toEqual([[], []]);
            expect(carol.seats()).toEqual(['alice', null]);
        });

        test('should ignore the players telling themselves ready during a match, or once it is over, until a new one opens', async () => {
            // Given
            const [alice, bob, carol] = await seated();
            await deal(alice, bob, carol);
            const deckId: string | undefined = carol.deck()?.id;

            // When: during the match
            getReady([alice, bob]);
            await flush();

            // Then
            expect(readyPlayers()).toEqual([[], [], []]);
            expect(carol.match().hand()?.phase).toEqual(HandPhase.FIRST_ROUND);

            // When: once it is over
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.over());
            getReady([alice, bob]);
            await flush();

            // Then: the match over stays
            expect(readyPlayers()).toEqual([[], [], []]);
            expect(carol.pastMatches()).toEqual([]);
            expect(carol.match().result()).toEqual({ winner: TWO, stacks: [145, 155] });
            expect(carol.deck()?.id).toEqual(deckId);

            // When: a new match opens
            bob.rematch();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.pastMatches().length === 1);
            alice.matchStart.toggle();
            await flush();

            // Then: both players have to be ready again
            expect(readyPlayers()).toEqual([['alice'], ['alice'], ['alice']]);
            expect(carol.match().hand()).toBeNull();

            // When
            bob.matchStart.toggle();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.index === 0);

            // Then
            expect(carol.deck()?.id).not.toEqual(deckId);
            expect(messagesOf(SPGameSessionType.DEAL)).toEqual([]);
            expect(hub.reports).toEqual([]);
        });

        test('should show the players ready to a page reloaded before the match, which deals the same hand', async () => {
            // Given: Alice ready, after a player ready who left its seat
            const [alice, bob, carol] = await seated();
            bob.matchStart.toggle();
            await flush();
            bob.leaveSeat();
            bob.takeSeat(TWO);
            await flush();
            alice.matchStart.toggle();
            await flush();

            // When
            bob.destroy();
            hub.close(rooms.get('bob') as Room<PokerPayloads>);
            const reloaded: SeventeenPokerSession = page('bob', { ...SEVENTEEN_POKER_RULES, hands: 1 });
            hub.replay(rooms.get('bob') as Room<PokerPayloads>);
            await flush();

            // Then
            expect(reloaded.matchStart.ready()).toEqual(['alice']);
            expect(reloaded.matchStart.waitingFor()).toEqual(['bob']);

            // When
            reloaded.matchStart.toggle();
            await settled([alice, reloaded, carol], (session: SeventeenPokerSession) => session.match().hand()?.index === 0);
            await settled([reloaded], (session: SeventeenPokerSession) => known(session, TWO));

            // Then
            expect(reloaded.deck()?.id).toEqual(carol.deck()?.id);
            expect(reloaded.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 1 });
        });
    });

    describe('deal', () => {
        test('should deal 5 cards to each player, read by their recipient only', async () => {
            // Given
            const [alice, bob, carol] = table();

            // When
            await deal(alice, bob, carol);

            // Then
            expect(alice.positions()).toEqual([[0, 1, 2, 3, 4], [5, 6, 7, 8, 9]]);
            expect(known(alice, ONE)).toBe(true);
            expect(read(alice, TWO)).toEqual([null, null, null, null, null]);
            expect(known(bob, TWO)).toBe(true);
            expect(read(bob, ONE)).toEqual([null, null, null, null, null]);
            expect([...read(carol, ONE), ...read(carol, TWO)].every((card: PlayingCard | null) => card === null)).toBe(true);
            expect(carol.deck()?.players).toEqual(['alice', 'bob']);
            expect(carol.deckCount()).toEqual(7);
            expect(carol.match().stacks()).toEqual([145, 145]);
            expect(alice.myTurn()).toBe(true);
            expect(bob.myTurn()).toBe(false);
            expect(carol.myTurn()).toBe(false);
        });

        test('should show the whole deck until it is ready', async () => {
            // Given: the shuffle of Bob waits
            const [alice, bob, carol] = table();
            await ready(alice, bob);
            hub.hold('bob');

            // When
            await vi.waitFor(() => expect(carol.dealing()).toBe(true));

            // Then
            expect(carol.deck()?.phase()).not.toEqual(DeckPhase.READY);
            expect(carol.deckCount()).toEqual(17);
        });

        test.each<{ name: string; from: string }>([
            { name: 'a spectator', from: 'carol' },
            { name: 'the first seat', from: 'alice' },
            { name: 'the second seat', from: 'bob' },
        ])('should not deal the first hand asked by $name, a player not ready', async ({ from }) => {
            // Given
            const [alice, bob, carol] = table();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.matchStart.players().length === 2);
            alice.matchStart.toggle();

            // When
            hub.send({ from, type: SPGameSessionType.DEAL, payload: { match: 0, hand: 0 } });
            await flush();

            // Then
            expect(carol.match().hand()).toBeNull();
            expect(carol.deck()).toBeNull();
            expect(carol.matchStart.ready()).toEqual(['alice']);
        });

        test.each<{ name: string; from: string; payload: unknown }>([
            { name: 'a spectator', from: 'carol', payload: { match: 0, hand: 1 } },
            { name: 'the player not dealing it', from: 'bob', payload: { match: 0, hand: 1 } },
            { name: 'its dealer for another hand', from: 'alice', payload: { match: 0, hand: 2 } },
            { name: 'its dealer for another match', from: 'alice', payload: { match: 1, hand: 1 } },
            { name: 'its dealer without match', from: 'alice', payload: { hand: 1 } },
        ])('should not deal the next hand asked by $name', async ({ from, payload }) => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);

            // When
            hub.send({ from, type: SPGameSessionType.DEAL, payload });
            await flush();

            // Then
            expect(carol.match().hand()?.index).toEqual(0);

            // When: its dealer deals it
            await deal(alice, bob, carol, 1);

            // Then
            expect(messagesOf(SPGameSessionType.DEAL).at(-1)).toMatchObject({ from: 'alice', payload: { match: 0, hand: 1 } });
        });

        test('should let the players deal the next hands by turns, each deck of an id made of the salts of both players', async () => {
            // Given
            const [alice, bob, carol] = table();
            const [one, two] = messagesOf(SPGameSessionType.SEAT).map((message: AppMessage) => (message.payload as { salt: string }).salt);
            await deal(alice, bob, carol);
            expect(carol.deck()?.id).toEqual(`${ one }:${ two }:0:0`);
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);

            // When: Bob deals again, out of his turn
            bob.deal();
            await flush();

            // Then
            expect(carol.match().hand()?.index).toEqual(0);

            // When
            await deal(alice, bob, carol, 1);

            // Then
            expect(carol.deck()?.id).toEqual(`${ one }:${ two }:0:1`);
            expect(messagesOf(MentalDeckMessageType.SHUFFLE)).toHaveLength(4);
        });

        test('should not let a dealer make the other player reuse the secrets of a deck of a former match', async () => {
            // Given: a hand of a former match in a room of the same name, its decks never disclosed
            const former: [SeventeenPokerSession, SeventeenPokerSession, SeventeenPokerSession] = table();
            await deal(...former);
            const shuffled = (): unknown => (messagesOf(MentalDeckMessageType.SHUFFLE, 'alice')[0].payload as { cards: string[] }).cards;
            const formerShuffle: unknown = shuffled();
            const formerSalt: string = (messagesOf(SPGameSessionType.SEAT, 'bob')[0].payload as { salt: string }).salt;
            sessions.forEach((session: SeventeenPokerSession) => session.destroy());
            hub = new RoomHub<PokerPayloads>();
            sessions = [];

            // When: Bob gives his former salt in a new match
            const [alice, bob, carol] = table(undefined, {
                bob: (message: AppMessage) => message.type === SPGameSessionType.SEAT ? { ...message, payload: { ...message.payload as object, salt: formerSalt } } : message,
            });
            await deal(alice, bob, carol);

            // Then: Alice shuffles the deck with new secrets
            expect(carol.deck()?.id).toMatch(new RegExp(`:${ formerSalt }:0:0$`));
            expect(shuffled()).not.toEqual(formerShuffle);
            expect(hub.reports).toEqual([]);
        });

        test('should stop the match when the deck of the hand is broken', async () => {
            // Given: Bob locks the deck with cards not of the deck
            const [alice, bob, carol] = table(undefined, {
                bob: (message: AppMessage) => message.type === MentalDeckMessageType.LOCK ? { ...message, payload: { ...message.payload as object, cards: ['1'] } } : message,
            });

            // When
            await ready(alice, bob);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.broken());

            // Then
            expect(carol.deck()?.phase()).toEqual(DeckPhase.BROKEN);
            expect(alice.myTurn()).toBe(false);
            alice.bet(BetAction.CHECK);
            expect(alice.match().hand()?.round.toAct).toEqual(ONE);
        });
    });

    describe('betting', () => {
        test('should end the hand as a no contest when both players check', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);

            // When
            alice.bet(BetAction.CHECK);
            await settled([bob], (session: SeventeenPokerSession) => session.myTurn());
            bob.bet(BetAction.CHECK);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);

            // Then
            expect(carol.match().outcomes()).toEqual([{ end: HandEnd.NO_CONTEST, winner: null, pot: 10, gains: [0, 0], hands: null }]);
            expect(carol.match().stacks()).toEqual([145, 145]);
            // The antes moved chips, the checks none
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 1, outcomes: 1 });
        });

        test('should keep the local player from acting again until its action is in the chain', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);
            hub.hold('alice');

            // When
            alice.bet(BetAction.CHECK);

            // Then
            expect(alice.sending()).toBe(true);
            expect(alice.myTurn()).toBe(false);

            // When
            hub.release();
            await settled([alice], (session: SeventeenPokerSession) => !session.sending());

            // Then
            expect(alice.match().hand()?.round.toAct).toEqual(TWO);
        });

        test('should report an action before the first hand', async () => {
            // Given
            const [alice, , carol] = table();

            // When
            alice.bet(BetAction.CHECK);
            alice.exchange([]);
            await flush();

            // Then
            expect(hub.reported().filter((report: string) => report.startsWith('carol'))).toEqual([
                `carol ${ CheatReason.ILLEGAL_MOVE } alice`,
                `carol ${ CheatReason.ILLEGAL_MOVE } alice`,
            ]);
            expect(carol.match().hand()).toBeNull();
        });

        test('should report an action out of the turn of its player, or of another hand', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);

            // When
            bob.bet(BetAction.CHECK);
            hub.send({ from: 'alice', type: SPGameSessionType.BET, payload: { hand: 3, action: BetAction.CHECK } });
            hub.send({ from: 'alice', type: SPGameSessionType.BET, payload: { hand: 0, action: BetAction.BET, amount: '10' } });
            hub.send({ from: 'carol', type: SPGameSessionType.BET, payload: { hand: 0, action: BetAction.CHECK } });
            alice.bet(BetAction.BET, 10);
            await settled([carol], (session: SeventeenPokerSession) => session.match().hand()?.round.toAct === TWO);

            // Then
            expect(hub.reported().filter((report: string) => report.startsWith('carol'))).toEqual([
                `carol ${ CheatReason.ILLEGAL_MOVE } bob`,
                `carol ${ CheatReason.ILLEGAL_MOVE } alice`,
                `carol ${ CheatReason.ILLEGAL_MOVE } alice`,
            ]);
            expect(carol.match().hand()?.round.bets).toEqual([10, 0]);
        });

        test('should give the pot to the other player when a player folds, its hand staying hidden', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);

            // When
            alice.bet(BetAction.BET, 10);
            await settled([bob], (session: SeventeenPokerSession) => session.myTurn());
            bob.bet(BetAction.FOLD);
            await settled([carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);

            // Then
            expect(carol.match().hand()?.outcome?.end).toEqual(HandEnd.FOLD);
            expect(carol.match().stacks()).toEqual([155, 145]);
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 2, outcomes: 1 });
            expect(read(carol, TWO)).toEqual([null, null, null, null, null]);
            expect(read(alice, TWO)).toEqual([null, null, null, null, null]);
        });
    });

    describe('exchange', () => {
        async function exchanging(): Promise<[SeventeenPokerSession, SeventeenPokerSession, SeventeenPokerSession]> {
            const players = table();
            const [alice, bob, carol] = players;
            await deal(alice, bob, carol);
            alice.bet(BetAction.BET, 10);
            await settled([bob], (session: SeventeenPokerSession) => session.myTurn());
            bob.bet(BetAction.CALL);
            await settled([alice], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.EXCHANGE);
            return players;
        }

        test('should deal the cards drawn in place of the ones discarded, from the draw pile', async () => {
            // Given
            const [alice, bob, carol] = await exchanging();
            const kept: Array<PlayingCard | null> = read(alice, ONE);
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 3 });

            // When
            alice.exchange([1, 3]);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().exchanging() === TWO);
            await settled([alice], (session: SeventeenPokerSession) => known(session, ONE));

            // Then
            expect(carol.positions()[ONE]).toEqual([0, 10, 2, 11, 4]);
            expect(read(alice, ONE)[0]).toEqual(kept[0]);
            expect(read(bob, ONE)).toEqual([null, null, null, null, null]);
            expect(carol.deckCount()).toEqual(5);
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, draws: [2, 0], chips: 3 });
            expect(bob.myTurn()).toBe(true);

            // When
            bob.exchange([]);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.SECOND_ROUND);

            // Then
            expect(carol.positions()[TWO]).toEqual([5, 6, 7, 8, 9]);
            expect(carol.live().draws).toEqual([2, 0]);
            expect(messagesOf(MentalDeckMessageType.KEYS, 'bob').at(-1)?.payload).toMatchObject({ keys: [{ position: 10 }, { position: 11 }] });
            expect(alice.myTurn()).toBe(true);
        });

        test.each<{ name: string; from: string; positions: unknown }>([
            { name: 'a card of the other player', from: 'alice', positions: [5] },
            { name: 'a card twice', from: 'alice', positions: [1, 1] },
            { name: 'no list', from: 'alice', positions: 1 },
            { name: 'a player out of its turn', from: 'bob', positions: [5] },
        ])('should report an exchange of $name', async ({ from, positions }) => {
            // Given
            const [alice, , carol] = await exchanging();

            // When
            hub.send({ from, type: SPGameSessionType.EXCHANGE, payload: { hand: 0, positions } });
            alice.exchange([]);
            await settled([carol], (session: SeventeenPokerSession) => session.match().exchanging() === TWO);

            // Then
            expect(hub.reported()).toContain(`carol ${ CheatReason.ILLEGAL_MOVE } ${ from }`);
            expect(carol.positions()[ONE]).toEqual([0, 1, 2, 3, 4]);
        });

        test('should ignore an exchange of a spectator', async () => {
            // Given
            const [alice, , carol] = await exchanging();

            // When
            carol.exchange([0]);
            alice.exchange([]);
            await settled([carol], (session: SeventeenPokerSession) => session.match().exchanging() === TWO);

            // Then
            expect(hub.reported()).toEqual([]);
        });
    });

    describe('showdown', () => {
        /** Plays the hand to the showdown, each player keeping its cards, until the hand is over */
        async function showdown(
            alice: SeventeenPokerSession,
            bob: SeventeenPokerSession,
            carol: SeventeenPokerSession,
            over: (session: SeventeenPokerSession) => boolean = (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER,
        ): Promise<void> {
            alice.bet(BetAction.CHECK);
            await settled([bob], (session: SeventeenPokerSession) => session.myTurn());
            bob.bet(BetAction.BET, 20);
            await settled([alice], (session: SeventeenPokerSession) => session.myTurn());
            alice.bet(BetAction.CALL);
            await settled([alice], (session: SeventeenPokerSession) => session.myTurn());
            alice.exchange([]);
            await settled([bob], (session: SeventeenPokerSession) => session.myTurn());
            bob.exchange([]);
            await settled([alice], (session: SeventeenPokerSession) => session.myTurn());
            alice.bet(BetAction.CHECK);
            await settled([bob], (session: SeventeenPokerSession) => session.myTurn());
            bob.bet(BetAction.CHECK);
            await settled([alice, bob, carol], over);
        }

        test('should show both hands to everyone, the best one taking the pot', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);

            // When
            await showdown(alice, bob, carol);

            // Then
            const hands = [read(carol, ONE), read(carol, TWO)] as PlayingCard[][];
            const comparison: number = compareHands(evaluateHand(hands[0]), evaluateHand(hands[1]));
            expect(hands.flat().every((card: PlayingCard | null) => card !== null)).toBe(true);
            expect(read(alice, TWO)).toEqual(hands[1]);
            expect(carol.match().hand()?.outcome?.end).toEqual(HandEnd.SHOWDOWN);
            expect(carol.match().hand()?.outcome?.winner).toEqual(comparison === 0 ? null : comparison > 0 ? ONE : TWO);
            expect(alice.match().stacks()).toEqual(carol.match().stacks());
            // The bet and the call moved chips, the checks and the cards kept none
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 3, outcomes: 1 });
        });

        test('should stop the match when a hand shown does not open', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);
            vi.spyOn(carol.deck() as NonNullable<ReturnType<typeof carol.deck>>, 'open').mockResolvedValue(new Map([[0, undefined]]));

            // When
            await showdown(alice, bob, carol, (session: SeventeenPokerSession) => session === carol ? session.broken() : session.match().hand()?.phase === HandPhase.OVER);

            // Then
            expect(carol.match().hand()?.phase).toEqual(HandPhase.SHOWDOWN);
        });

        test('should stop the match when the deck breaks at the showdown', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);
            vi.spyOn(carol.deck() as NonNullable<ReturnType<typeof carol.deck>>, 'open').mockRejectedValue(new Error('broken'));

            // When
            await showdown(alice, bob, carol, (session: SeventeenPokerSession) => session === carol ? session.broken() : session.match().hand()?.phase === HandPhase.OVER);

            // Then
            expect(carol.match().hand()?.outcome).toBeNull();
        });
    });

    describe('timeout', () => {
        test('should end the match of the player to act on the timeout of the other one', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);

            // When
            bob.claimTimeout();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().result() !== null);

            // Then
            expect(carol.match().forfeited()).toEqual(ONE);
            expect(carol.match().result()).toEqual({ winner: TWO, stacks: [145, 155] });
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 1, outcomes: 1 });
            expect(bob.sending()).toBe(false);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);
        });

        test('should free the seat of the player away, its match lost on time', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);

            // When
            bob.claimTimeout();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().result() !== null);

            // Then: the match keeps its players
            expect(carol.seats()).toEqual([null, 'bob']);
            expect(alice.mySeat()).toBeNull();
            expect(carol.players()).toEqual(['alice', 'bob']);
            expect(carol.seatsOpen()).toBe(true);
            expect(bob.inMatch()).toBe(false);
        });

        test('should ignore a timeout before the first hand, once the move is played, of the player to act or of a spectator', async () => {
            // Given
            const [alice, bob, carol] = table();
            alice.claimTimeout();
            await deal(alice, bob, carol);

            // When: the timeout of Bob comes after the check of Alice
            hub.hold('bob');
            bob.claimTimeout();
            alice.bet(BetAction.CHECK);
            await settled([bob], (session: SeventeenPokerSession) => session.match().hand()?.moves === 1);
            hub.release();
            bob.claimTimeout();
            carol.claimTimeout();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => !session.sending());

            // Then
            expect(messagesOf(SPGameSessionType.TIMEOUT)).toHaveLength(4);
            expect(carol.match().result()).toBeNull();
            expect(carol.match().toAct()).toEqual(TWO);
            expect(hub.reports).toEqual([]);
        });

        test('should end the match of a player away between two hands, without a hand to settle, the deal coming after ignored', async () => {
            // Given: Alice folds the first hand, then deals the next one
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);

            // When: the timeout of Bob comes before the deal of Alice
            bob.claimTimeout();
            alice.deal();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().result() !== null && !session.sending());

            // Then
            expect(carol.match().forfeited()).toEqual(ONE);
            expect(carol.match().result()).toEqual({ winner: TWO, stacks: [145, 155] });
            expect(carol.match().outcomes()).toHaveLength(1);
            expect(carol.match().hand()?.index).toEqual(0);
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 1, outcomes: 1, forfeits: 1 });
            expect(carol.seats()).toEqual([null, 'bob']);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);
        });

        test('should ignore a timeout between two hands coming after the next deal', async () => {
            // Given
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);

            // When: the timeout of Bob names the hand over, the deal of Alice before it
            hub.hold('bob');
            bob.claimTimeout();
            alice.deal();
            await vi.waitFor(() => expect(messagesOf(SPGameSessionType.DEAL, 'alice')).toHaveLength(1));
            hub.release();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.index === 1 && !session.sending());

            // Then
            expect(messagesOf(SPGameSessionType.TIMEOUT)).toHaveLength(1);
            expect(carol.match().result()).toBeNull();
            expect(carol.match().hand()?.index).toEqual(1);
        });
    });

    describe('timeout of the deck', () => {
        /** The keys Bob gives never reach the chain once withheld, its page connected */
        let withheld: boolean;
        const withholding: { bob: Tamper } = {
            bob: (message: AppMessage) => withheld && message.type === MentalDeckMessageType.KEYS ? { ...message, type: 'withheld' } : message,
        };
        const over = (session: SeventeenPokerSession): boolean => session.match().result() !== null;
        const waitsForBob = (session: SeventeenPokerSession): Promise<void> => vi.waitFor(() => expect(session.deckWaitsFor()).toEqual(TWO), CIPHER_WAIT);

        beforeEach(() => {
            withheld = false;
        });

        /** Bob leaves for good while the first deck waits for his shuffle: his page sends nothing anymore */
        async function leftShuffling(): Promise<[SeventeenPokerSession, SeventeenPokerSession, SeventeenPokerSession]> {
            const players = table();
            const [alice, bob] = players;
            await ready(alice, bob);
            hub.hold('bob');
            await vi.waitFor(() => expect(hub.held).toHaveLength(1), CIPHER_WAIT);
            await waitsForBob(alice);
            hub.leave(rooms.get('bob') as Room<PokerPayloads>);
            return players;
        }

        /** Both players keep their hands and check until the showdown, Alice betting 10 chips */
        async function reachShowdown(alice: SeventeenPokerSession, bob: SeventeenPokerSession): Promise<void> {
            const act = async (session: SeventeenPokerSession, move: () => void): Promise<void> => {
                await settled([session], (of: SeventeenPokerSession) => of.myTurn());
                move();
            };
            await act(alice, () => alice.bet(BetAction.BET, 10));
            await act(bob, () => bob.bet(BetAction.CALL));
            await act(alice, () => alice.exchange([]));
            await act(bob, () => bob.exchange([]));
            await act(alice, () => alice.bet(BetAction.CHECK));
            await act(bob, () => bob.bet(BetAction.CHECK));
        }

        test('should end the match of a player who left while the first deck was shuffled, the other one taking the pot', async () => {
            // Given
            const [alice, , carol] = await leftShuffling();
            expect(alice.dealing()).toBe(true);

            // When
            alice.claimDeckTimeout();
            await settled([alice, carol], over);

            // Then
            expect(carol.match().forfeited()).toEqual(TWO);
            expect(carol.match().hand()?.outcome).toEqual({ end: HandEnd.FOLD, winner: ONE, pot: 10, gains: [10, 0], hands: null });
            expect(carol.match().result()).toEqual({ winner: ONE, stacks: [155, 145] });
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 1, outcomes: 1 });
            expect(carol.seats()).toEqual(['alice', null]);
            expect(carol.players()).toEqual(['alice', 'bob']);
            expect(carol.broken()).toBe(false);
            expect(carol.deckWaitsFor()).toBeNull();
            // The betting round of the hand never opened: Alice, who would speak first, has nothing to play
            expect(alice.myTurn()).toBe(false);
            expect(carol.verification()).toEqual(DeckVerification.CHECKING);
        });

        test('should start a new match with a spectator once a player left while the deck was shuffled', async () => {
            // Given
            const [alice, , carol] = await leftShuffling();
            alice.claimDeckTimeout();
            await settled([alice, carol], over);

            // When
            carol.takeSeat(TWO);
            await settled([alice, carol], (session: SeventeenPokerSession) => session.seats()[TWO] === 'carol');
            expect(alice.sending()).toBe(false);
            alice.rematch();
            await settled([alice, carol], (session: SeventeenPokerSession) => session.pastMatches().length === 1);
            await ready(alice, carol);
            await settled([alice, carol], (session: SeventeenPokerSession) => session.match().hand() !== null);

            // Then
            await settled([alice], (session: SeventeenPokerSession) => session.myTurn());
            expect(carol.pastMatches()[0]).toMatchObject({ players: ['alice', 'bob'], forfeited: TWO });
        });

        test('should tell a player back its match lost, its deck then shuffled, disclosed and checked', async () => {
            // Given
            const [alice, bob, carol] = await leftShuffling();
            alice.claimDeckTimeout();
            await settled([alice, carol], over);

            // When: the page of Bob loads again, his shuffle never sent
            bob.destroy();
            hub.held.length = 0;
            hub.release();
            const back: SeventeenPokerSession = page('bob');
            hub.replay(rooms.get('bob') as Room<PokerPayloads>);

            // Then
            await settled([back], over);
            expect(back.match().result()).toEqual(carol.match().result());
            expect(back.seats()).toEqual(['alice', null]);
            expect(back.live()).toEqual(NO_LIVE);
            await settled([alice, back, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);
            expect(hub.reports).toEqual([]);
        });

        test('should end the match of a player connected giving no key at the deal, the same way for a page joining later', async () => {
            // Given
            const [alice, bob, carol] = table(undefined, withholding);
            withheld = true;
            await ready(alice, bob);
            await waitsForBob(alice);

            // When: neither the player late nor a spectator claims
            await waitsForBob(bob);
            bob.claimDeckTimeout();
            carol.claimDeckTimeout();
            expect(messagesOf(MentalDeckMessageType.TIMEOUT)).toEqual([]);
            alice.claimDeckTimeout();
            await settled([alice, bob, carol], over);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);

            // Then: the keys disclosed since change nothing
            const dave: SeventeenPokerSession = page('dave');
            hub.replay(rooms.get('dave') as Room<PokerPayloads>);
            await settled([dave], over);
            expect(dave.match().result()).toEqual({ winner: ONE, stacks: [155, 145] });
            expect(dave.seats()).toEqual(carol.seats());
            expect(dave.live()).toEqual(NO_LIVE);
        });

        test('should end the match of a player giving no key of the cards drawn, whoever is to act', async () => {
            // Given
            const [alice, bob, carol] = table(undefined, withholding);
            await deal(alice, bob, carol);
            alice.bet(BetAction.BET, 10);
            await settled([bob], (session: SeventeenPokerSession) => session.myTurn());
            bob.bet(BetAction.CALL);
            await settled([alice], (session: SeventeenPokerSession) => session.myTurn());
            withheld = true;
            alice.exchange([0]);
            await waitsForBob(alice);

            // When
            alice.claimDeckTimeout();
            await settled([alice, bob, carol], over);

            // Then
            expect(carol.match().result()).toEqual({ winner: ONE, stacks: [165, 135] });
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, draws: [1, 0], chips: 3, outcomes: 1 });
        });

        test('should end the match of a player giving no key at the showdown, the hand over counted once', async () => {
            // Given
            const [alice, bob, carol] = table(undefined, withholding);
            await deal(alice, bob, carol);
            withheld = true;
            await reachShowdown(alice, bob);
            await waitsForBob(alice);

            // When
            alice.claimDeckTimeout();
            await settled([alice, bob, carol], over);

            // Then
            expect(carol.match().result()).toEqual({ winner: ONE, stacks: [165, 135] });
            expect(carol.match().hand()?.outcome?.hands).toBeNull();
            expect(carol.live()).toEqual({ ...NO_LIVE, deals: 1, chips: 3, outcomes: 1 });
            expect(carol.broken()).toBe(false);
        });

        test('should catch up with the history right before the timeout applies, once, on a page joining while the deck waits', async () => {
            // Given
            const [alice, , carol] = await leftShuffling();
            const dave: SeventeenPokerSession = page('dave');
            const caughtUp: number[] = [];
            dave.caughtUp.subscribe(() => caughtUp.push(dave.match().outcomes().length));
            hub.replay(rooms.get('dave') as Room<PokerPayloads>);
            await waitsForBob(dave);

            // When
            alice.claimDeckTimeout();
            await settled([carol, dave], over);
            alice.leaveSeat();
            await settled([dave], (session: SeventeenPokerSession) => session.seats()[ONE] === null);

            // Then
            expect(caughtUp).toEqual([0]);
            expect(dave.live()).toEqual({ ...NO_LIVE, outcomes: 1 });
        });

        test('should send nothing once the deck waits for nobody, and go on when the step comes before the timeout', async () => {
            // Given
            const [alice, bob, carol] = table();
            alice.claimDeckTimeout();
            await ready(alice, bob);
            hub.hold('bob');
            await vi.waitFor(() => expect(hub.held).toHaveLength(1), CIPHER_WAIT);

            // When: the shuffle of Bob comes first
            hub.hold('alice');
            alice.claimDeckTimeout();
            expect(hub.held).toHaveLength(2);
            hub.release();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().toAct() === ONE && session.deck()?.phase() === DeckPhase.READY);
            alice.claimDeckTimeout();

            // Then
            expect(messagesOf(MentalDeckMessageType.TIMEOUT)).toHaveLength(1);
            expect(carol.match().result()).toBeNull();
            expect(alice.myTurn()).toBe(true);
        });
    });

    describe('end of the match', () => {
        test('should disclose and check every deck once the match is over', async () => {
            // Given
            const [alice, bob, carol] = table({ ...SEVENTEEN_POKER_RULES, hands: 2 });

            // When
            for (let hand: number = 0; hand < 2; hand++) {
                await deal(alice, bob, carol, hand);
                const first: SeventeenPokerSession = hand === 0 ? alice : bob;
                const second: SeventeenPokerSession = hand === 0 ? bob : alice;
                first.bet(BetAction.BET, 5);
                await settled([second], (session: SeventeenPokerSession) => session.myTurn());
                second.bet(BetAction.FOLD);
                await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);
            }

            // Then
            expect(carol.match().result()).toEqual({ winner: null, stacks: [150, 150] });
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);
            expect(messagesOf(MentalDeckMessageType.DISCLOSE)).toHaveLength(4);
            expect(read(carol, ONE).every((card: PlayingCard | null) => card !== null)).toBe(true);
            expect(hub.reports).toEqual([]);
        });

        test('should tell a cheated deck once checked', async () => {
            // Given
            const [alice, bob, carol] = table({ ...SEVENTEEN_POKER_RULES, hands: 1 });
            await deal(alice, bob, carol);
            vi.spyOn(carol.deck() as NonNullable<ReturnType<typeof carol.deck>>, 'disclose').mockResolvedValue(DeckVerification.CHEATED);

            // When
            alice.bet(BetAction.FOLD);
            await settled([carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.CHEATED);

            // Then
            expect(carol.match().result()?.winner).toEqual(TWO);
        });
    });

    describe('new match', () => {
        const rules: PokerMatchRules = { ...SEVENTEEN_POKER_RULES, hands: 1 };

        /** The single hand of the match is dealt, Alice folds against nothing: Bob wins, every deck checked */
        async function played(alice: SeventeenPokerSession, bob: SeventeenPokerSession, carol: SeventeenPokerSession): Promise<void> {
            await deal(alice, bob, carol);
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);
        }

        /** The participants applied the new match */
        const restarted = (session: SeventeenPokerSession): boolean => session.pastMatches().length === 1;

        test('should open the seats once the match is over, every deck checked', async () => {
            // Given
            const [alice, bob, carol] = table(rules);
            await played(alice, bob, carol);

            // When: Alice leaves her seat, Carol takes it
            alice.leaveSeat();
            carol.takeSeat(ONE);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.seats()[ONE] === 'carol');

            // Then: the match keeps its players
            expect(alice.seatsOpen()).toBe(true);
            expect(alice.mySeat()).toBeNull();
            expect(alice.players()).toEqual(['alice', 'bob']);
            expect(alice.match().result()).toEqual({ winner: TWO, stacks: [145, 155] });
        });

        test('should not wait for the check of the decks of the match over, which ends on the line of the match', async () => {
            // Given: the check of Carol lasts until the next match started
            const [alice, bob, carol] = table(rules);
            await deal(alice, bob, carol);
            let check: (verification: DeckVerification) => void = () => undefined;
            vi.spyOn(carol.deck() as NonNullable<ReturnType<typeof carol.deck>>, 'disclose').mockReturnValue(new Promise<DeckVerification>((resolve) => check = resolve));
            alice.bet(BetAction.FOLD);
            await settled([carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.CHECKING);

            // When
            alice.leaveSeat();
            carol.takeSeat(ONE);
            bob.rematch();
            await settled([alice, bob, carol], restarted);

            // Then
            expect(carol.seats()).toEqual(['carol', 'bob']);
            expect(carol.pastMatches()[0].verification()).toEqual(DeckVerification.CHECKING);
            expect(carol.verification()).toEqual(DeckVerification.PENDING);

            // When
            check(DeckVerification.FAIR);

            // Then
            await vi.waitFor(() => expect(carol.pastMatches()[0].verification()).toEqual(DeckVerification.FAIR), CIPHER_WAIT);
            expect(carol.verification()).toEqual(DeckVerification.PENDING);
        });

        test('should start a new match once a player away lost the former one on time, its keys never given', async () => {
            // Given: Alice leaves for good, on her move
            const [alice, bob, carol] = table(rules);
            await deal(alice, bob, carol);
            alice.destroy();
            hub.leave(rooms.get('alice') as Room<PokerPayloads>);

            // When: Bob claims the timeout, Carol takes the seat of Alice, Bob starts a new match
            bob.claimTimeout();
            await settled([bob, carol], (session: SeventeenPokerSession) => session.seatsOpen());
            carol.takeSeat(ONE);
            bob.rematch();
            await settled([bob, carol], restarted);
            await deal(carol, bob, carol);

            // Then: the decks of the former match wait for the keys of Alice
            expect(carol.pastMatches()[0].verification()).toEqual(DeckVerification.CHECKING);
            expect(carol.deck()?.players).toEqual(['carol', 'bob']);
            expect(carol.myTurn()).toBe(true);
        });

        test('should open the seats and start a new match once a broken deck stopped the match', async () => {
            // Given: Bob locks the first deck with cards not of the deck
            let cheat: boolean = true;
            const [alice, bob, carol] = table(rules, {
                bob: (message: AppMessage) => cheat && message.type === MentalDeckMessageType.LOCK ? { ...message, payload: { ...message.payload as object, cards: ['1'] } } : message,
            });
            await ready(alice, bob);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.broken());
            cheat = false;

            // When: Alice leaves her seat, Carol takes it and starts a new match
            alice.leaveSeat();
            carol.takeSeat(ONE);
            carol.rematch();
            await settled([alice, bob, carol], restarted);

            // Then
            expect(carol.pastMatches()).toMatchObject([{ players: ['alice', 'bob'], result: null, forfeited: null }]);
            expect(carol.pastMatches()[0].verification()).toEqual(DeckVerification.PENDING);
            expect(carol.broken()).toBe(false);
            expect(carol.over()).toBe(false);

            // When
            await deal(carol, bob, alice);

            // Then
            expect(carol.deck()?.players).toEqual(['carol', 'bob']);
            expect(carol.myTurn()).toBe(true);
        });

        test('should disclose the decks of a match a broken deck stopped', async () => {
            // Given: a first hand played, Bob locks the deck of the second one with cards not of the deck
            let cheat: boolean = false;
            const [alice, bob, carol] = table(undefined, {
                bob: (message: AppMessage) => cheat && message.type === MentalDeckMessageType.LOCK ? { ...message, payload: { ...message.payload as object, cards: ['1'] } } : message,
            });
            await deal(alice, bob, carol);
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);
            cheat = true;

            // When
            alice.deal();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.broken());

            // Then: both players give the keys of the first deck, the broken one giving none
            await vi.waitFor(() => expect(messagesOf(MentalDeckMessageType.DISCLOSE)).toHaveLength(2), CIPHER_WAIT);
            expect(carol.verification()).toEqual(DeckVerification.PENDING);
        });

        describe('a seat freed by the other player', () => {
            test('should free the seat of the other player while the seats are open', async () => {
                // Given
                const [alice, bob, carol] = table(rules);
                await settled(sessions, (session: SeventeenPokerSession) => !session.seats().includes(null));

                // When
                bob.unseat(ONE);
                await settled(sessions, (session: SeventeenPokerSession) => session.seats()[ONE] === null);

                // Then
                expect(alice.mySeat()).toBeNull();
                expect(carol.seats()).toEqual([null, 'bob']);
            });

            test.each<{ name: string; from: string; seat: unknown; player: string }>([
                { name: 'a spectator', from: 'carol', seat: ONE, player: 'alice' },
                { name: 'a player for its own seat', from: 'alice', seat: ONE, player: 'alice' },
                { name: 'a seat that does not exist', from: 'alice', seat: 2, player: 'bob' },
                { name: 'a player for another player than the one of the seat', from: 'bob', seat: ONE, player: 'dave' },
            ])('should not free a seat asked by $name', async ({ from, seat, player }) => {
                // Given
                const [, bob, carol] = table(rules);

                // When
                hub.send({ from, type: SPGameSessionType.UNSEAT, payload: { seat, name: player } });
                bob.leaveSeat();
                await settled([carol], (session: SeventeenPokerSession) => session.seats()[TWO] === null);

                // Then
                expect(carol.seats()).toEqual(['alice', null]);
            });

            test('should not free a seat during a match', async () => {
                // Given
                const [alice, bob, carol] = table(rules);
                await deal(alice, bob, carol);

                // When
                bob.unseat(ONE);
                alice.bet(BetAction.CHECK);
                await settled([carol], (session: SeventeenPokerSession) => session.match().hand()?.moves === 1);

                // Then
                expect(carol.seats()).toEqual(['alice', 'bob']);
            });
        });

        test('should clear the table on the first request of a seated player, the first hand of the new match waiting for the players ready', async () => {
            // Given
            const [alice, bob, carol] = table(rules);
            await played(alice, bob, carol);

            // When: both players ask for it
            alice.rematch();
            bob.rematch();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => restarted(session) && !session.sending());
            await flush();

            // Then
            sessions.forEach((session: SeventeenPokerSession) => {
                expect(session.pastMatches()).toMatchObject([{ players: ['alice', 'bob'], result: { winner: TWO, stacks: [145, 155] }, forfeited: null }]);
                expect(session.match().hand()).toBeNull();
                expect(session.matchStart.waitingFor()).toEqual(['alice', 'bob']);
                expect(session.match().stacks()).toEqual([150, 150]);
                expect(session.match().outcomes()).toEqual([]);
                expect(session.match().dealer()).toEqual(TWO);
                expect(session.verification()).toEqual(DeckVerification.PENDING);
                expect(session.deck()).toBeNull();
                expect(session.cards()).toEqual([[], []]);
            });
            expect(carol.seatsOpen()).toBe(true);
        });

        test('should ignore a deal and a timeout of a former match', async () => {
            // Given: a match lost on time in its first hand, then the first hand of the next one over, Alice to deal
            const [alice, bob, carol] = table();
            await deal(alice, bob, carol);
            bob.claimTimeout();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.over());
            alice.takeSeat(ONE);
            bob.rematch();
            await settled([alice, bob, carol], restarted);
            await deal(alice, bob, carol);

            // When: the timeout of the former match comes again, at the same move
            const [timeout] = messagesOf(SPGameSessionType.TIMEOUT, 'bob');
            expect(timeout.payload).toEqual({ match: 0, hand: 0, move: 0 });
            hub.send({ ...timeout });
            await flush();

            // Then
            expect(carol.match().result()).toBeNull();
            expect(carol.seats()).toEqual(['alice', 'bob']);

            // When: a deal of the former match, for the hand to deal
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.phase === HandPhase.OVER);
            hub.send({ from: 'alice', type: SPGameSessionType.DEAL, payload: { match: 0, hand: 1 } });
            await flush();

            // Then
            expect(carol.match().hand()?.index).toEqual(0);
            expect(hub.reports).toEqual([]);

            // When: the ones of the match in progress
            alice.deal();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.match().hand()?.index === 1);
            alice.claimTimeout();
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.over());

            // Then
            expect(messagesOf(SPGameSessionType.DEAL).at(-1)?.payload).toEqual({ match: 1, hand: 1 });
            expect(messagesOf(SPGameSessionType.TIMEOUT).at(-1)?.payload).toEqual({ match: 1, hand: 1, move: 0 });
            expect(carol.match().forfeited()).toEqual(TWO);
        });

        test('should deal the hands of the new match with decks of fresh ids', async () => {
            // Given
            const [alice, bob, carol] = table(rules);
            const [one, two] = messagesOf(SPGameSessionType.SEAT).map((message: AppMessage) => (message.payload as { salt: string }).salt);
            await played(alice, bob, carol);
            bob.rematch();
            await settled([alice, bob, carol], restarted);

            // When
            await deal(alice, bob, carol);
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);

            // Then
            expect(carol.deck()?.id).toEqual(`${ one }:${ two }:1:0`);
            expect(carol.match().result()).toEqual({ winner: TWO, stacks: [145, 155] });
            expect(messagesOf(MentalDeckMessageType.DISCLOSE)).toHaveLength(4);
            expect(hub.reports).toEqual([]);
        });

        test('should seat the players of the new match', async () => {
            // Given: Alice leaves her seat once the match is over, Carol takes it
            const [alice, bob, carol] = table(rules);
            await played(alice, bob, carol);
            alice.leaveSeat();
            carol.takeSeat(ONE);

            // When
            carol.rematch();
            await settled([alice, bob, carol], restarted);

            // Then
            expect(alice.players()).toEqual(['carol', 'bob']);
            expect(alice.pastMatches()[0].players).toEqual(['alice', 'bob']);

            // When
            await deal(carol, bob, alice);

            // Then
            expect(carol.deck()?.players).toEqual(['carol', 'bob']);
            expect(carol.seatsOpen()).toBe(false);
        });

        test.each<{ name: string; from: string; match: number }>([
            { name: 'a spectator', from: 'carol', match: 1 },
            { name: 'another match', from: 'alice', match: 2 },
        ])('should not start a new match asked by $name', async ({ from, match }) => {
            // Given
            const [alice, bob, carol] = table(rules);
            await played(alice, bob, carol);

            // When
            hub.send({ from, type: SPGameSessionType.REMATCH, payload: { match } });
            alice.leaveSeat();
            await settled([carol], (session: SeventeenPokerSession) => session.seats()[ONE] === null);

            // Then
            expect(carol.pastMatches()).toEqual([]);
        });

        test('should not start a new match before the match is over, nor with a free seat', async () => {
            // Given
            const [alice, bob, carol] = table(rules);
            await deal(alice, bob, carol);

            // When
            alice.rematch();
            await settled([alice], (session: SeventeenPokerSession) => !session.sending());

            // Then
            expect(carol.pastMatches()).toEqual([]);
            expect(carol.match().hand()?.index).toEqual(0);

            // When: Alice leaves once the match is over, then asks for a new match
            alice.bet(BetAction.FOLD);
            await settled([alice, bob, carol], (session: SeventeenPokerSession) => session.verification() === DeckVerification.FAIR);
            bob.leaveSeat();
            alice.rematch();
            await settled([alice], (session: SeventeenPokerSession) => !session.sending());

            // Then
            expect(carol.pastMatches()).toEqual([]);
        });

        test('should play the former matches again on a page reloaded during a new match', async () => {
            // Given
            const [alice, bob, carol] = table(rules);
            await played(alice, bob, carol);
            alice.rematch();
            await settled([alice, bob, carol], restarted);
            await deal(alice, bob, carol);
            const cards: Array<PlayingCard | null> = read(bob, TWO);

            // When
            bob.destroy();
            hub.close(rooms.get('bob') as Room<PokerPayloads>);
            const reloaded: SeventeenPokerSession = page('bob', rules);
            hub.replay(rooms.get('bob') as Room<PokerPayloads>);
            await settled([reloaded], (session: SeventeenPokerSession) => restarted(session) && known(session, TWO));

            // Then
            expect(read(reloaded, TWO)).toEqual(cards);
            expect(reloaded.deck()?.id).toEqual(carol.deck()?.id);
            expect(reloaded.match().stacks()).toEqual([145, 145]);
            expect(reloaded.verification()).toEqual(DeckVerification.PENDING);
            alice.bet(BetAction.CHECK);
            await settled([reloaded], (session: SeventeenPokerSession) => session.myTurn());
            expect(hub.reports).toEqual([]);
        });
    });

    test('should give back its cards to a player reloading the page', async () => {
        // Given
        const [alice, bob, carol] = table();
        await deal(alice, bob, carol);
        const cards: Array<PlayingCard | null> = read(bob, TWO);

        // When: the page of Bob loads again, the chain replaying its messages
        bob.destroy();
        hub.close(rooms.get('bob') as Room<PokerPayloads>);
        const reloaded: SeventeenPokerSession = page('bob');
        // The player to act when the session caught up with the history
        const caughtUp: Array<PokerSeat | null | undefined> = [];
        reloaded.caughtUp.subscribe(() => caughtUp.push(reloaded.match().hand()?.round.toAct));
        hub.replay(rooms.get('bob') as Room<PokerPayloads>);
        await settled([reloaded], (session: SeventeenPokerSession) => known(session, TWO));

        // Then: the messages of the game it caught up with are its history, no change of the table applied live
        expect(read(reloaded, TWO)).toEqual(cards);
        expect(reloaded.mySeat()).toEqual(TWO);
        expect(reloaded.live()).toEqual(NO_LIVE);
        expect(reloaded.seatsTaken()).toEqual(0);
        expect(caughtUp).toEqual([]);

        // When: the first live message, a check moving no chips
        alice.bet(BetAction.CHECK);
        await settled([reloaded], (session: SeventeenPokerSession) => session.myTurn());

        // Then: caught up once, right before it applied
        expect(reloaded.match().hand()?.round.toAct).toEqual(TWO);
        expect(caughtUp).toEqual([ONE]);
        expect(reloaded.live()).toEqual(NO_LIVE);
        expect(reloaded.seatsTaken()).toEqual(0);
    });

    test('should stop receiving the messages once destroyed', async () => {
        // Given
        const alice: SeventeenPokerSession = page('alice');
        alice.destroy();

        // When
        alice.takeSeat(ONE);
        await flush();

        // Then
        expect(alice.seats()).toEqual([null, null]);
    });
});
