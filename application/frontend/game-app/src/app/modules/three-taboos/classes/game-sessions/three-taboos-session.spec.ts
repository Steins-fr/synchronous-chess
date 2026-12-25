import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ChatModerationAction } from '@app/modules/chat-page/components/chat/chat-moderation';
import { ChatMessengerType } from '@app/modules/chat-page/components/chat/chat.component';
import { FairDraw } from '@app/modules/commit-reveal/classes/fair-draw';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { BlockChainName } from '@app/services/room-manager/classes/room/block-room/block-chain-name.enum';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { configureMatch, getReady } from '@testing/match-start';
import { RoomHub } from '@testing/room-hub';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Act, ActKind, Trunk } from '../rules/attack';
import { OutCause } from '../rules/settlement';
import { Taboo, TabooKind, TrunkChoice } from '../rules/taboo';
import { MatchEnd, SettledTurn, ThreeTaboosEvent, ThreeTaboosEventKind, ThreeTaboosGameState, ThreeTaboosPhase } from '../rules/three-taboos-game-state';
import { drawAttacker, THREE_TABOOS_RULES, ThreeTaboosSetup } from '../rules/three-taboos-rules';
import { ThreeTaboosPayloads, threeTaboosBlockChains, TTGameSessionType } from './three-taboos-messages';
import { ComposedCard, ThreeTaboosSession } from './three-taboos-session';

const PLAYERS: ReadonlyArray<string> = ['alice', 'bob'];
const SETUP: ThreeTaboosSetup = { attacks: 3, attackTime: 120 };
const QUICK: ThreeTaboosSetup = { attacks: 2, attackTime: 60 };
const ROUND = { game: 0, attempt: 0 };
const COMMITMENT: string = 'c'.repeat(64);

const { COMPOSING, ATTACK, SPLITTING, REVEALING } = ThreeTaboosPhase;
const TAKE_OVER: Taboo = { kind: TabooKind.TAKE_OVER, param: 20 };
const CLOSE: Taboo = { kind: TabooKind.CLOSE, param: null };
const WORD: Taboo = { kind: TabooKind.WORD, param: 'gold' };
/** The indexes of the true taboo of most cards */
const GUARDED: number = 0;
const CLOSED: number = 1;
const WORDED: number = 2;
const CARD: ComposedCard = { taboos: [TAKE_OVER, CLOSE, WORD], truth: null, left: 60 };

/** The milliseconds a card is read before its attack counts */
const READ: number = 5000;

type Tamper = (message: AppMessage) => AppMessage;

/** A cheating client changing the messages of a type */
function tampering(type: TTGameSessionType, change: (payload: never) => unknown): Tamper {
    return (message: AppMessage) => message.type === type ? { ...message, payload: change(message.payload as never) } : message;
}

const eventually = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 10_000 });
const secrets = (name: string): string | null => sessionStorage.getItem(`synchronous-chess:sealed-taboos:room:${ name }`);

describe('ThreeTaboosSession', { timeout: 30_000 }, () => {
    let hub: RoomHub<ThreeTaboosPayloads>;
    let rooms: Map<string, Room<ThreeTaboosPayloads>>;
    let sessions: Map<string, ThreeTaboosSession>;
    let written: number;

    function page(name: string, tamper?: Tamper): ThreeTaboosSession {
        const room: Room<ThreeTaboosPayloads> = hub.room(name, tamper);
        const session = new ThreeTaboosSession(room);
        rooms.set(name, room);
        sessions.set(name, session);
        return session;
    }

    const of = (name: string): ThreeTaboosSession => sessions.get(name) as ThreeTaboosSession;
    const gameOf = (name: string): ThreeTaboosGameState => of(name).game() as ThreeTaboosGameState;
    const attacker = (): string => of('eve').attacker() as string;
    const defender = (): string => of('eve').defender() as string;
    const seatOf = (name: string): number => PLAYERS.indexOf(name);
    const lastSettled = (name: string = 'eve'): SettledTurn =>
        gameOf(name).events().filter((event: Readonly<ThreeTaboosEvent>) => event.kind === ThreeTaboosEventKind.SETTLED).at(-1) as SettledTurn;
    const reportsOfEve = (): string[] => hub.reported().filter((report: string) => report.startsWith('eve ')).map((report: string) => report.slice(4));

    /** What every page shows of the match: a message ignored changes none of it */
    const snapshot = (): ReadonlyArray<unknown> => [...sessions.values()].map((session: ThreeTaboosSession) => {
        const game: ThreeTaboosGameState | null = session.game();
        return [session.step(), game?.phase(), game?.money(), game?.outs(), game?.attack()];
    });

    /** Waits until every page passes the check */
    async function settled(check: (session: ThreeTaboosSession) => boolean): Promise<void> {
        await eventually(() => sessions.forEach((session: ThreeTaboosSession) => expect(check(session)).toBe(true)));
    }

    const inPhase = (phase: ThreeTaboosPhase): Promise<void> => settled((session: ThreeTaboosSession) => session.game()?.phase() === phase);
    const atTurn = (turn: number): Promise<void> => settled((session: ThreeTaboosSession) => session.game()?.turn() === turn);
    /** Every page applied as many acts of the attack */
    const acted = (count: number): Promise<void> => settled((session: ThreeTaboosSession) => session.game()?.attack()?.acts.length === count);
    /** The messages sent are applied on every page */
    const applied = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 20));

    /** Alice and Bob seated, Eve watching */
    async function seated(tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        PLAYERS.forEach((name: string) => page(name, tampers[name]));
        page('eve');
        PLAYERS.forEach((name: string, seat: number) => of(name).takeSeat(seat));
        await settled((session: ThreeTaboosSession) => session.players().length === 2);
    }

    /** The players seated, their match started: every page draws the same attacker */
    async function started(setup: ThreeTaboosSetup = SETUP, tampers: Readonly<Record<string, Tamper>> = {}): Promise<void> {
        await seated(tampers);
        await configureMatch(sessions.values(), setup);
        getReady(sessions.values());
        await settled((session: ThreeTaboosSession) => session.game() !== null);
    }

    /** The defender gives its card, read by the attacker: the attack is on */
    async function carded(card: Partial<ComposedCard> = {}): Promise<void> {
        await of(defender()).compose({ ...CARD, ...card });
        await inPhase(ATTACK);
        hub.time += READ;
    }

    /** The attacker opens its first trunk, the page of the defender revealing the split by itself */
    async function opened(trunk: Trunk = Trunk.LEFT): Promise<void> {
        of(attacker()).openTrunk(trunk);
        await settled((session: ThreeTaboosSession) => session.game()?.trunks() !== null);
    }

    /** The attacker finishes, the page of the defender revealing its true taboo by itself */
    async function finished(): Promise<void> {
        const turn: number = gameOf('eve').turn();
        of(attacker()).finish();
        await settled((session: ThreeTaboosSession) => session.game()?.turn() !== turn || session.over());
    }

    /** A participant writes in the chat of the room */
    function write(from: string, text: string, id: string = `m${ written++ }`): void {
        hub.send({ from, type: ChatMessengerType.CHAT_MESSAGE, payload: { id, text, at: 0 } });
    }

    /** A message of the turn in progress, as a modified page would send it */
    function forge(from: string, type: TTGameSessionType, payload: object = {}): void {
        hub.send({ from, type, payload: { ...ROUND, turn: gameOf('eve').turn(), ...payload } });
    }

    function messagesOf(type: TTGameSessionType): AppMessage[] {
        return hub.delivered.filter((message: AppMessage) => message.type === type);
    }

    /** A claim of a timeout, once some seconds of the chain passed */
    function claim(name: string, seconds: number): void {
        hub.time += seconds * 1000;
        of(name).claimTimeout();
    }

    /** The player reloads the page: its new page catches up with the chain */
    function reloaded(name: string): ThreeTaboosSession {
        of(name).destroy();
        hub.close(rooms.get(name) as Room<ThreeTaboosPayloads>);
        const session: ThreeTaboosSession = page(name);
        hub.replay(rooms.get(name) as Room<ThreeTaboosPayloads>);
        return session;
    }

    beforeEach(() => {
        sessionStorage.clear();
        hub = new RoomHub<ThreeTaboosPayloads>();
        rooms = new Map();
        sessions = new Map();
        written = 0;
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        sessions.forEach((session: ThreeTaboosSession) => session.destroy());
        vi.restoreAllMocks();
    });

    test('should route every message of the game and of the chat to a single chain', () => {
        expect(new Set(Object.keys(threeTaboosBlockChains))).toEqual(new Set([...Object.values(TTGameSessionType), ...Object.values(ChatMessengerType)]));
        expect(new Set(Object.values(threeTaboosBlockChains))).toEqual(new Set([BlockChainName.TABOO]));
    });

    describe('the start', () => {
        test('should start with the last ready, every page drawing the same attacker', async () => {
            // Given
            await seated();
            expect(of('alice').rules).toBe(THREE_TABOOS_RULES);
            expect([of('eve').attacker(), of('eve').defender(), of('eve').setup(), of('eve').matchStart.setup()]).toEqual([null, null, null, SETUP]);
            expect([of('alice').canCompose(), of('alice').canAttack(), of('alice').mySecrets(), of('alice').secretsLost(), of('alice').inMatch()])
                .toEqual([false, false, null, false, false]);
            await of('alice').compose(CARD);
            of('alice').finish();

            // When
            await configureMatch(sessions.values(), QUICK);
            getReady(sessions.values());
            await settled((session: ThreeTaboosSession) => session.game() !== null);

            // Then
            const seed: string = await (of('eve').played().draw as FairDraw).seed() as string;
            const first: number = await drawAttacker(seed, THREE_TABOOS_RULES);
            sessions.forEach((session: ThreeTaboosSession) => expect([session.game()?.first, session.setup()]).toEqual([first, QUICK]));
            expect([attacker(), defender()]).toEqual([PLAYERS[first], PLAYERS[1 - first]]);
            expect([of('eve').awaited(), of('eve').phaseTime(), of('eve').inMatch(), of('alice').inMatch()]).toEqual([[defender()], 120, false, true]);
            expect([of(defender()).canCompose(), of(attacker()).canCompose(), of('eve').canCompose()]).toEqual([true, false, false]);
            expect([messagesOf(TTGameSessionType.CARD), messagesOf(TTGameSessionType.FINISH), hub.reports]).toEqual([[], [], []]);
        });

        test('should report the settings the rules do not offer', async () => {
            // Given
            await seated();

            // When
            hub.send({ from: 'alice', type: TTGameSessionType.SETUP, payload: { attacks: 9, attackTime: 60 } });

            // Then
            await eventually(() => expect(reportsOfEve()).toEqual([`${ CheatReason.INVALID_MESSAGE } alice`]));
            expect(of('eve').matchStart.setup()).toEqual(SETUP);
        });

        test('should wait for both seats', async () => {
            // Given
            page('alice').takeSeat(0);
            await settled((session: ThreeTaboosSession) => session.players().length === 1);

            // When
            of('alice').matchStart.toggle();
            await settled((session: ThreeTaboosSession) => session.matchStart.ready().length === 1);

            // Then
            expect(of('alice').started()).toBe(false);
        });

        test('should free the seat of a player away before the start', async () => {
            // Given
            await seated();
            hub.leave(rooms.get('bob') as Room<ThreeTaboosPayloads>);
            of('bob').destroy();
            sessions.delete('bob');

            // When
            of('alice').unseat(1);

            // Then
            await settled((session: ThreeTaboosSession) => session.players().length === 1);
            expect(of('eve').players()).toEqual(['alice']);
        });
    });

    describe('a turn', () => {
        test('should keep the secrets of the defender until each one is due, then swap the roles', async () => {
            // Given
            await started();
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];

            // When
            await carded({ truth: WORDED });

            // Then only its own page knows them, nothing of them in the chain
            expect([of(owner).mySecrets(), of(owner).secretsLost(), of(owner).canCompose(), of(owner).sending()])
                .toEqual([{ truth: WORDED, left: 60 }, false, false, false]);
            [thief, 'eve'].forEach((name: string) => expect([of(name).mySecrets(), of(name).secretsLost(), secrets(name)]).toEqual([null, false, null]));
            expect(messagesOf(TTGameSessionType.CARD).map((message: AppMessage) => message.payload)).toEqual([{
                ...ROUND, turn: 0, taboos: CARD.taboos, truth: expect.stringMatching(/^[0-9a-f]{64}$/), split: expect.stringMatching(/^[0-9a-f]{64}$/),
            }]);
            expect([of(thief).canAttack(), of(owner).canAttack(), of('eve').awaited()]).toEqual([true, false, []]);

            // When a trunk opens
            hub.time += 1000;
            await opened();

            // Then the split only is revealed
            expect(gameOf('eve').trunks()).toEqual({ [Trunk.LEFT]: 60, [Trunk.RIGHT]: 40 });
            expect(messagesOf(TTGameSessionType.SPLIT).map((message: AppMessage) => message.payload)).toEqual([{ ...ROUND, turn: 0, left: 60, salt: expect.any(String) }]);
            expect(messagesOf(TTGameSessionType.REVEAL)).toEqual([]);

            // When the attacker takes some money, closes the trunk, and finishes
            of(thief).takeFrom(Trunk.LEFT, 15);
            await acted(2);
            of(thief).closeTrunk(Trunk.LEFT);
            await acted(3);
            expect(gameOf('eve').breaks()).toEqual([null, 2, null]);
            await finished();

            // Then the true taboo is revealed, with a salt of its own
            const [{ payload: reveal }] = messagesOf(TTGameSessionType.REVEAL) as ReadonlyArray<{ payload: { truth: number; salt: string } }>;
            const [{ payload: split }] = messagesOf(TTGameSessionType.SPLIT) as ReadonlyArray<{ payload: { salt: string } }>;
            expect([reveal.truth, reveal.salt === split.salt]).toEqual([WORDED, false]);
            expect(lastSettled()).toMatchObject({ truth: WORDED, settlement: { out: null } });
            expect(lastSettled().settlement.acts.map(({ kind }: Act) => kind)).toEqual([ActKind.OPEN, ActKind.TAKE, ActKind.CLOSE, ActKind.FINISH]);
            expect(gameOf('eve').money()[seatOf(thief)]).toEqual(115);
            expect([attacker(), defender(), of(owner).mySecrets(), of(thief).canCompose(), hub.reports]).toEqual([owner, thief, null, true, []]);
        });

        test('should send no card against the rules, nor an act out of the turn of its player', async () => {
            // Given
            await started();

            // When
            await of(defender()).compose({ ...CARD, taboos: [CLOSE, CLOSE, WORD] });
            await of(defender()).compose({ ...CARD, left: 101 });
            await of(defender()).compose({ ...CARD, truth: 3 });
            await of(attacker()).compose(CARD);
            of(attacker()).openTrunk(Trunk.LEFT);
            expect([messagesOf(TTGameSessionType.CARD), messagesOf(TTGameSessionType.OPEN)]).toEqual([[], []]);
            await carded();
            of(defender()).openTrunk(Trunk.LEFT);
            of('eve').finish();
            of(attacker()).takeFrom(Trunk.LEFT, 1);
            expect([messagesOf(TTGameSessionType.OPEN), messagesOf(TTGameSessionType.FINISH), messagesOf(TTGameSessionType.TAKE)]).toEqual([[], [], []]);
            await opened();
            [0, 1.5, 61].forEach((amount: number) => of(attacker()).takeFrom(Trunk.LEFT, amount));

            // Then
            expect([messagesOf(TTGameSessionType.TAKE), of(attacker()).canAttack()]).toEqual([[], true]);
        });

        test('should send no true taboo of a family spent, the same family as a dummy', async () => {
            // Given each player defended once, by a guard
            await started();
            for (const turn of [1, 2]) {
                await carded({ truth: GUARDED });
                await finished();
                await atTurn(turn);
            }

            // When
            await of(defender()).compose({ ...CARD, truth: GUARDED });
            expect(messagesOf(TTGameSessionType.CARD)).toHaveLength(2);
            await carded({ truth: CLOSED });

            // Then
            expect(messagesOf(TTGameSessionType.CARD)).toHaveLength(3);
        });

        test('should send an act at a time, what its player writes meanwhile leaving it on its way', async () => {
            // Given
            await started();
            await carded();
            await opened();
            const thief: string = attacker();
            hub.hold(thief);

            // When
            of(thief).takeFrom(Trunk.LEFT, 10);
            of(thief).takeFrom(Trunk.LEFT, 10);
            write(thief, 'Hello');
            await acted(2);

            // Then
            expect([of(thief).sending(), of(thief).canAttack(), hub.held.length]).toEqual([true, false, 1]);
            hub.release();
            await acted(3);
            expect([of(thief).sending(), gameOf('eve').money()[seatOf(thief)]]).toEqual([false, 110]);
        });

        test('should end the match after its attacks, its secrets forgotten, then clear the table for another one', async () => {
            // Given
            await started(QUICK);

            // When the first attacker only takes some money
            for (let turn: number = 0; turn < 4; turn++) {
                await carded();
                if (turn === 0) {
                    await opened();
                    of(attacker()).takeFrom(Trunk.LEFT, 5);
                    await acted(2);
                }
                await finished();
            }

            // Then
            await settled((session: ThreeTaboosSession) => session.over());
            const first: number = gameOf('eve').first;
            expect(of('eve').played().result()).toEqual({
                winner: first, end: MatchEnd.ATTACKS, money: first === 0 ? [105, 95] : [95, 105], outs: [0, 0],
            });
            expect([of('alice').inMatch(), of('alice').seatsOpen(), of('eve').awaited()]).toEqual([false, true, []]);
            await eventually(() => PLAYERS.forEach((name: string) => expect(secrets(name)).toEqual('{}')));

            // When
            of('bob').rematch();
            await settled((session: ThreeTaboosSession) => session.pastGames().length === 1);

            // Then
            sessions.forEach((session: ThreeTaboosSession) => expect([session.started(), session.game(), session.matchStart.setup()]).toEqual([false, null, QUICK]));
            expect(hub.reports).toEqual([]);
        });
    });

    describe('a taboo broken', () => {
        test('should put the attacker out at once, its page knowing nothing before', async () => {
            // Given
            await started();
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];
            await carded({ truth: CLOSED });
            await opened();

            // When it closes the trunk, then takes more before the reveal comes
            hub.hold(owner);
            of(thief).closeTrunk(Trunk.LEFT);
            await acted(2);
            of(thief).openTrunk(Trunk.LEFT);
            await acted(3);
            of(thief).takeFrom(Trunk.LEFT, 50);
            await acted(4);
            expect(gameOf(thief).money()[seatOf(thief)]).toEqual(150);
            hub.release();
            await atTurn(1);

            // Then
            expect(lastSettled()).toMatchObject({ truth: CLOSED, settlement: { out: { player: seatOf(thief), cause: OutCause.BROKE, act: 1, paid: 100 }, returned: 50 } });
            expect([gameOf('eve').money()[seatOf(owner)], hub.reports]).toEqual([200, []]);
            // One reveal, whatever came after the break
            expect(messagesOf(TTGameSessionType.REVEAL)).toHaveLength(1);
        });

        test('should reveal a trunk forbidden rather than its split', async () => {
            // Given
            await started();
            await carded({ taboos: [{ kind: TabooKind.OPEN, param: TrunkChoice.ANY }, CLOSE, WORD], truth: 0 });

            // When
            of(attacker()).openTrunk(Trunk.RIGHT);
            await atTurn(1);

            // Then
            expect([messagesOf(TTGameSessionType.SPLIT), lastSettled().settlement.out?.cause, hub.reports]).toEqual([[], OutCause.BROKE, []]);
        });

        test.each<[string, () => string]>([['attacker', attacker], ['defender', defender]])('should put out the %s writing the word', async (_: string, author: () => string) => {
            // Given
            await started();
            await carded({ truth: WORDED });
            const name: string = author();

            // When a spectator writes it first, in vain
            write('eve', 'gold!');
            write(name, 'Your GOLD is mine');
            await atTurn(1);

            // Then
            expect(lastSettled().settlement).toMatchObject({
                out: { player: seatOf(name), cause: OutCause.BROKE, act: 0, paid: 100 },
                acts: [{ kind: ActKind.SAY, player: seatOf(name), text: 'Your GOLD is mine' }],
            });
            expect(hub.reports).toEqual([]);
        });

        test('should count no word no page shows: the reading of the card, a mute, an invalid message, the time over', async () => {
            // Given a card just given
            await started();
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];
            await of(owner).compose({ ...CARD, truth: WORDED });
            await inPhase(ATTACK);

            // When
            write(thief, 'gold');
            hub.time += READ;
            write(thief, 'gold on gold.com');
            hub.sequencer.set(owner);
            hub.send({ from: owner, type: ChatMessengerType.MODERATION, payload: { action: ChatModerationAction.MUTE, target: thief, minutes: null } });
            write(thief, 'gold');
            hub.time += 122_000;
            write(owner, 'gold');
            await atTurn(1);

            // Then the message coming after the time ended the attack, unbroken
            expect(lastSettled()).toMatchObject({ truth: WORDED, reduced: true, settlement: { out: null, acts: [{ kind: ActKind.TIME_UP }] } });
            expect(hub.reports).toEqual([]);
        });
    });

    describe('the chat of the room', () => {
        test('should tell what each participant wrote last, a spectator included, out of what the chat hides', async () => {
            // Given nobody plays yet
            await seated();
            expect([...of('eve').said()]).toEqual([]);

            // When
            write('alice', 'Hello');
            write('eve', 'Good luck');
            write('alice', 'Ready?');
            await settled((session: ThreeTaboosSession) => session.said().get('alice') === 'Ready?');

            // Then every page tells the same
            sessions.forEach((session: ThreeTaboosSession) =>
                expect(Object.fromEntries(session.said())).toEqual({ alice: 'Ready?', eve: 'Good luck' }));

            // When the chat refuses a link, and hides a participant muted
            write('alice', 'See gold.com');
            hub.sequencer.set('alice');
            hub.send({ from: 'alice', type: ChatMessengerType.MODERATION, payload: { action: ChatModerationAction.MUTE, target: 'eve', minutes: null } });
            write('eve', 'Pick the left trunk');
            write('bob', 'Ready');
            await settled((session: ThreeTaboosSession) => session.said().has('bob'));

            // Then
            sessions.forEach((session: ThreeTaboosSession) =>
                expect(Object.fromEntries(session.said())).toEqual({ alice: 'Ready?', eve: 'Good luck', bob: 'Ready' }));

            // When a player writes during an attack
            await configureMatch(sessions.values(), SETUP);
            getReady(sessions.values());
            await settled((session: ThreeTaboosSession) => session.game() !== null);
            await carded();
            write(attacker(), 'Your left trunk?');
            await acted(1);

            // Then
            sessions.forEach((session: ThreeTaboosSession) => expect(session.said().get(attacker())).toEqual('Your left trunk?'));
        });

        test('should count what a player writes while the mute is not the one of the moderator, or is over', async () => {
            // Given the attacker orders the chain
            await started();
            await carded({ truth: WORDED });
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];
            const mute = (from: string, target: string): void =>
                hub.send({ from, type: ChatMessengerType.MODERATION, payload: { action: ChatModerationAction.MUTE, target, minutes: 5 } });
            hub.sequencer.set(thief);

            // When the moderator mutes the defender, who claims to mute the attacker
            mute(thief, owner);
            write(owner, 'gold');
            mute(owner, thief);
            write(thief, 'gold');
            await atTurn(1);

            // Then
            expect(lastSettled().settlement.out).toMatchObject({ player: seatOf(thief), cause: OutCause.BROKE, act: 0 });

            // When the mute ends, on the clock of the chain, the thief giving a card without any money left
            hub.time += 300_000;
            await carded({ taboos: [WORD, CLOSE, { kind: TabooKind.QUESTION, param: null }], truth: 0, left: 0 });
            write(owner, 'gold');
            await atTurn(2);

            // Then
            expect(lastSettled().settlement.out).toMatchObject({ player: seatOf(owner), cause: OutCause.BROKE, act: 0 });
        });

        test('should count the rate of a player from before the match', async () => {
            // Given a player writing as much as the chat shows before its attack
            await started();
            await of(defender()).compose({ ...CARD, truth: WORDED });
            await inPhase(ATTACK);
            hub.time += READ - 1;
            const thief: string = attacker();
            Array.from({ length: 8 }, () => write(thief, 'Hello'));
            hub.time += 1;

            // When
            write(thief, 'gold');
            await applied();

            // Then no page showed it
            expect([gameOf('eve').breaks(), gameOf('eve').attack()?.acts]).toEqual([[null, null, null], []]);
            hub.time += 10_000;
            write(thief, 'gold');
            await atTurn(1);
            expect(lastSettled().settlement.out).toMatchObject({ player: seatOf(thief), cause: OutCause.BROKE });
        });
    });

    describe('the time', () => {
        test('should end the attack with the first claim after its time, the reveal awaited from then', async () => {
            // Given
            await started();
            await carded();
            const thief: string = attacker();
            hub.hold(defender());

            // When a claim comes too early
            claim(thief, 121);
            await applied();
            expect(gameOf('eve').phase()).toEqual(ATTACK);
            claim(thief, 1);
            await inPhase(REVEALING);

            // Then the time of the reveal starts
            claim(thief, 5);
            await applied();
            expect([gameOf('eve').phase(), of('eve').phaseTime(), of(thief).voidedClaims()]).toEqual([REVEALING, 15, 1]);

            // When it is over
            claim(thief, 10);
            await atTurn(1);

            // Then the defender is out, its late reveal ignored
            expect(lastSettled().settlement.out).toMatchObject({ player: 1 - seatOf(thief), cause: OutCause.WITHHELD });
            const before: ReadonlyArray<unknown> = snapshot();
            hub.release();
            await applied();
            expect([snapshot(), hub.reports]).toEqual([before, []]);
        });

        test('should put out a defender giving no card, or no split', async () => {
            // Given
            await started();
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];

            // When
            claim(thief, 120);
            await atTurn(1);

            // Then
            expect(lastSettled().settlement.out).toMatchObject({ player: seatOf(owner), cause: OutCause.MISSED, paid: 100 });

            // When the other one gives a card, then no split
            await of(thief).compose({ ...CARD, left: 200 });
            await inPhase(ATTACK);
            hub.time += READ;
            hub.hold(thief);
            of(owner).openTrunk(Trunk.LEFT);
            await inPhase(SPLITTING);
            claim(owner, 15);
            await atTurn(2);

            // Then it pays all it had
            expect(lastSettled().settlement.out).toMatchObject({ player: seatOf(thief), cause: OutCause.SPLIT, paid: 200 });
        });

        test('should follow the time of the chain on its own clock', async () => {
            // Given
            await seated();

            // Then
            expect(of('eve').clock.offset()).not.toBeNull();
            expect(Math.abs(of('eve').clock.now() - hub.time)).toBeLessThan(5000);
        });
    });

    describe('a cheat', () => {
        test('should report a card against the rules, the defender still awaited', async () => {
            // Given
            await started();
            const before: ReadonlyArray<unknown> = snapshot();
            const { taboos } = CARD;

            // When
            forge(defender(), TTGameSessionType.CARD, { taboos, truth: COMMITMENT, split: 'secret' });
            forge(defender(), TTGameSessionType.CARD, { taboos, truth: 42, split: COMMITMENT });
            forge(defender(), TTGameSessionType.CARD, { taboos: [CLOSE], truth: COMMITMENT, split: COMMITMENT });
            forge(attacker(), TTGameSessionType.CARD, { taboos, truth: COMMITMENT, split: COMMITMENT });

            // Then
            const { INVALID_MESSAGE, ILLEGAL_MOVE } = CheatReason;
            await eventually(() => expect(reportsOfEve()).toEqual([
                `${ INVALID_MESSAGE } ${ defender() }`, `${ INVALID_MESSAGE } ${ defender() }`, `${ ILLEGAL_MOVE } ${ defender() }`, `${ ILLEGAL_MOVE } ${ attacker() }`,
            ]));
            expect(snapshot()).toEqual(before);
        });

        test('should report an act which is none, and the ones of the defender', async () => {
            // Given
            await started();
            await carded();
            await opened();
            const before: ReadonlyArray<unknown> = snapshot();

            // When
            forge(attacker(), TTGameSessionType.OPEN, { trunk: 'middle' });
            forge(attacker(), TTGameSessionType.TAKE, { trunk: Trunk.LEFT, amount: 1.5 });
            forge(attacker(), TTGameSessionType.TAKE, { trunk: Trunk.LEFT, amount: -5 });
            forge(defender(), TTGameSessionType.CLOSE, { trunk: Trunk.LEFT });
            forge(defender(), TTGameSessionType.FINISH);

            // Then
            const { INVALID_MESSAGE, ILLEGAL_MOVE } = CheatReason;
            await eventually(() => expect(reportsOfEve()).toEqual([
                ...Array.from({ length: 3 }, () => `${ INVALID_MESSAGE } ${ attacker() }`), ...Array.from({ length: 2 }, () => `${ ILLEGAL_MOVE } ${ defender() }`),
            ]));
            expect(snapshot()).toEqual(before);
        });

        test('should ignore the messages of a spectator, of another turn, or out of their phase', async () => {
            // Given
            await started();
            forge(defender(), TTGameSessionType.SPLIT, { left: 60, salt: 'salt' });
            forge(defender(), TTGameSessionType.REVEAL, { truth: null, salt: 'salt' });
            forge(attacker(), TTGameSessionType.OPEN, { trunk: Trunk.LEFT });
            await carded();
            await opened();
            const before: ReadonlyArray<unknown> = snapshot();

            // When
            forge('eve', TTGameSessionType.FINISH);
            forge(attacker(), TTGameSessionType.FINISH, { turn: 1 });
            forge(attacker(), TTGameSessionType.FINISH, { game: 1 });
            forge(attacker(), TTGameSessionType.REVEAL, { truth: null, salt: 'salt' });
            forge(attacker(), TTGameSessionType.SPLIT, { left: 0, salt: 'salt' });
            forge(defender(), TTGameSessionType.CARD, { taboos: CARD.taboos, truth: COMMITMENT, split: COMMITMENT });
            // More than the trunk holds: a click sent twice, never a cheat
            forge(attacker(), TTGameSessionType.TAKE, { trunk: Trunk.LEFT, amount: 61 });
            await applied();

            // Then
            expect([snapshot(), hub.reports]).toEqual([before, []]);
        });

        test('should put out a defender revealing another split, or one which is none', async () => {
            // Given
            const tamper: Tamper = tampering(TTGameSessionType.SPLIT, (payload: { left: number }) => ({ ...payload, left: payload.left === 60 ? 0 : 'all' }));
            await started(SETUP, { alice: tamper, bob: tamper });
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];

            // When
            await carded();
            of(thief).openTrunk(Trunk.LEFT);
            await atTurn(1);
            expect(lastSettled().settlement.out).toEqual({ player: seatOf(owner), cause: OutCause.CHEATED, act: null, paid: 100 });
            await carded({ left: 10 });
            of(owner).openTrunk(Trunk.LEFT);
            await atTurn(2);

            // Then
            expect(lastSettled().settlement.out).toEqual({ player: seatOf(thief), cause: OutCause.CHEATED, act: null, paid: 200 });
            expect(reportsOfEve()).toEqual([`${ CheatReason.INVALID_REVEAL } ${ owner }`, `${ CheatReason.INVALID_REVEAL } ${ thief }`]);
        });

        test.each<unknown>([WORDED, 'none'])('should put out a defender revealing another true taboo: %s', async (truth: unknown) => {
            // Given
            const tamper: Tamper = tampering(TTGameSessionType.REVEAL, (payload: object) => ({ ...payload, truth }));
            await started(SETUP, { alice: tamper, bob: tamper });
            const owner: string = defender();
            await carded();

            // When
            await finished();

            // Then
            expect(lastSettled()).toMatchObject({ truth: undefined, settlement: { out: { player: seatOf(owner), cause: OutCause.CHEATED } } });
            expect(reportsOfEve()).toEqual([`${ CheatReason.INVALID_REVEAL } ${ owner }`]);
        });

        test('should put out a defender telling an unbroken taboo while the attack goes on', async () => {
            // Given
            await started();
            const owner: string = defender();
            await carded({ truth: GUARDED });
            const seals: ReadonlyArray<{ kind: string; truth?: number; salt: string }> = Object.values(JSON.parse(secrets(owner) as string));

            // When
            const seal = seals.find(({ kind }) => kind === 'truth');
            forge(owner, TTGameSessionType.REVEAL, { truth: seal?.truth, salt: seal?.salt });
            await atTurn(1);

            // Then
            expect(lastSettled().settlement.out).toEqual({ player: seatOf(owner), cause: OutCause.CHEATED, act: null, paid: 100 });
            expect(reportsOfEve()).toEqual([`${ CheatReason.ILLEGAL_MOVE } ${ owner }`]);
        });
    });

    describe('a page reloaded', () => {
        test('should keep the secrets of its card, and reveal each one it owes', async () => {
            // Given
            await started();
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];
            await carded({ truth: WORDED });

            // When the defender reloads during the attack
            reloaded(owner);
            await eventually(() => expect(of(owner).mySecrets()).toEqual({ truth: WORDED, left: 60 }));

            // Then it reveals its split
            await opened();

            // When it reloads as its reveal is due, the one sent before lost with its page
            hub.hold(owner);
            of(thief).finish();
            await inPhase(REVEALING);
            hub.held.splice(0);
            hub.release();
            reloaded(owner);

            // Then
            await atTurn(1);
            expect([lastSettled().truth, lastSettled().settlement.out, hub.reports]).toEqual([WORDED, null, []]);
        });

        test('should reveal its true taboo broken after a reload, its split already revealed', async () => {
            // Given
            await started();
            const [thief, owner]: ReadonlyArray<string> = [attacker(), defender()];
            await carded({ truth: CLOSED });
            await opened();

            // When
            reloaded(owner);
            await eventually(() => expect(of(owner).mySecrets()).toEqual({ truth: CLOSED, left: 60 }));
            expect(of(owner).secretsLost()).toBe(false);
            of(thief).closeTrunk(Trunk.LEFT);
            await atTurn(1);

            // Then
            expect([lastSettled().truth, lastSettled().settlement.out?.cause, hub.reports]).toEqual([CLOSED, OutCause.BROKE, []]);
        });

        test('should tell its secrets are lost in another tab', async () => {
            // Given
            await started();
            const owner: string = defender();
            await carded();

            // When
            sessionStorage.clear();
            reloaded(owner);
            await eventually(() => expect(of(owner).game()?.phase()).toEqual(ATTACK));

            // Then
            expect([of(owner).secretsLost(), of(owner).mySecrets()]).toEqual([true, null]);
        });

        test('should tell the same match to a participant joining late', async () => {
            // Given a match with an out of a word, live
            await started();
            await carded({ truth: WORDED });
            await opened();
            write(defender(), 'Not my gold');
            await atTurn(1);
            await carded();
            await finished();
            await atTurn(2);

            // When
            const late: ThreeTaboosSession = page('zoe');
            hub.replay(rooms.get('zoe') as Room<ThreeTaboosPayloads>);

            // Then
            await eventually(() => expect(late.game()?.events()).toEqual(gameOf('eve').events()));
            expect([late.game()?.money(), late.game()?.phase(), hub.reports]).toEqual([gameOf('eve').money(), COMPOSING, []]);
        });
    });
});
