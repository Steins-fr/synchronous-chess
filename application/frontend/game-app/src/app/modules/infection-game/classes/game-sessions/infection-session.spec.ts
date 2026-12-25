import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { configureMatch, getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { TEST_GROUP } from '@testing/sra-test-group';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MatchPlayer } from '../contacts/match-player';
import { SealedEnvelope } from '../contacts/sealed-envelope';
import { DrawMove, DrawPlayer } from '../draw/draw-player';
import { InfectionDraw } from '../draw/infection-draw';
import { InfectionEvent, InfectionEventKind, InfectionGameState, InfectionPhase, InfectionResult } from '../rules/infection-game-state';
import { INFECTION_RULES, InfectionSetup, VictoryRule } from '../rules/infection-rules';
import { IGGameSessionType, infectionBlockChains, InfectionPayloads } from './infection-messages';
import { InfectionSession } from './infection-session';
import { MatchDraw, MatchMoves } from './played-infection-game';

const PLAYERS: ReadonlyArray<string> = ['alice', 'bob', 'carol', 'dave', 'erin'];
const SETUP: InfectionSetup = { length: 300, victory: VictoryRule.RANKING, threshold: 3 };
const DEFAULT_SETUP: InfectionSetup = { length: 600, victory: VictoryRule.THRESHOLD, threshold: 2 };
/** The time of the chain past any step of the draw: a claim then counts */
const LATER: number = 1_000_000;
const { KEY, DEAL, VERDICT, ROTATE } = IGGameSessionType;
const DRAW_TYPES: ReadonlyArray<string> = [KEY, DEAL, VERDICT, ROTATE];

type Tamper = (message: AppMessage) => AppMessage;

/** A cheating client changing the messages of a type */
function tampering(type: IGGameSessionType, change: (payload: never) => unknown): Tamper {
    return (message: AppMessage) => message.type === type ? { ...message, payload: change(message.payload as never) } : message;
}

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });

describe('InfectionSession', { timeout: 30_000 }, () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    let hub: RoomHub<InfectionPayloads>;
    let rooms: Map<string, Room<InfectionPayloads>>;
    let sessions: Map<string, InfectionSession>;

    function page(name: string, tamper?: Tamper): InfectionSession {
        const room: Room<InfectionPayloads> = hub.room(name, tamper);
        const session = new InfectionSession(room, { cipher });
        rooms.set(name, room);
        sessions.set(name, session);
        return session;
    }

    const of = (name: string): InfectionSession => sessions.get(name) as InfectionSession;
    const drawOf = (name: string): InfectionDraw => (of(name).played().draw() as MatchDraw).draw;

    async function settled(check: (session: InfectionSession) => boolean): Promise<void> {
        await eventually(() => sessions.forEach((session: InfectionSession) => expect(check(session)).toBe(true)));
    }

    /** The players seated in that order, Zoe watching */
    async function seated(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        PLAYERS.forEach((name: string) => page(name, tampers[name]));
        page('zoe');
        PLAYERS.forEach((name: string, seat: number) => of(name).takeSeat(seat));
        await settled((session: InfectionSession) => session.matchStart.players().length === PLAYERS.length);
    }

    /** Every player ready: the draw begins */
    async function ready(): Promise<void> {
        getReady(sessions.values());
        await settled((session: InfectionSession) => session.started());
    }

    async function drawn(): Promise<void> {
        await settled((session: InfectionSession) => session.game() !== null);
    }

    function messagesOf(type: IGGameSessionType, from?: string): AppMessage[] {
        return hub.delivered.filter((message: AppMessage) => message.type === type && (from === undefined || message.from === from));
    }

    /** The page of a player reloaded: its secrets are in its tab, the chain comes again */
    function reload(name: string): void {
        of(name).destroy();
        hub.close(rooms.get(name) as Room<InfectionPayloads>);
        const history: AppMessage[] = [...hub.delivered];
        page(name);
        hub.replay(rooms.get(name) as Room<InfectionPayloads>, history);
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<InfectionPayloads>();
        rooms = new Map();
        sessions = new Map();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        sessions.forEach((session: InfectionSession) => session.destroy());
        vi.restoreAllMocks();
    });

    test('should play the rules of the manga by default', () => {
        const session = new InfectionSession(hub.room('yann'));
        expect(session.rules).toBe(INFECTION_RULES);
        expect([session.matchStart.setup(), session.setup(), session.secretsLost()]).toEqual([DEFAULT_SETUP, null, false]);
        expect([session.awaited(), session.step(), session.phaseTime()]).toEqual([[], 0, INFECTION_RULES.drawTime]);
        expect([session.board(), session.myRoom(), session.roomEvents().size, session.conversations()]).toEqual([null, null, 0, []]);
    });

    test('should route every message of the game to its chain', () => {
        expect(Object.keys(infectionBlockChains).sort()).toEqual(Object.values(IGGameSessionType).sort());
        expect(new Set(Object.values(infectionBlockChains))).toEqual(new Set([BlockChainName.INFECTION]));
    });

    test('should draw the first infected once every player is ready, 5 at least, every page holding the same draw', async () => {
        // Given 4 players ready
        PLAYERS.slice(0, 4).forEach((name: string) => page(name));
        page('zoe');
        PLAYERS.slice(0, 4).forEach((name: string, seat: number) => of(name).takeSeat(seat));
        await settled((session: InfectionSession) => session.matchStart.players().length === 4);
        await configureMatch(sessions.values(), SETUP);
        getReady(sessions.values());
        await settled((session: InfectionSession) => session.matchStart.ready().length === 4);
        expect(of('zoe').started()).toBe(false);

        // When the fifth one is
        hub.time = 5000;
        page('erin');
        hub.replay(rooms.get('erin') as Room<InfectionPayloads>);
        of('erin').takeSeat(7);
        await settled((session: InfectionSession) => session.matchStart.players().length === 5);
        await ready();
        await drawn();

        // Then
        expect(DRAW_TYPES.map((type: string) => messagesOf(type as IGGameSessionType).length)).toEqual([5, 5, 5, 3]);
        sessions.forEach((_, name: string) => expect(drawOf(name).list).toEqual(drawOf('zoe').list));
        const game = of('zoe').game();
        expect([game?.players, game?.setup, game?.startedAt, game?.phase()]).toEqual([5, SETUP, 5000, InfectionPhase.PLAYING]);
        expect([of('zoe').setup(), of('zoe').awaited(), of('zoe').phaseTime()]).toEqual([SETUP, [], SETUP.length]);
        expect(of('zoe').played().draw()?.player).toBeNull();
        expect(hub.reports).toEqual([]);
        expect(of('zoe').step()).toBeGreaterThan(drawOf('zoe').step);
    });

    test('should refuse settings the rules do not offer', async () => {
        await seated();
        of('alice').configure({ ...SETUP, threshold: 1 });
        await eventually(() => expect(hub.reported()).toContain(`zoe ${ CheatReason.INVALID_MESSAGE } alice`));
    });

    test('should free the seat of a player away before the match', async () => {
        await seated();
        hub.leave(rooms.get('bob') as Room<InfectionPayloads>);
        sessions.get('bob')?.destroy();
        sessions.delete('bob');
        of('alice').unseat(1);
        await settled((session: InfectionSession) => session.tableSeats.seatOf('bob') === null);
    });

    test('should ignore a message of the draw out of a draw, of a spectator, of another attempt, or once the draw is done', async () => {
        await seated();
        const forged = (from: string, attempt: number): void => hub.send({ from, type: KEY, payload: { game: 0, attempt, key: '0' } });
        forged('alice', 0);
        await ready();
        forged('zoe', 0);
        forged('alice', 1);
        await drawn();
        forged('alice', 0);
        await eventually(() => expect(messagesOf(KEY)).toHaveLength(9));

        expect(hub.reports).toEqual([]);
        expect(of('zoe').started()).toBe(true);
    });

    test.each<[IGGameSessionType, CheatReason, (payload: Record<string, unknown>) => unknown]>([
        [KEY, CheatReason.INVALID_LOAD, (payload) => ({ ...payload, key: '1' })],
        [DEAL, CheatReason.INVALID_LOAD, (payload) => ({ ...payload, commitments: [] })],
        [VERDICT, CheatReason.INVALID_SHARE, (payload) => ({ ...payload, complaint: { dealer: 0 } })],
        [ROTATE, CheatReason.INVALID_SPIN, (payload) => ({ ...payload, list: [...payload['list'] as unknown[]].reverse() })],
    ])('should take its seat from a player cheating with %s, then draw again without it', async (type, reason, change) => {
        await seated({ bob: tampering(type, change) });
        getReady(sessions.values());
        await settled((session: InfectionSession) => session.played().attempt === 1);
        await settled((session: InfectionSession) => !session.started() && session.matchStart.players().length === 4);

        expect(hub.reported().sort()).toEqual([...sessions.keys()].map((name: string) => `${ name } ${ reason } bob`).sort());
        expect([of('zoe').played().index, of('zoe').played().attempt, of('zoe').tableSeats.seatOf('bob')]).toEqual([0, 1, null]);

        // When another player takes the seat
        of('zoe').takeSeat(1);
        await settled((session: InfectionSession) => session.matchStart.players().length === 5);
        await ready();
        await drawn();
        expect(of('bob').played().players()).toEqual(['alice', 'zoe', 'carol', 'dave', 'erin']);
    });

    test('should take its seat from the dealer of a wrong value', async () => {
        await seated({ bob: tampering(DEAL, (payload: { shares: Array<string | null> }) =>
            ({ ...payload, shares: payload.shares.map((share: string | null, player: number) => player === 3 ? '5' : share) })) });
        getReady(sessions.values());
        await settled((session: InfectionSession) => session.played().attempt === 1);
        await settled((session: InfectionSession) => !session.started() && session.matchStart.players().length === 4);

        expect(new Set(hub.reports.map(([, { from, type }, reason]) => `${ from } ${ type } ${ reason }`))).toEqual(new Set([`bob ${ DEAL } ${ CheatReason.INVALID_SHARE }`]));
    });

    test.each([[KEY, 0], [DEAL, 1], [VERDICT, 2], [ROTATE, 4]])('should free the seat of a player not sending %s in time, once claimed', async (type, step) => {
        // Given Bob never sends its message: another one takes its place
        await seated({ bob: (message: AppMessage) => message.type === type ? { ...message, type: 'IG_lost' } : message });
        await ready();
        await settled((session: InfectionSession) => session.step() === step && session.awaited().join() === 'bob');

        // When claimed too early
        hub.time = 40_000;
        of('carol').claimTimeout();
        await eventually(() => expect(of('carol').voidedClaims()).toBe(1));
        expect(of('carol').started()).toBe(true);

        // Then in time
        hub.time = LATER;
        of('carol').claimTimeout();
        await settled((session: InfectionSession) => !session.started());
        expect([of('zoe').tableSeats.seatOf('bob'), of('zoe').played().attempt]).toEqual([null, 1]);
        expect(hub.reports).toEqual([]);
    });

    test('should leave a move of the local player on its way when its page sends a message of the draw by itself', async () => {
        await seated();
        await ready();
        await drawn();
        hub.hold('alice');
        of('alice').claimTimeout();

        hub.send({ ...messagesOf(KEY, 'alice')[0] });
        await new Promise((resolve) => setTimeout(resolve));
        expect(of('alice').sending()).toBe(true);

        hub.release();
        await eventually(() => expect(of('alice').sending()).toBe(false));
    });

    test('should make a step again once it failed, the chain going on', async () => {
        vi.spyOn(DrawPlayer.prototype, 'move').mockRejectedValueOnce(new Error('no key'));
        await seated();
        await ready();
        await drawn();

        expect(TimedLogger.error).toHaveBeenCalledWith(`The match ${ of('zoe').played().id() } failed`, new Error('no key'));
    });

    describe('a page reloaded', () => {
        test.each([[KEY, 0], [DEAL, 1], [VERDICT, 2], [ROTATE, 4]])('should go on with the draw, its %s awaited', async (type, step) => {
            await seated({ bob: (message: AppMessage) => message.type === type ? { ...message, type: 'IG_lost' } : message });
            await ready();
            await settled((session: InfectionSession) => session.step() === step && session.awaited().join() === 'bob');

            reload('bob');
            await drawn();

            expect(drawOf('bob').list).toEqual(drawOf('alice').list);
            expect(of('bob').secretsLost()).toBe(false);
            expect(hub.reports).toEqual([]);
        });

        test('should drop the message of a step past while it was made', async () => {
            await seated({ bob: (message: AppMessage) => message.type === KEY ? { ...message, type: 'IG_lost' } : message });
            await ready();
            await settled((session: InfectionSession) => session.awaited().join() === 'bob');
            const lost: AppMessage = hub.delivered.find(({ type }: AppMessage) => type === 'IG_lost') as AppMessage;

            // When the message sent before the reload comes as the page makes it again
            const makeMove = DrawPlayer.prototype.move;
            vi.spyOn(DrawPlayer.prototype, 'move').mockImplementationOnce(async function (this: DrawPlayer): Promise<DrawMove | null> {
                const move: DrawMove | null = await makeMove.call(this);
                hub.send({ ...lost, type: KEY });
                await eventually(() => expect(of('bob').step()).toBe(1));
                return move;
            });
            reload('bob');
            await drawn();

            expect(messagesOf(KEY, 'bob')).toHaveLength(1);
            expect(hub.reports).toEqual([]);
        });

        test('should tell its secrets lost with its tab, sending nothing more', async () => {
            await seated({ bob: (message: AppMessage) => message.type === DEAL ? { ...message, type: 'IG_lost' } : message });
            await ready();
            await settled((session: InfectionSession) => session.awaited().join() === 'bob');

            sessionStorage.clear();
            reload('bob');

            await eventually(() => expect(of('bob').secretsLost()).toBe(true));
            expect(messagesOf(DEAL, 'bob')).toEqual([]);
        });
    });

    describe('the hall', () => {
        const [ALICE, BOB, CAROL, DAVE] = [0, 1, 2, 3];
        const { ASK, ACCEPT, CONCLUDE, CONFIRM, HEAL, FINISH } = IGGameSessionType;

        const gameOf = (name: string): InfectionGameState => of(name).game() as InfectionGameState;
        const contacts = (session: InfectionSession): number =>
            (session.game() as InfectionGameState).events().filter(({ kind }: InfectionEvent) => kind === InfectionEventKind.CONTACT).length;

        async function meeting(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
            await seated(tampers);
            await configureMatch(sessions.values(), SETUP);
            await ready();
            await drawn();
        }

        /** A player asks another one, every page showing it */
        async function asked(from: number, to: number): Promise<number> {
            void of(PLAYERS[from]).askContact(to);
            await settled((session: InfectionSession) => (session.game() as InfectionGameState).hall.requests().some((request) => request.from === from && request.to === to));
            return gameOf('zoe').hall.requests().find((request) => request.from === from)?.id as number;
        }

        async function met(from: number, to: number): Promise<void> {
            const before: number = contacts(of('zoe'));
            await of(PLAYERS[to]).acceptContact(await asked(from, to));
            await settled((session: InfectionSession) => contacts(session) === before + 1);
        }

        /** The veiled states, alike on every page */
        function states(): ReadonlyArray<ElGamalCipherText> {
            const every: ReadonlyArray<string> = [...sessions.values()].map((session: InfectionSession) =>
                JSON.stringify(PLAYERS.map((_, player: number) => ExponentialElGamal.toHex((session.played().moves() as MatchMoves).moves.ledger.stateOf(player)))));
            expect(new Set(every).size).toBe(1);
            return PLAYERS.map((_, player: number) => (of('zoe').played().moves() as MatchMoves).moves.ledger.stateOf(player));
        }

        test('should make a contact asked then accepted, both pages changing the states by themselves', async () => {
            await meeting();
            const before: ReadonlyArray<ElGamalCipherText> = states();
            await met(ALICE, BOB);

            const after: ReadonlyArray<ElGamalCipherText> = states();
            expect(after.map((state, player: number) => state.c1 === before[player].c1)).toEqual([false, false, true, true, true]);
            expect([ASK, ACCEPT, CONCLUDE, CONFIRM].map((type) => messagesOf(type).map(({ from }: AppMessage) => from))).toEqual([['alice'], ['bob'], ['alice'], ['bob']]);
            expect([of('alice').sending(), of('bob').sending(), of('zoe').canMove(), of('carol').canMove()]).toEqual([false, false, false, true]);
            expect(hub.reports).toEqual([]);
            expect(of('zoe').played().moves()?.player).toBeNull();
        });

        test('should go on after a reload, in the middle of a contact or after some', async () => {
            await meeting();
            await met(ALICE, BOB);
            await met(CAROL, BOB);
            reload('bob');
            await settled((session: InfectionSession) => contacts(session) === 2);
            of('alice').heal();
            await met(BOB, ALICE);

            // Alice's page closes before it concludes
            const id: number = await asked(ALICE, CAROL);
            of('alice').destroy();
            hub.close(rooms.get('alice') as Room<InfectionPayloads>);
            await of('carol').acceptContact(id);
            await eventually(() => expect(messagesOf(ACCEPT, 'carol')).toHaveLength(1));
            reload('alice');
            await settled((session: InfectionSession) => contacts(session) === 4);
            states();
            expect(hub.reports).toEqual([]);
        });

        test('should accept the contact another player asked for already, asking it', async () => {
            await meeting();
            await asked(ALICE, BOB);
            await of('bob').askContact(ALICE);
            await settled((session: InfectionSession) => contacts(session) === 1);
        });

        test('should not accept a contact while it makes another one, its device about to change', async () => {
            await meeting();
            const [first, second]: [number, number] = [await asked(BOB, CAROL), await asked(ALICE, BOB)];
            await of('carol').acceptContact(first);
            hub.hold('carol');
            await eventually(() => expect(hub.held.map(({ type }: AppMessage) => type)).toEqual([CONFIRM]));

            // When the contact is about to be made
            await of('bob').acceptContact(second);
            expect(messagesOf(ACCEPT, 'bob')).toEqual([]);

            // Then once it is
            hub.release();
            await settled((session: InfectionSession) => contacts(session) === 1);
            await of('bob').acceptContact(second);
            await settled((session: InfectionSession) => contacts(session) === 2);
        });

        test('should refuse a contact, or withdraw it', async () => {
            await meeting();
            of('bob').refuseContact(await asked(ALICE, BOB));
            await settled((session: InfectionSession) => session.game()?.hall.requests().length === 0);
            await of('zoe').acceptContact(await asked(ALICE, CAROL));
            expect(messagesOf(ACCEPT)).toEqual([]);
            of('alice').withdrawContact();
            await settled((session: InfectionSession) => session.game()?.hall.requests().length === 0);
        });

        test('should heal, then end the match once every player agrees, but the ones away', async () => {
            await meeting();
            of('alice').heal();
            await settled((session: InfectionSession) => session.game()?.healings.counts()[ALICE] === 1);
            hub.leave(rooms.get('bob') as Room<InfectionPayloads>);
            of('bob').destroy();
            sessions.delete('bob');
            ['alice', 'carol', 'dave', 'erin'].forEach((name: string) => of(name).agreeToEnd(true));

            await settled((session: InfectionSession) => session.game()?.phase() === InfectionPhase.DISCLOSING);
            expect(messagesOf(FINISH)[0].payload).toMatchObject({ agreed: true, away: [BOB] });
            // Nobody moves anymore
            const { length } = hub.delivered;
            of('alice').heal();
            of('alice').agreeToEnd(false);
            of('alice').refuseContact(0);
            of('alice').withdrawContact();
            of('alice').enterCheck();
            of('alice').leaveCheck();
            void of('alice').askContact(CAROL);
            await of('alice').acceptContact(0);
            expect(hub.delivered).toHaveLength(length);
        });

        test('should leave a contact its other page does not conclude, neither state changed', async () => {
            await meeting({ alice: (message: AppMessage) => message.type === CONCLUDE ? { ...message, type: 'IG_lost' } : message });
            const before: ReadonlyArray<ElGamalCipherText> = states();
            await of('bob').acceptContact(await asked(ALICE, BOB));
            await settled((session: InfectionSession) => session.game()?.hall.inProgress().length === 1);

            // Bob accepts another one once its time is over by its clock, the chain not dropping it yet
            const other: number = await asked(CAROL, BOB);
            await of('bob').acceptContact(other);
            expect(messagesOf(ACCEPT, 'bob')).toHaveLength(1);

            // The page of Alice does not make it again as the chain goes on
            of('dave').heal();
            await settled((session: InfectionSession) => session.game()?.healings.counts()[3] === 1);
            hub.time += 10_000;
            vi.spyOn(of('bob').clock, 'now').mockReturnValue(hub.time);
            await of('bob').acceptContact(other);
            await settled((session: InfectionSession) => session.game()?.hall.inProgress()[0]?.id === other || contacts(session) === 1);
            expect(states()[0]).toEqual(before[0]);
            await settled((session: InfectionSession) => contacts(session) === 1);
        });

        test.each<[string, Record<string, Tamper>]>([
            ['a wrong opening accepting', { bob: tampering(ACCEPT, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, tag: 'a'.repeat(64) } })) }],
            ['wrong new states', { alice: tampering(CONCLUDE, (payload: { states: unknown[] }) => ({ ...payload, states: [...payload.states].reverse() })) }],
        ])('should not count a contact with %s', async (_, tampers) => {
            await meeting(tampers);
            await of('bob').acceptContact(await asked(ALICE, BOB));
            await settled((session: InfectionSession) => session.game()?.hall.inProgress().length === 1);
            await new Promise((resolve) => setTimeout(resolve, 200));
            expect(messagesOf(CONFIRM)).toEqual([]);
        });

        test('should not accept a contact with its secrets lost', async () => {
            await meeting();
            const id: number = await asked(ALICE, BOB);
            sessionStorage.clear();
            reload('bob');
            await settled((session: InfectionSession) => session.game()?.hall.requests().length === 1);
            await of('bob').acceptContact(id);
            expect([of('bob').sending(), of('bob').secretsLost(), of('bob').canMove(), messagesOf(ACCEPT).length]).toEqual([false, true, false, 0]);
        });

        describe('the check room', () => {
            const { ENTER, BLIND, SHARE } = IGGameSessionType;

            /** The state of a player in the real world, every player decrypting it */
            async function realState(player: number): Promise<number | undefined> {
                const { draw } = of('zoe').played().draw() as MatchDraw;
                const cipherText: ElGamalCipherText = states()[player];
                const shares = new Map<number, bigint>();
                for (const [index, name] of PLAYERS.entries()) {
                    shares.set(index, cipher.share(cipherText, await of(name).played().draw()?.player?.keyShare() as bigint));
                }
                return draw.thresholdKey.decrypt(cipherText, shares, 15);
            }

            test('should tell a player alone the state of its device, once, after a reload too', async () => {
                await meeting();
                await met(ALICE, BOB);
                await met(BOB, CAROL);
                of('bob').enterCheck();
                await eventually(() => expect(of('bob').reading()).not.toBeNull());

                const expected: number = await realState(BOB) as number;
                expect(of('bob').reading()).toEqual({ visit: 0, state: { infected: expected % 2 === 1, vaccines: Math.floor(expected / 2) } });
                expect([of('alice').reading(), of('zoe').reading()]).toEqual([null, null]);
                expect([messagesOf(ENTER), messagesOf(BLIND)].map((messages: AppMessage[]) => messages.length)).toEqual([1, 1]);
                expect(messagesOf(SHARE).length).toBeGreaterThanOrEqual(2);
                await settled((session: InfectionSession) => session.game()?.checked().join() === '1');

                const reading = of('bob').reading();
                reload('bob');
                await eventually(() => expect(of('bob').reading()).toEqual(reading));
                of('bob').leaveCheck();
                await settled((session: InfectionSession) => session.game()?.visit() === null);
                of('bob').enterCheck();
                of('carol').heal();
                await settled((session: InfectionSession) => session.game()?.healings.counts()[CAROL] === 1);
                expect(gameOf('zoe').visit()).toBeNull();
                expect(hub.reports).toEqual([]);
            });

            test('should read the device as it was for a player back for its answers, touching another one meanwhile', async () => {
                await meeting();
                const others: ReadonlyArray<string> = PLAYERS.filter((name: string) => name !== 'bob');
                others.forEach((name: string) => hub.hold(name));
                of('bob').enterCheck();
                await eventually(() => expect(hub.held.map(({ type }: AppMessage) => type)).toEqual([SHARE, SHARE, SHARE, SHARE]));

                // When the chain orders the answers late, as a host reading them first would
                const late: ReadonlyArray<AppMessage> = hub.held.splice(0);
                hub.time += 30_000;
                of('zoe').claimTimeout();
                await settled((session: InfectionSession) => session.game()?.visit() === null);
                hub.release();
                const before: number = await realState(BOB) as number;
                await met(CAROL, BOB);
                of('bob').enterCheck();
                await settled((session: InfectionSession) => session.game()?.visit()?.player === BOB);
                late.forEach((message: AppMessage) => hub.send(message));

                await eventually(() => expect(of('bob').reading()).toEqual({ visit: 0, state: { infected: before % 2 === 1, vaccines: 0 } }));
                expect(messagesOf(BLIND)).toHaveLength(1);
                expect(hub.reports).toEqual([]);
            });

            test('should report a state of its own not blinded, or a wrong answer, the others being enough', async () => {
                await meeting({
                    bob: tampering(BLIND, (payload: object) => ({ ...payload, blinded: '4' })),
                    carol: tampering(SHARE, (payload: object) => ({ ...payload, share: '4' })),
                });
                of('bob').enterCheck();
                await eventually(() => expect(hub.reported()).toContain(`zoe ${ CheatReason.INVALID_SHARE } bob`));
                expect(messagesOf(SHARE)).toEqual([]);
                of('bob').leaveCheck();
                await settled((session: InfectionSession) => session.game()?.visit() === null);

                hub.hold('dave');
                of('alice').enterCheck();
                await eventually(() => expect(hub.reported()).toContain(`zoe ${ CheatReason.INVALID_SHARE } carol`));
                hub.release();
                await eventually(() => expect(of('alice').reading()).not.toBeNull());
            });

            test('should ignore an answer out of a stay, or a stay asked twice', async () => {
                await meeting();
                of('bob').enterCheck();
                await eventually(() => expect(of('bob').reading()).not.toBeNull());
                const [blind, share] = [messagesOf(BLIND)[0], messagesOf(SHARE)[0]];
                [blind, share, { ...share, payload: { ...share.payload as object, visit: 7 } }, { ...blind, from: 'alice' }].forEach((message: AppMessage) => hub.send({ ...message }));
                of('carol').heal();
                await settled((session: InfectionSession) => session.game()?.healings.counts()[CAROL] === 1);
                expect(hub.reports).toEqual([]);
            });
        });

        describe('the isolated rooms', () => {
            const { SEALED, PUBLISH, VOUCH, OPEN_STAY, CLOSE } = IGGameSessionType;

            const placesOf = (session: InfectionSession): string => JSON.stringify((session.game() as InfectionGameState).rooms.places());
            const unsettled = (session: InfectionSession): string => [...(session.game() as InfectionGameState).rooms.unsettled().keys()].join();

            /** Some players enter the room, then the first one closes it */
            async function closed(...players: ReadonlyArray<number>): Promise<void> {
                for (const player of players) {
                    of(PLAYERS[player]).enterRoom(0);
                    await settled((session: InfectionSession) => session.game()?.rooms.places()[player] === 0);
                }
                const stays: number = gameOf('zoe').rooms.stays().length;
                of(PLAYERS[players[0]]).closeRoom();
                await settled((session: InfectionSession) => session.game()?.rooms.stays().length === stays + 1);
            }

            /** Alice and Bob touch each other in the room */
            async function metInside(): Promise<void> {
                void of('alice').askContact(BOB);
                await eventually(() => expect(of('bob').board()?.requests()).toHaveLength(1));
                await of('bob').askContact(ALICE);
                await eventually(() => ['alice', 'bob'].forEach((name: string) =>
                    expect(of(name).myRoom()?.events().map(({ kind }: InfectionEvent) => kind)).toEqual([InfectionEventKind.CONTACT])));
            }

            /** Alice goes back to the hall, and gives her device */
            async function left(): Promise<void> {
                of('alice').enterRoom(null);
                await eventually(() => expect(messagesOf(PUBLISH, 'alice')).toHaveLength(1));
            }

            async function healed(player: number): Promise<void> {
                of(PLAYERS[player]).heal();
                await settled((session: InfectionSession) => session.game()?.healings.counts()[player] === 1);
            }

            test('should let the players of a closed room meet unseen, then the other ones once they left it', async () => {
                await meeting();
                await closed(ALICE, BOB);
                await metInside();
                of('bob').heal();
                await eventually(() => expect(of('alice').myRoom()?.healings.counts()[BOB]).toBe(1));

                expect([of('zoe').myRoom(), of('carol').myRoom(), contacts(of('zoe')), contacts(of('alice'))]).toEqual([null, null, 0, 0]);
                expect(of('alice').board()).not.toBe(gameOf('alice').hall);
                expect(of('carol').board()).toBe(gameOf('carol').hall);
                expect([messagesOf(ASK), messagesOf(ACCEPT), messagesOf(HEAL)]).toEqual([[], [], []]);
                expect(messagesOf(SEALED)).toHaveLength(5);

                of('alice').enterRoom(null);
                await settled((session: InfectionSession) => placesOf(session) === '[null,0,null,null,null]' && unsettled(session) === '');
                expect([PUBLISH, VOUCH, OPEN_STAY].map((type) => messagesOf(type).length)).toEqual([2, 2, 0]);
                await met(CAROL, ALICE);
                states();
                expect(hub.reports).toEqual([]);

                // What each page saw inside, kept once out of the room
                const seen = (name: string): unknown => [...of(name).roomEvents()].map(([stay, events]) => [stay, events.map(({ kind }: InfectionEvent) => kind)]);
                const inside: unknown = [[0, [InfectionEventKind.CONTACT, InfectionEventKind.HEALING]]];
                expect(['alice', 'bob', 'carol', 'zoe'].map(seen)).toEqual([inside, inside, [], []]);
            });

            test('should give each stay its conversation, between its players, closed with the room', async () => {
                await meeting();
                await closed(ALICE, BOB);
                sessions.forEach((session: InfectionSession) => expect(session.conversations()).toEqual([
                    { id: 'ig-0-0-r0-0', members: ['alice', 'bob'], open: true, passing: true, title: { key: 'infection.table.room.talk', params: { room: 1, names: 'alice, bob' } } },
                ]));

                of('bob').enterRoom(null);
                await settled((session: InfectionSession) => session.conversations()[0].open === false && unsettled(session) === '');
                await closed(ALICE, CAROL);
                expect(of('zoe').conversations().map(({ id, members, open }) => [id, members, open])).toEqual([
                    ['ig-0-0-r0-0', ['alice', 'bob'], false], ['ig-0-0-r0-1', ['alice', 'carol'], true],
                ]);
            });

            test('should find its room again after a reload, and go on in it', async () => {
                await meeting();
                await closed(ALICE, BOB);
                await metInside();
                reload('bob');
                await eventually(() => expect(of('bob').myRoom()?.events()).toEqual(of('alice').myRoom()?.events()));
                of('bob').heal();
                await eventually(() => expect(of('alice').myRoom()?.healings.counts()[BOB]).toBe(1));
                expect(hub.reports).toEqual([]);
            });

            test('should not close a room out of one, nor move out of the match', async () => {
                await meeting();
                const { length } = hub.delivered;
                of('alice').closeRoom();
                of('zoe').closeRoom();
                of('zoe').enterRoom(0);
                expect(hub.delivered).toHaveLength(length);
                expect(messagesOf(CLOSE)).toEqual([]);
            });

            test('should ask for nothing in a room it can not follow anymore', async () => {
                await meeting({ alice: tampering(SEALED, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, tag: 'a'.repeat(64) } })) });
                await closed(ALICE, BOB);
                of('alice').heal();
                await eventually(() => expect(hub.reported()).toContain(`bob ${ CheatReason.INVALID_MESSAGE } alice`));
                await of('bob').askContact(ALICE);
                expect([messagesOf(SEALED, 'bob'), of('bob').sending()]).toEqual([[], false]);

                // Nor opens it to everyone, lacking the key
                of('bob').enterRoom(null);
                await settled((session: InfectionSession) => unsettled(session) === '0,1');
                vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 15_000);
                of('carol').heal();
                await settled((session: InfectionSession) => session.game()?.healings.counts()[CAROL] === 1);
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(messagesOf(OPEN_STAY, 'bob')).toEqual([]);
            });

            test.each([['present', 15_000], ['away', 30_000]])('should open its stay to everyone once nobody vouched for its device, the other player %s', async (presence, wait) => {
                await meeting({ bob: (message: AppMessage) => message.type === VOUCH ? { ...message, type: 'IG_lost' } : message });
                await closed(ALICE, BOB);
                await metInside();
                if (presence === 'away') {
                    hub.leave(rooms.get('bob') as Room<InfectionPayloads>);
                    of('bob').destroy();
                    sessions.delete('bob');
                }
                const now = vi.spyOn(performance, 'now').mockReturnValue(0);
                await left();
                now.mockReturnValue(wait - 5);
                await healed(CAROL);
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(messagesOf(OPEN_STAY)).toEqual([]);

                // When its time is over, without any message
                now.mockReturnValue(wait);
                await settled((session: InfectionSession) => !unsettled(session).startsWith('0'));
                expect(messagesOf(OPEN_STAY).map(({ from }: AppMessage) => from)).toEqual(['alice']);
                await met(ALICE, CAROL);
                expect(hub.reports).toEqual([]);
            });

            test('should wait for a player who was away, back since', async () => {
                await meeting({ bob: (message: AppMessage) => message.type === VOUCH ? { ...message, type: 'IG_lost' } : message });
                await closed(ALICE, BOB);
                const bob: InfectionSession = of('bob');
                hub.leave(rooms.get('bob') as Room<InfectionPayloads>);
                sessions.delete('bob');
                const now = vi.spyOn(performance, 'now').mockReturnValue(0);
                await left();
                await healed(CAROL);
                hub.back(rooms.get('bob') as Room<InfectionPayloads>);
                sessions.set('bob', bob);

                now.mockReturnValue(29_990);
                await healed(DAVE);
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(messagesOf(OPEN_STAY)).toEqual([]);
                now.mockReturnValue(30_000);
                await eventually(() => expect(messagesOf(OPEN_STAY, 'alice')).toHaveLength(1));
            });

            test('should not open its stay while its page is cut off from every other player', async () => {
                await meeting({ bob: (message: AppMessage) => message.type === VOUCH ? { ...message, type: 'IG_lost' } : message });
                await closed(ALICE, BOB);
                const now = vi.spyOn(performance, 'now').mockReturnValue(0);
                await left();
                const others: ReadonlyArray<[string, InfectionSession]> = [...sessions].filter(([name]) => name !== 'alice');
                others.forEach(([name]) => {
                    hub.leave(rooms.get(name) as Room<InfectionPayloads>);
                    sessions.delete(name);
                });
                now.mockReturnValue(30_000);
                await healed(ALICE);
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(messagesOf(OPEN_STAY)).toEqual([]);

                // When they are back, its wait starts again
                others.forEach(([name, session]) => {
                    hub.back(rooms.get(name) as Room<InfectionPayloads>);
                    sessions.set(name, session);
                });
                await healed(CAROL);
                now.mockReturnValue(44_990);
                await healed(DAVE);
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(messagesOf(OPEN_STAY)).toEqual([]);
                now.mockReturnValue(45_000);
                await eventually(() => expect(messagesOf(OPEN_STAY, 'alice')).toHaveLength(1));
            });

            test('should keep its stay secret, vouched for as its page was about to open it', async () => {
                await meeting();
                await closed(ALICE, BOB);
                const now = vi.spyOn(performance, 'now').mockReturnValue(0);
                hub.hold('bob');
                await left();
                await eventually(() => expect(hub.held.map(({ type }: AppMessage) => type)).toEqual([PUBLISH, VOUCH]));
                const player = (of('alice').played().moves() as MatchMoves).player as MatchPlayer;
                const openStay = player.openStay.bind(player);
                const opened = vi.spyOn(player, 'openStay').mockImplementation(async (stay: number) => {
                    const move = await openStay(stay);
                    hub.release();
                    await eventually(() => expect(unsettled(of('alice'))).toBe('1'));
                    return move;
                });
                now.mockReturnValue(15_000);
                of('carol').heal();

                await settled((session: InfectionSession) => unsettled(session) === '');
                expect(opened).toHaveBeenCalledTimes(1);
                expect(messagesOf(OPEN_STAY)).toEqual([]);
            });

            test('should not open its stay once its page is closed', async () => {
                await meeting({ bob: (message: AppMessage) => message.type === VOUCH ? { ...message, type: 'IG_lost' } : message });
                await closed(ALICE, BOB);
                const now = vi.spyOn(performance, 'now').mockReturnValue(0);
                await left();
                await healed(CAROL);
                const player = (of('alice').played().moves() as MatchMoves).player as MatchPlayer;
                const move = player.move.bind(player);
                // Closed while its page makes its steps
                const moved = vi.spyOn(player, 'move').mockImplementation(() => {
                    of('alice').destroy();
                    return move();
                });
                now.mockReturnValue(15_000);
                await healed(DAVE);
                await eventually(() => expect(moved).toHaveBeenCalled());
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(messagesOf(OPEN_STAY)).toEqual([]);
            });

            test('should still wait for its move on its way, the page having made another step by itself', async () => {
                await meeting();
                await closed(ALICE, BOB);
                void of('alice').askContact(BOB);
                await eventually(() => expect(of('bob').board()?.requests()).toHaveLength(1));
                hub.hold('alice');
                await of('bob').askContact(ALICE);
                await eventually(() => expect(hub.held).toHaveLength(1));
                of('alice').heal();
                await eventually(() => expect(hub.held).toHaveLength(2));

                // When the step of the page is in the chain, not the vaccine
                hub.send(hub.held.shift() as AppMessage);
                await eventually(() => expect(of('alice').myRoom()?.events()).toHaveLength(1));
                expect(of('alice').sending()).toBe(true);
                hub.release();
                await eventually(() => expect(of('alice').sending()).toBe(false));
            });

            test('should send everyone back to the hall after 2 minutes, then tell what they did once the match is over', async () => {
                await meeting();
                await closed(ALICE, BOB);
                await metInside();
                hub.time += 120_000;
                of('carol').heal();
                await settled((session: InfectionSession) => placesOf(session) === '[null,null,null,null,null]' && unsettled(session) === '');
                hub.time = 300_000;
                of('zoe').claimTimeout();
                await settled((session: InfectionSession) => session.over());

                expect(gameOf('zoe').events().map(({ kind }: InfectionEvent) => kind)).toEqual([
                    InfectionEventKind.STAY, InfectionEventKind.CONTACT, InfectionEventKind.HEALING, InfectionEventKind.ENDED,
                ]);
                expect(new Set([...sessions.values()].map((session: InfectionSession) => JSON.stringify(session.game()?.result()))).size).toBe(1);
                expect(hub.reports).toEqual([]);
            });
        });

        describe('the end', () => {
            const { DISCLOSE, OPEN } = IGGameSessionType;

            async function ended(): Promise<void> {
                hub.time = 300_000;
                of('zoe').claimTimeout();
                await settled((session: InfectionSession) => session.over());
            }

            test('should open every device once the time is over, the pages playing the match again', async () => {
                await meeting();
                await met(ALICE, BOB);
                await met(BOB, CAROL);
                await ended();

                const result = gameOf('zoe').result() as InfectionResult;
                expect(new Set([...sessions.values()].map((session: InfectionSession) => JSON.stringify(session.game()?.result()))).size).toBe(1);
                expect(result.standings).toHaveLength(5);
                expect([result.outcomes.length, result.cheaters, result.unverified, hub.reports]).toEqual([2, [], [], []]);
                expect(messagesOf(DISCLOSE)).toHaveLength(5);
                expect(messagesOf(OPEN).length).toBeGreaterThanOrEqual(3);
            });

            test('should void a claim naming the phase the time over opens, its players having no time to act yet', async () => {
                await meeting();
                await met(ALICE, BOB);
                hub.time = 300_000;
                hub.send({ from: 'bob', type: IGGameSessionType.TIMEOUT, payload: { game: 0, attempt: 0, step: of('zoe').step() + 1 } });
                await settled((session: InfectionSession) => session.over());

                expect(messagesOf(DISCLOSE)).toHaveLength(5);
                expect((gameOf('zoe').result() as InfectionResult).standings).toHaveLength(5);
                expect(of('bob').voidedClaims()).toBe(1);
            });

            test('should go on with the end after a reload, and ignore what comes too late', async () => {
                await meeting({ bob: (message: AppMessage) => message.type === DISCLOSE ? { ...message, type: 'IG_lost' } : message });
                await met(ALICE, BOB);
                hub.time = 300_000;
                of('zoe').claimTimeout();
                await settled((session: InfectionSession) => session.awaited().join() === 'bob');
                reload('bob');
                await settled((session: InfectionSession) => session.over());

                [messagesOf(DISCLOSE)[0], messagesOf(OPEN)[0]].forEach((message: AppMessage) => hub.send({ ...message }));
                await eventually(() => expect(of('zoe').over()).toBe(true));
                expect(hub.reports).toEqual([]);
            });

            test('should name two accomplices who forged their states, out of the ranking', async () => {
                // Given both pages giving each other the state of the other one, and Bob confirming it
                await meeting({ alice: tampering(CONCLUDE, (payload: { states: unknown[] }) => ({ ...payload, states: [...payload.states].reverse() })) });
                const id: number = await asked(ALICE, BOB);
                await of('bob').acceptContact(id);
                await settled((session: InfectionSession) => session.game()?.hall.inProgress()[0]?.concluded === true);
                hub.send({ from: 'bob', type: CONFIRM, payload: { game: 0, attempt: 0, contact: id } });
                await settled((session: InfectionSession) => contacts(session) === 1);
                await ended();

                const result = gameOf('zoe').result() as InfectionResult;
                expect([result.cheaters, result.standings.map(({ player }) => player).sort()]).toEqual([[ALICE, BOB], [2, 3, 4]]);
                expect(hub.reports.filter(([page]) => page === 'zoe').map(([, { from, type }, reason]) => [from, type, reason])).toEqual([
                    ['alice', CONCLUDE, CheatReason.INVALID_REVEAL], ['bob', CONFIRM, CheatReason.INVALID_REVEAL],
                ]);
            });

            test('should not rank two players gone without disclosing their contact, the others enough to open the draw', async () => {
                await meeting();
                await met(ALICE, BOB);
                ['alice', 'bob'].forEach((name: string) => {
                    hub.leave(rooms.get(name) as Room<InfectionPayloads>);
                    of(name).destroy();
                    sessions.delete(name);
                });
                hub.time = 300_000;
                of('zoe').claimTimeout();
                await settled((session: InfectionSession) => session.awaited().join() === 'alice,bob');
                hub.time += 15_000;
                of('carol').claimTimeout();
                await settled((session: InfectionSession) => session.over());

                expect(gameOf('zoe').result()).toMatchObject({ cheaters: [], unverified: [ALICE, BOB] });
                expect(hub.reports).toEqual([]);
            });

            test('should report a wrong journal, or a wrong share of the draw, whose players are late then', async () => {
                await meeting({
                    alice: tampering(DISCLOSE, (payload: object) => ({ ...payload, journal: 'a' })),
                    bob: tampering(OPEN, (payload: object) => ({ ...payload, share: '4' })),
                });
                hub.time = 300_000;
                of('zoe').claimTimeout();
                await settled((session: InfectionSession) => session.awaited().join() === 'alice');
                hub.time += 15_000;
                of('carol').claimTimeout();
                await settled((session: InfectionSession) => session.over());
                expect(hub.reported().filter((report: string) => report.startsWith('zoe'))).toContain(`zoe ${ CheatReason.INVALID_REVEAL } alice`);
                expect(gameOf('zoe').result()?.world).not.toBeNull();
            });

            test('should send nothing without its secrets, nor find what it read again', async () => {
                await meeting();
                of('bob').enterCheck();
                await settled((session: InfectionSession) => session.game()?.checked().length === 1);
                sessionStorage.clear();
                reload('bob');
                hub.time = 300_000;
                of('zoe').claimTimeout();
                await settled((session: InfectionSession) => session.awaited().join() === 'bob');
                hub.time += 15_000;
                of('carol').claimTimeout();
                await settled((session: InfectionSession) => session.over());
                expect(of('bob').reading()).toBeNull();
                expect([messagesOf(DISCLOSE, 'bob'), messagesOf(OPEN, 'bob')]).toEqual([[], []]);
            });
        });

        test('should report a message no page of the app sends, ignoring the ones out of the match', async () => {
            await meeting();
            const send = (from: string, type: IGGameSessionType, payload: object, game: number = 0): void => hub.send({ from, type, payload: { game, attempt: 0, ...payload } });
            const { seal } = { seal: { nonce: 'a'.repeat(24), tag: 'a'.repeat(64), data: '', keys: ['a'.repeat(64)] } };
            send('zoe', ACCEPT, {});
            send('bob', ACCEPT, {}, 1);
            send('bob', CONFIRM, { contact: 0 });
            send('bob', ACCEPT, { contact: 0, seal });
            send('alice', CONCLUDE, { contact: 0, seal, states: [['4', '4'], ['4', '4']] });
            send('bob', ACCEPT, { contact: 0 });
            send('alice', CONCLUDE, { contact: 0, seal });
            send('alice', CONCLUDE, { contact: 0, seal, states: [['4', '4']] });
            send('alice', CONCLUDE, { contact: 0, states: [['4', '4'], ['4', '4']] });
            send('dave', FINISH, { agreed: 1, away: [] });
            send('dave', FINISH, { agreed: true, away: 'bob' });
            send('dave', FINISH, { agreed: true, away: ['bob'] });
            of('carol').heal();
            await settled((session: InfectionSession) => session.game()?.healings.counts()[CAROL] === 1);

            expect(hub.reported().filter((report: string) => report.startsWith('zoe'))).toEqual(
                ['bob', 'alice', 'alice', 'alice', 'dave', 'dave', 'dave'].map((name: string) => `zoe ${ CheatReason.INVALID_MESSAGE } ${ name }`));
            expect(messagesOf(HEAL)).toHaveLength(1);
        });
    });

    test('should end the match with its time, then start another one, with other secrets', async () => {
        await seated();
        await configureMatch(sessions.values(), SETUP);
        await ready();
        await drawn();
        const first: InfectionDraw = drawOf('zoe');
        const stored = (): number => Array.from({ length: sessionStorage.length }, (_, index: number) => sessionStorage.key(index))
            .filter((key: string | null) => key?.includes(first.options.id)).length;
        const before: number = stored();

        // When a message comes past the end, whatever it is
        hub.time = 300_000;
        of('zoe').claimTimeout();
        await settled((session: InfectionSession) => session.over());
        of('dave').rematch();
        await settled((session: InfectionSession) => session.pastGames().length === 1 && !session.started());

        // Then
        expect(before).toBeGreaterThan(0);
        expect(stored()).toEqual(0);
        await ready();
        await drawn();
        expect([of('zoe').played().index, of('zoe').setup()]).toEqual([1, SETUP]);
        expect(drawOf('zoe').thresholdKey.key).not.toEqual(first.thresholdKey.key);
    });
});
