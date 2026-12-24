import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { configureMatch, getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { TEST_GROUP } from '@testing/sra-test-group';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DrawMove, DrawPlayer } from '../draw/draw-player';
import { InfectionDraw } from '../draw/infection-draw';
import { InfectionPhase } from '../rules/infection-game-state';
import { INFECTION_RULES, InfectionSetup, VictoryRule } from '../rules/infection-rules';
import { IGGameSessionType, infectionBlockChains, InfectionPayloads } from './infection-messages';
import { InfectionSession } from './infection-session';
import { MatchDraw } from './played-infection-game';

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
        await settled((session: InfectionSession) => session.game()?.phase() === InfectionPhase.DISCLOSING);
        for (const phase of [InfectionPhase.OPENING, InfectionPhase.OVER]) {
            hub.time += 15_000;
            of('carol').claimTimeout();
            await settled((session: InfectionSession) => session.game()?.phase() === phase);
        }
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
