import { CryptoHelper } from '@app/helpers/crypto.helper';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { InfectionPage, InfectionPages, Tamper } from '@testing/infection-pages';
import { TEST_GROUP } from '@testing/sra-test-group';
import { TestHelper } from '@testing/test.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Conclusion } from '../contacts/contact-player';
import { MoveFault } from '../contacts/infection-moves';
import { MatchMove } from '../contacts/match-player';
import { Letter, PlayerEnvelopes } from '../contacts/player-envelopes';
import { envelopeKey, SealedEnvelope } from '../contacts/sealed-envelope';
import { Opening } from '../contacts/veils';
import { IGGameSessionType, ProvenPairKey } from '../game-sessions/infection-messages';
import { InfectionEvent, InfectionEventKind, InfectionPhase, InfectionResult } from '../rules/infection-game-state';
import { Stay } from '../rules/isolated-rooms';
import { encodeState, healInWorlds } from '../rules/worlds';
import { ClosedRoom } from './closed-room';

const [ALICE, BOB, CAROL, DAVE, ERIN, ZOE] = [0, 1, 2, 3, 4, 5];
const { MOVE, SEALED, PUBLISH, VOUCH, OPEN_STAY, CONCLUDE, CONFIRM, FINISH, HEAL, DISCLOSE } = IGGameSessionType;
const JUNK: string = 'b'.repeat(64);

/** Changes the messages of a type */
function changing(type: IGGameSessionType, change: (payload: never) => object | null): Tamper {
    return (move: MatchMove): MatchMove | null => {
        const payload: object | null = move.type === type ? change(move.payload as never) : move.payload;
        return payload === null ? null : { ...move, payload } as MatchMove;
    };
}

describe('the closed rooms', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    let pages: InfectionPages;

    const roomOf = (page: number, player: number = ALICE): ClosedRoom | null | undefined => pages.pages[page].moves.recordOf(player)?.room;
    const reports = (page: number): string[] => pages.faults[page].map(({ message, reason }: MoveFault) => `${ reason } ${ message.from } ${ message.type }`);
    const kinds = (events: ReadonlyArray<InfectionEvent>): string[] => events.map(({ kind }: InfectionEvent) => kind);
    const result = (page: number = ZOE): InfectionResult => pages.pages[page].moves.game.result() as InfectionResult;

    const everyone = (): number[] => Array.from({ length: pages.game.players }, (_, player: number) => player);

    /**
     * The state a device holds, every player decrypting its veiled one: in the room the player did not give it out of yet,
     * else as every page knows it, then the vaccines it used since its last contact
     */
    async function deviceOf(player: number): Promise<number | undefined> {
        const { rooms } = pages.game;
        const stay: number | undefined = rooms.stayOf(player)?.id ?? rooms.unsettled().get(player)?.stay;
        const room: ClosedRoom | null | undefined = stay === undefined ? undefined : pages.pages[player].moves.record(stay).room;
        const state: number | undefined = await pages.made.decrypt((room?.moves.ledger ?? pages.spectator.moves.ledger).stateOf(player));
        const { healings = 0 }: Partial<Opening> = await pages.of(player).contacts.currentOpening() ?? {};
        return state === undefined ? undefined : healInWorlds([state], healings)[0];
    }

    /** The match ends, alike on every page: the states of the players ranked are the ones their veiled devices hide */
    async function ended(cheaters: ReadonlyArray<number> = [], unverified: ReadonlyArray<number> = []): Promise<void> {
        const devices: Array<number | undefined> = [];
        for (const player of everyone()) {
            devices.push(await deviceOf(player));
        }
        await pages.end();
        expect(pages.game.phase()).toBe(InfectionPhase.OVER);
        pages.pages.forEach(({ moves }: InfectionPage) => {
            expect(moves.game.result()).toEqual(result());
            expect(moves.game.events()).toEqual(pages.game.events());
        });
        expect([[...result().cheaters].sort(), [...result().unverified].sort()]).toEqual([cheaters, unverified]);
        expect(result().standings.map(({ player }) => player).sort()).toEqual(everyone().filter((player: number) => ![...cheaters, ...unverified].includes(player)));
        result().standings.forEach(({ player, state }) => expect([player, encodeState(state)]).toEqual([player, devices[player]]));
    }

    /** The next envelopes of a player hold a wrong key for another one, which can not open them */
    function wrongKeys(author: number, recipient: number, isWrong: () => boolean = () => true): void {
        const index: number = (pages.game.rooms.stayOf(author) as Stay).players.filter((player: number) => player !== author).indexOf(recipient);
        pages.tampers.set(author, changing(SEALED, (payload: { seal: SealedEnvelope }) => isWrong()
            ? { ...payload, seal: { ...payload.seal, keys: payload.seal.keys.map((key: string, rank: number) => rank === index ? JUNK : key) } }
            : payload));
    }

    beforeEach(async () => {
        sessionStorage.clear();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        pages = await InfectionPages.start(cipher, 5);
    });

    afterEach(() => vi.restoreAllMocks());

    test('should tell what the players do to the ones of the room only', async () => {
        await pages.meet(ALICE, DAVE);
        await pages.close(0, ALICE, BOB, CAROL);
        await pages.meet(ALICE, BOB);
        await pages.heal(BOB);

        // Then the players of the room follow it
        for (const page of [ALICE, BOB, CAROL]) {
            expect(kinds((roomOf(page) as ClosedRoom).events())).toEqual([InfectionEventKind.CONTACT, InfectionEventKind.HEALING]);
        }
        // And the other pages see envelopes all alike, opened by none of their keys
        const sealed = pages.messagesOf(SEALED).map(({ payload }) => (payload as { seal: SealedEnvelope }).seal);
        expect(sealed).toHaveLength(5);
        expect(new Set(sealed.map(({ data, keys }: SealedEnvelope) => `${ data.length } ${ keys.length }`)).size).toBe(1);
        for (const page of [DAVE, ERIN, ZOE]) {
            expect(roomOf(page)).toBeNull();
            expect(kinds(pages.pages[page].moves.game.events())).toEqual([InfectionEventKind.CONTACT, InfectionEventKind.STAY]);
            expect(pages.pages[page].moves.game.healings.counts()).toEqual([0, 0, 0, 0, 0]);
        }
        expect(pages.messagesOf(IGGameSessionType.ASK, ALICE)).toHaveLength(1);
        expect(pages.faults.flat()).toEqual([]);
    });

    test('should give the devices of the players out of the room to every page, vouched for by another player', async () => {
        await pages.close(0, ALICE, BOB);
        await pages.meet(ALICE, BOB);
        await pages.heal(ALICE);
        await pages.leave(BOB, ALICE);

        expect([PUBLISH, VOUCH, OPEN_STAY].map((type) => pages.messagesOf(type).length)).toEqual([2, 2, 0]);
        pages.pages.forEach(({ moves }: InfectionPage) => expect(moves.game.rooms.unsettled().size).toBe(0));
        // They meet the other players again, who learn what they need only as they touch them
        await pages.meet(DAVE, ALICE);
        await pages.meet(BOB, ERIN);
        await pages.close(0, ALICE, CAROL, BOB);
        await pages.meet(BOB, ALICE);
        await pages.leave(CAROL, ALICE);
        await pages.meet(CAROL, ALICE);
        expect(pages.game.events().filter(({ kind }: InfectionEvent) => kind === InfectionEventKind.CONTACT)).toHaveLength(3);

        await ended();
        expect(kinds(pages.game.events())).toEqual(['stay', 'contact', 'healing', 'contact', 'contact', 'stay', 'contact', 'contact', 'ended']);
        expect(pages.faults.flat()).toEqual([]);
    });

    test('should read its device in the check room after a stay, its hidden healing included', async () => {
        await pages.meet(ALICE, BOB);
        await pages.meet(ALICE, CAROL);
        await pages.close(0, ALICE, BOB);
        await pages.heal(ALICE);
        await pages.leave(ALICE);
        await pages.send(ALICE, { type: IGGameSessionType.ENTER, payload: {} });
        await pages.settle();

        const reading = pages.of(ALICE).reading();
        await ended();
        const { state } = result().standings.find(({ player }) => player === ALICE) as InfectionResult['standings'][number];
        expect(reading).toEqual({ visit: 0, state });
    });

    test('should find the room again after a reload, in it or once out of it', async () => {
        await pages.close(0, ALICE, BOB);
        await pages.meet(ALICE, BOB);
        await pages.reload(BOB);
        expect(roomOf(BOB)?.events()).toEqual(roomOf(ALICE)?.events());
        await pages.heal(BOB);
        await pages.leave(ALICE, BOB);
        await pages.reload(ALICE);
        await pages.reload(DAVE);
        await pages.meet(ALICE, DAVE);
        await pages.meet(BOB, ALICE);
        await ended();
        expect(pages.faults.flat()).toEqual([]);
    });

    test('should leave a contact its players did not make before one of them left', async () => {
        await pages.close(0, ALICE, BOB, CAROL);
        pages.gone.add(ALICE);
        await pages.meet(ALICE, BOB);
        pages.gone.clear();
        await pages.leave(CAROL);

        expect(pages.messagesOf(VOUCH)).toHaveLength(3);
        await ended();
        expect(kinds(pages.game.events())).toEqual(['stay', 'ended']);
    });

    test('should end the match with a room closed', async () => {
        await pages.close(0, ALICE, BOB);
        await pages.meet(ALICE, BOB);
        await ended();
        expect(pages.messagesOf(PUBLISH)).toEqual([]);
        expect(kinds(pages.game.events())).toEqual(['stay', 'contact', 'ended']);
    });

    test('should ignore what crosses the end of a room, or comes from another player', async () => {
        await pages.close(0, ALICE, BOB);
        await pages.meet(ALICE, BOB);
        const [sealed] = pages.messagesOf(SEALED, ALICE) as unknown as ReadonlyArray<MatchMove>;
        await pages.send(CAROL, sealed);
        await pages.send(ALICE, { ...sealed, payload: { ...sealed.payload, stay: 4 } } as MatchMove);
        await pages.leave(ALICE);
        await pages.send(ALICE, sealed);
        const [publication] = pages.messagesOf(PUBLISH, ALICE) as unknown as ReadonlyArray<MatchMove>;
        await pages.send(ALICE, publication);
        await pages.send(CAROL, publication);
        await pages.send(ALICE, { ...publication, payload: { ...publication.payload, stay: 4 } } as MatchMove);
        await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });
        await pages.send(ALICE, { type: OPEN_STAY, payload: { stay: 0, keys: [] } });
        await pages.send(ALICE, { type: IGGameSessionType.CLOSE, payload: { players: [ALICE] } });

        expect(pages.faults.flat()).toEqual([]);
        expect(pages.game.rooms.unsettled().size).toBe(0);
        await ended();
    });

    test('should report an envelope or a device of another form', async () => {
        await pages.close(0, ALICE, BOB);
        const seal: SealedEnvelope = { nonce: 'a'.repeat(24), tag: JUNK, data: '', keys: [JUNK, JUNK] };
        await pages.send(ALICE, { type: SEALED, payload: { stay: 0, seal } });
        pages.tampers.set(ALICE, changing(PUBLISH, (payload: object) => ({ ...payload, state: ['0', '4'] })));
        pages.tampers.set(BOB, changing(PUBLISH, (payload: object) => ({ ...payload, seal })));
        await pages.leave(ALICE);

        expect(reports(ZOE)).toEqual([
            `${ CheatReason.INVALID_MESSAGE } player-0 ${ SEALED }`, `${ CheatReason.INVALID_MESSAGE } player-0 ${ PUBLISH }`, `${ CheatReason.INVALID_MESSAGE } player-1 ${ PUBLISH }`,
        ]);
        expect([...pages.game.rooms.unsettled().keys()]).toEqual([ALICE, BOB]);
    });

    test('should not vouch for its own device, nor from out of the room', async () => {
        pages.tampers.set(BOB, changing(VOUCH, () => null));
        await pages.close(0, ALICE, BOB);
        await pages.leave(ALICE);
        await pages.send(ALICE, { type: VOUCH, payload: { stay: 0, player: ALICE } });
        await pages.send(CAROL, { type: VOUCH, payload: { stay: 0, player: ALICE } });
        await pages.send(BOB, { type: VOUCH, payload: { stay: 1, player: ALICE } } as MatchMove);
        await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });
        // Its own message is lost by its page
        expect([...pages.game.rooms.unsettled().keys()]).toEqual([ALICE]);
    });

    test('should never tell out of a room a move made in it, nor in a room a move made in the hall', async () => {
        const heal = { type: HEAL, payload: {} } as const;
        await pages.close(0, ALICE, BOB);
        expect(await pages.of(ALICE).sealed(heal, null)).toBeUndefined();
        expect(await pages.of(ALICE).sealed(heal, 0)).toMatchObject({ type: SEALED });

        // When Bob leaves while the page of Alice computes the contact it accepted
        const { contacts } = pages.of(ALICE);
        const conclude = contacts.conclude.bind(contacts);
        vi.spyOn(contacts, 'conclude').mockImplementation(async (...contact) => {
            const conclusion = await conclude(...contact);
            await pages.send(BOB, { type: MOVE, payload: { room: null } });
            return conclusion;
        });
        await pages.meet(ALICE, BOB);

        expect(await pages.of(ALICE).sealed(heal, 0)).toBeUndefined();
        expect(pages.messagesOf(CONCLUDE)).toEqual([]);
        await ended();
    });

    test('should tell nothing more in a room its page stopped following meanwhile', async () => {
        await pages.close(0, ALICE, BOB, CAROL);
        const { contacts } = pages.of(ALICE);
        const conclude = contacts.conclude.bind(contacts);
        vi.spyOn(contacts, 'conclude').mockImplementation(async (...contact) => {
            const conclusion = await conclude(...contact);
            wrongKeys(BOB, ALICE);
            await pages.send(BOB, await pages.of(BOB).sealed({ type: HEAL, payload: {} }) as MatchMove);
            return conclusion;
        });
        await pages.meet(ALICE, BOB);

        // Her request only
        expect(pages.messagesOf(SEALED, ALICE)).toHaveLength(1);
        await ended([BOB]);
    });

    test('should ignore more envelopes of a player than anyone seals in a match, whatever the room', async () => {
        await pages.close(0, ALICE, BOB);
        await pages.heal(ALICE);
        const { sealed } = pages.spectator.moves.record(0);
        sealed.push(...Array.from({ length: 299 }, () => sealed[0]));
        await pages.leave(ALICE, BOB);
        await pages.close(0, ALICE, BOB);
        await pages.heal(BOB);
        await pages.heal(ALICE);
        expect(pages.faults.flat()).toEqual([]);
        expect(pages.spectator.moves.record(1).sealed.map(({ author }) => author)).toEqual([BOB]);
    });

    test('should not confirm a contact made from what its player told before a vaccine it used', async () => {
        // Given a vaccine of Alice held by the sequencer until her page, reloaded, accepts a contact
        await pages.act(BOB, { type: IGGameSessionType.ASK, payload: { to: ALICE } });
        const { id } = pages.game.hall.requests()[0];
        const seal = await pages.of(ALICE).contacts.accept(id, BOB, pages.pages[ALICE].moves.hall) as SealedEnvelope;
        await pages.send(ALICE, { type: HEAL, payload: {} });
        await pages.send(ALICE, { type: IGGameSessionType.ACCEPT, payload: { contact: id, seal } });

        // When the page of Bob, modified, concludes it
        vi.spyOn(pages.pages[BOB].moves.game.healings, 'mayBe').mockReturnValue(true);
        await pages.settle();

        expect([CONCLUDE, CONFIRM].map((type) => pages.messagesOf(type).length)).toEqual([1, 0]);
        await ended();
    });

    test('should end a match whose audit fails, without a winner', async () => {
        const error = vi.spyOn(TimedLogger, 'error').mockImplementation(() => undefined);
        pages.pages.forEach(({ moves }: InfectionPage) => vi.spyOn(moves.ending, 'audit').mockRejectedValue(new Error('audit')));
        await pages.end();
        expect([pages.game.phase(), result().world]).toEqual([InfectionPhase.OVER, null]);
        expect(error).toHaveBeenCalled();
    });

    test('should not end the match without a player acting in a closed room, seen away before', async () => {
        const agree = (player: number): Promise<void> => pages.send(player, { type: FINISH, payload: { agreed: true, away: [ALICE, BOB] } });
        await pages.close(0, ALICE, BOB);
        await agree(CAROL);
        await agree(DAVE);
        await pages.heal(ALICE);
        await agree(ERIN);
        expect(pages.game.phase()).toBe(InfectionPhase.PLAYING);
    });

    describe('a stay opened to everyone', () => {
        /** Alice out of the room, the page of Bob gone */
        async function alone(): Promise<void> {
            await pages.close(0, ALICE, BOB);
            await pages.meet(ALICE, BOB);
            pages.gone.add(BOB);
            await pages.leave(ALICE);
            expect([...pages.game.rooms.unsettled().keys()]).toEqual([ALICE, BOB]);
        }

        test('should let the player meet the other ones again, every page having checked its device', async () => {
            await alone();
            const opening = await pages.of(ALICE).openStay(0) as MatchMove;
            await pages.send(ALICE, opening);
            expect(opening.payload).toMatchObject({ stay: 0, keys: { length: 5 } });
            expect([...pages.game.rooms.unsettled().keys()]).toEqual([BOB]);

            await pages.meet(ALICE, CAROL);
            await ended();
            expect(pages.faults.flat()).toEqual([]);
        });

        test('should tell what happened in it to every page, its players gone', async () => {
            await alone();
            await pages.send(ALICE, await pages.of(ALICE).openStay(0) as MatchMove);
            pages.gone.add(ALICE);
            await pages.end();
            expect(kinds(pages.game.events())).toEqual(['stay', 'contact', 'ended']);
            expect(result().standings.map(({ player }) => player)).toEqual(expect.arrayContaining([CAROL, DAVE, ERIN]));
        });

        test('should refuse keys not opening the room, or another device than the one it gives', async () => {
            await alone();
            const { payload } = await pages.of(ALICE).openStay(0) as MatchMove & { payload: { keys: ReadonlyArray<string> } };
            await pages.send(ALICE, { type: OPEN_STAY, payload: { stay: 0, keys: 'keys' as unknown as string[] } });
            await pages.send(ALICE, { type: OPEN_STAY, payload: { stay: 0, keys: payload.keys.slice(1) } });
            await pages.send(ALICE, { type: OPEN_STAY, payload: { stay: 0, keys: payload.keys.slice(0, -1) } });

            expect(reports(ZOE)).toEqual([CheatReason.INVALID_MESSAGE, CheatReason.INVALID_REVEAL, CheatReason.INVALID_REVEAL].map((reason) => `${ reason } player-0 ${ OPEN_STAY }`));
            expect([...pages.game.rooms.unsettled().keys()]).toEqual([ALICE, BOB]);
        });

        test('should not open a stay it lacks a key of, nor one of other players', async () => {
            await pages.close(0, ALICE, BOB);
            pages.tampers.set(BOB, changing(SEALED, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, tag: JUNK } })));
            await pages.heal(BOB);
            expect(await pages.of(ALICE).openStay(0)).toBeUndefined();

            expect(await pages.of(CAROL).openStay(0)).toBeUndefined();
        });

        test('should not open a stay once its secrets are lost', async () => {
            pages.gone.add(BOB);
            await pages.close(0, ALICE, BOB);
            await pages.leave(ALICE);
            sessionStorage.clear();
            await pages.reload(ALICE);
            expect(await pages.of(ALICE).openStay(0)).toBeUndefined();
        });

        test('should not open a stay with an envelope holding nothing, whose author alone is named', async () => {
            await pages.close(0, ALICE, BOB);
            pages.tampers.set(BOB, changing(SEALED, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, data: '' } })));
            await pages.heal(BOB);
            await pages.leave(ALICE);
            expect(await pages.of(ALICE).openStay(0)).toBeUndefined();
            await ended([BOB]);
            expect((pages.messagesOf(DISCLOSE, ALICE)[0].payload as { complaints: unknown[] }).complaints).toEqual([]);
        });
    });

    describe('an envelope its recipients can not open', () => {
        /** What Bob and Carol sealed as it came, by player */
        const crossing = new Map<number, MatchMove>();

        beforeEach(async () => {
            await pages.close(0, ALICE, BOB, CAROL);
            for (const player of [BOB, CAROL]) {
                crossing.set(player, await pages.of(player).sealed({ type: HEAL, payload: {} }) as MatchMove);
            }
            pages.tampers.set(ALICE, changing(SEALED, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, tag: JUNK } })));
            await pages.heal(ALICE);
            pages.tampers.clear();
        });

        test('should be reported by its players, whose pages stop there', async () => {
            expect([BOB, CAROL, DAVE].map(reports)).toEqual([[`${ CheatReason.INVALID_MESSAGE } player-0 ${ SEALED }`], [`${ CheatReason.INVALID_MESSAGE } player-0 ${ SEALED }`], []]);
            expect([pages.of(BOB).meeting(), pages.of(CAROL).meeting()]).toEqual([null, null]);
            // Neither vouches for a device it can not check
            await pages.leave(BOB);
            expect(pages.messagesOf(VOUCH, BOB)).toEqual([]);
            expect(pages.messagesOf(VOUCH, CAROL)).toEqual([]);
        });

        test('should name its author alone in the end, the others having done nothing', async () => {
            await pages.leave(BOB);
            await ended([ALICE]);
            expect(reports(ZOE)).toEqual([`${ CheatReason.INVALID_REVEAL } player-0 ${ SEALED }`]);
        });

        test('should name its author alone too when the match ends with the room closed', async () => {
            await ended([ALICE]);
        });

        test('should judge a player whose move crossed it by the device it gives, else leave it out of the ranking', async () => {
            await crossed();
            await pages.leave(BOB, CAROL);
            // Alice, her page opening what she sealed, vouches for Bob: he meets the other players again
            await pages.send(ALICE, { type: VOUCH, payload: { stay: 0, player: BOB } });
            await pages.meet(BOB, DAVE);
            await pages.end();

            expect(result().unverified).toEqual([CAROL]);
            expect(result().standings.map(({ player }) => player)).toContain(BOB);
        });

        /** Bob and Carol sealed something else before they saw the envelope, then they are out of the room */
        async function crossed(): Promise<void> {
            for (const player of [BOB, CAROL]) {
                await pages.send(player, crossing.get(player) as MatchMove);
            }
        }

        test('should go on judging the contacts of two players whose devices tell they made none unseen', async () => {
            await crossed();
            await pages.leave(BOB, CAROL);
            for (const player of [BOB, CAROL]) {
                await pages.send(ALICE, { type: VOUCH, payload: { stay: 0, player } });
            }
            await pages.meet(BOB, CAROL);
            await ended([ALICE]);
        });

        test('should not judge the next contacts of two players who made one nobody opens', async () => {
            await crossed();
            // Their pages, modified, went on: their devices are healthy in every world
            for (const player of [BOB, CAROL]) {
                const contacts = TestHelper.cast<{ opening: Opening }>(pages.of(player).contacts);
                contacts.opening = { ...contacts.opening, states: contacts.opening.states.map(() => 0) };
            }
            await pages.leave(BOB, CAROL);
            for (const player of [BOB, CAROL]) {
                await pages.send(ALICE, { type: VOUCH, payload: { stay: 0, player } });
            }
            await pages.meet(BOB, CAROL);
            await pages.meet(BOB, DAVE);
            expect(kinds(pages.game.events())).toEqual(['stay', 'contact', 'contact']);
            await ended([ALICE], [BOB, CAROL]);
        });
    });

    test('should not hold the author of an envelope at fault for a page without its secrets', async () => {
        await pages.close(0, ALICE, BOB);
        sessionStorage.clear();
        await pages.reload(BOB);
        await pages.heal(ALICE);
        expect(reports(BOB)).toEqual([]);
        expect(await pages.of(BOB).sealed({ type: IGGameSessionType.HEAL, payload: {} })).toBeUndefined();
        await pages.leave(ALICE);
        expect(pages.messagesOf(PUBLISH, BOB)).toEqual([]);
    });

    test('should not follow its device through a stay once its secrets are lost', async () => {
        await pages.close(0, ALICE, BOB);
        await pages.leave(ALICE);
        sessionStorage.clear();
        await pages.reload(ALICE);
        expect(await pages.of(ALICE).contacts.currentOpening()).toBeUndefined();
    });

    describe('what the end tells', () => {
        test('should name a player giving a device the room did not give it, and the one who vouched for it', async () => {
            await pages.close(0, ALICE, BOB, CAROL);
            await pages.meet(ALICE, BOB);
            pages.tampers.set(ALICE, changing(PUBLISH, (payload: { state: ReadonlyArray<string> }) => ({ ...payload, state: [...payload.state].reverse() })));
            await pages.leave(ALICE);
            expect(pages.messagesOf(VOUCH, BOB)).toEqual([]);
            await pages.send(CAROL, { type: VOUCH, payload: { stay: 0, player: ALICE } });
            await ended([ALICE, CAROL]);
            expect(reports(ZOE)).toEqual([`${ CheatReason.INVALID_REVEAL } player-0 ${ PUBLISH }`, `${ CheatReason.INVALID_REVEAL } player-2 ${ VOUCH }`]);
        });

        describe('of a player given a wrong key', () => {
            const named = (type: IGGameSessionType): string => `${ CheatReason.INVALID_REVEAL } player-1 ${ type }`;

            /** Bob seals the confirmation of his contact with a wrong key for Alice, whose page does not count it */
            async function unconfirmed(): Promise<void> {
                await pages.close(0, ALICE, BOB, CAROL);
                wrongKeys(BOB, ALICE, () => pages.messagesOf(SEALED, ALICE).length === 2);
                await pages.meet(ALICE, BOB);
                expect([roomOf(ALICE)?.readable(), roomOf(CAROL)?.readable(), roomOf(CAROL)?.events().length]).toEqual([false, true, 1]);

                // Then Bob, his page modified, vouches for the device Alice believes hers
                await pages.leave(ALICE);
                expect(pages.messagesOf(VOUCH, CAROL).map(({ payload }) => payload)).toEqual([{ stay: 0, player: BOB }]);
                await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });
            }

            /** Alice does not disclose the key of an envelope, and tells other ones */
            async function keeps(tag: string, others: ReadonlyArray<string> = []): Promise<void> {
                const { envelopes } = TestHelper.cast<{ envelopes: PlayerEnvelopes }>(pages.of(ALICE));
                const keys: string[] = [...others];
                for (const received of envelopes.receivedKeys()) {
                    if (await CryptoHelper.sha256(received) !== tag) {
                        keys.push(received);
                    }
                }
                pages.tampers.set(ALICE, changing(DISCLOSE, (payload: object) => ({ ...payload, keys })));
            }

            test('should name the author of the key, leaving the player out of the ranking: its device is not the one of the room', async () => {
                await unconfirmed();
                await pages.meet(ALICE, DAVE);
                await ended([BOB], [ALICE]);
                expect(reports(ZOE)).toEqual([named(SEALED)]);
            });

            test('should not name the player gone before it proves it, but the one who vouched for its device', async () => {
                await unconfirmed();
                pages.gone.add(ALICE);
                await ended([BOB], [ALICE]);
                expect(reports(ZOE)).toEqual([named(VOUCH)]);
            });

            test.each([['disclosing its keys', false], ['gone', true]])('should not name the player %s for a contact against one it did not see made', async (_, isGone) => {
                await unconfirmed();
                await pages.leave(BOB);
                pages.tampers.clear();
                // The page of Bob, modified, makes the vaccines of the pair again
                await pages.of(BOB).contacts.currentOpening();
                TestHelper.cast<{ paired: Map<number, unknown> }>(pages.of(BOB).contacts).paired.clear();
                await pages.meet(BOB, ALICE);
                expect(kinds(pages.game.events())).toEqual(['stay', 'contact']);
                if (isGone) {
                    pages.gone.add(ALICE);
                }
                await ended([BOB], [ALICE]);
                expect(pages.faults[ZOE].map(({ message }: MoveFault) => message.from)).toEqual(['player-1']);
            });

            test('should leave the player out for a contact it says it did not see, even one changing nothing', async () => {
                await pages.close(0, ALICE, BOB);
                // Two accomplices: Bob concludes with the devices as they were, Alice confirms after the wrong key
                pages.gone.add(ALICE);
                const { contacts } = pages.of(BOB);
                const { ledger } = (roomOf(BOB, BOB) as ClosedRoom).moves;
                const conclude = contacts.conclude.bind(contacts);
                let hidden: string = '';
                vi.spyOn(contacts, 'conclude').mockImplementation(async (...contact) => {
                    const { seal } = await conclude(...contact) as Conclusion;
                    hidden = seal.tag;
                    return { seal, after: [ledger.stateOf(BOB), ledger.stateOf(ALICE)] };
                });
                await pages.meet(BOB, ALICE);
                pages.gone.clear();
                const confirmation = await pages.of(ALICE).sealed({ type: CONFIRM, payload: { contact: 0 } }) as MatchMove;
                wrongKeys(BOB, ALICE);
                await pages.heal(BOB);
                await pages.send(ALICE, confirmation);
                expect(roomOf(BOB, BOB)?.events()).toHaveLength(1);
                await pages.leave(ALICE, BOB);
                pages.gone.add(BOB);

                // Alice tells the right key of the wrong one, and keeps the one of the contact
                const record = pages.spectator.moves.record(0);
                const wrong: SealedEnvelope = record.sealed.filter(({ author }) => author === BOB).at(-1)?.seal as SealedEnvelope;
                const key: string = await envelopeKey(await pages.drawPlayer(BOB).journal() as string, record.moveContext, wrong.nonce);
                await keeps(hidden, [key]);
                await ended([BOB], [ALICE]);
            });

            test('should name the player keeping the key of an envelope it read before the wrong one', async () => {
                await pages.close(0, ALICE, BOB, CAROL);
                await pages.meet(ALICE, BOB);
                wrongKeys(CAROL, ALICE);
                await pages.heal(CAROL);
                [BOB, CAROL].forEach((player: number) => pages.gone.add(player));

                const confirmation = pages.spectator.moves.record(0).sealed[3];
                expect(confirmation.author).toBe(BOB);
                await keeps(confirmation.seal.tag);
                await ended([ALICE, CAROL], [BOB]);
                expect(reports(ZOE)).toContain(`${ CheatReason.INVALID_REVEAL } player-0 ${ DISCLOSE }`);
            });

            test('should name the player telling a vaccine it did not use, once it sealed something after the wrong key', async () => {
                await pages.close(0, ALICE, BOB);
                const ask = await pages.of(ALICE).sealed({ type: IGGameSessionType.ASK, payload: { to: null } }) as MatchMove;
                wrongKeys(BOB, ALICE);
                await pages.heal(BOB);
                await pages.send(ALICE, ask);
                await pages.leave(ALICE);
                await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });

                const { contacts } = pages.of(ALICE);
                const opening = await contacts.currentOpening() as Opening;
                TestHelper.cast<{ opening: Opening }>(contacts).opening = { ...opening, healings: 1 };
                await pages.meet(ALICE, DAVE);
                expect(kinds(pages.game.events())).toEqual(['stay', 'contact']);
                pages.gone.add(BOB);
                await ended([ALICE, BOB]);
                expect(reports(ZOE)).toContain(`${ CheatReason.INVALID_REVEAL } player-0 ${ CONCLUDE }`);
            });

            test('should rank by its device a player met by two ones who did not see their contact made', async () => {
                await pages.close(0, ALICE, CAROL, BOB);
                pages.gone.add(CAROL);
                await pages.meet(ALICE, CAROL);
                pages.gone.clear();
                const confirmation = await pages.of(CAROL).move() as MatchMove;
                pages.tampers.set(BOB, changing(SEALED, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, keys: [JUNK, JUNK] } })));
                await pages.heal(BOB);
                await pages.send(CAROL, confirmation);
                await pages.leave(ALICE, CAROL);
                for (const player of [ALICE, CAROL]) {
                    await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player } });
                }
                await pages.meet(ALICE, CAROL);
                await pages.meet(ALICE, DAVE);
                await pages.meet(CAROL, ERIN);
                expect(kinds(pages.game.events())).toEqual(['stay', 'contact', 'contact', 'contact']);
                await ended([BOB], [ALICE, CAROL]);
            });

            test('should not name the player for a key its page does not hold anymore, reloaded since', async () => {
                await unconfirmed();
                await pages.reload(ALICE);
                pages.gone.add(BOB);
                await ended([BOB], [ALICE]);
            });

            test('should rank the player, the wrong key having changed nothing of its device', async () => {
                await pages.close(0, ALICE, BOB, CAROL);
                await pages.meet(ALICE, CAROL);
                wrongKeys(BOB, ALICE);
                await pages.heal(BOB);
                expect(roomOf(ALICE)?.stoppedAt()).toBe(4);
                await pages.leave(ALICE);
                await pages.meet(ALICE, DAVE);
                await ended([BOB]);
            });

            test('should not hold against the player a vaccine it used as the key came', async () => {
                await pages.close(0, ALICE, BOB, CAROL);
                const heal = await pages.of(ALICE).sealed({ type: HEAL, payload: {} }) as MatchMove;
                wrongKeys(BOB, ALICE);
                await pages.heal(BOB);
                await pages.send(ALICE, heal);
                await pages.leave(ALICE);
                await pages.meet(ALICE, DAVE);
                await ended([BOB], [ALICE]);
            });

            test('should not hold against the player a vaccine applied by a contact it confirmed as the key came', async () => {
                await pages.close(0, ALICE, BOB, CAROL);
                await pages.heal(ALICE);
                pages.gone.add(ALICE);
                await pages.meet(BOB, ALICE);
                pages.gone.clear();
                const confirmation = await pages.of(ALICE).move() as MatchMove;
                wrongKeys(BOB, ALICE);
                await pages.act(BOB, { type: HEAL, payload: {} });
                await pages.send(ALICE, confirmation);
                await pages.leave(ALICE);
                await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });

                // Her page tells the vaccine again, the other ones having seen it applied
                await pages.meet(ALICE, DAVE);
                expect(kinds(pages.game.events())).toEqual(['stay', 'contact']);
                await ended([BOB], [ALICE]);
            });

            test('should not hold against the player a contact it confirmed as the key came', async () => {
                await pages.close(0, ALICE, BOB, CAROL);
                pages.gone.add(ALICE);
                await pages.meet(BOB, ALICE);
                pages.gone.clear();
                const confirmation = await pages.of(ALICE).move() as MatchMove;
                wrongKeys(BOB, ALICE);
                await pages.act(BOB, { type: HEAL, payload: {} });
                await pages.send(ALICE, confirmation);
                expect([roomOf(ALICE)?.events().length, roomOf(CAROL)?.events().length]).toEqual([0, 1]);
                await pages.leave(ALICE);
                await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });
                await ended([BOB], [ALICE]);
            });
        });

        describe('of an accomplice of the author of a wrong key', () => {
            /** Bob seals a wrong key for Alice, whose page, modified, goes on with the right one he gives her out of the game */
            async function followed(): Promise<void> {
                const { envelopes } = TestHelper.cast<{ envelopes: PlayerEnvelopes }>(pages.of(ALICE));
                const keyOf = envelopes.keyOf.bind(envelopes);
                const journal: string = await pages.drawPlayer(BOB).journal() as string;
                vi.spyOn(envelopes, 'keyOf').mockImplementation(async (letter: Letter) =>
                    letter.author === BOB ? envelopeKey(journal, letter.context, letter.envelope.nonce) : keyOf(letter));
                wrongKeys(BOB, ALICE);
                await pages.heal(BOB);
                pages.tampers.clear();
            }

            test.each([['asking', ALICE, DAVE], ['asked', DAVE, ALICE]])('should rank an honest player it met again, %s, telling it did not see their first contact', async (_, from, to) => {
                await pages.close(0, ALICE, BOB, DAVE);
                await followed();
                await pages.meet(ALICE, DAVE);
                await pages.leave(ALICE, DAVE, BOB);
                await pages.meet(from, to);
                const proof = await pages.drawPlayer(ALICE).provenPairKey(BOB) as ProvenPairKey;
                pages.tampers.set(ALICE, changing(DISCLOSE, (payload: object) => ({ ...payload, complaints: [{ stay: 0, envelope: 0, ...proof }] })));
                await ended([ALICE, BOB]);
            });
        });

        test.each<[string, (proof: ProvenPairKey) => unknown]>([
            ['of nothing', () => null],
            ['of an envelope not sealed', (proof) => ({ stay: 0, envelope: 7, ...proof })],
            ['of an envelope of its own', (proof) => ({ stay: 0, envelope: 0, ...proof })],
            ['of an envelope it could open', (proof) => ({ stay: 0, envelope: 1, ...proof })],
            ['of an envelope of another room', (proof) => ({ stay: 1, envelope: 1, ...proof })],
            ['whose envelope is no rank', (proof) => ({ stay: 0, envelope: 'length', ...proof })],
            ['without its proof', () => ({ stay: 0, envelope: 1, pairKey: '4', proof: null })],
        ])('should not follow a complaint %s', async (_, complaint) => {
            await pages.close(0, ALICE, BOB);
            await pages.heal(ALICE);
            await pages.heal(BOB);
            const proof = await pages.drawPlayer(ALICE).provenPairKey(BOB) as ProvenPairKey;
            pages.tampers.set(ALICE, changing(DISCLOSE, (payload: object) => ({ ...payload, complaints: [complaint(proof)] })));
            await ended();
            expect(pages.faults.flat()).toEqual([]);
        });

        describe('of two accomplices making vaccines in the hall', () => {
            /** The page of a player goes on with another device than the one of the rules */
            function believes(player: number, opening: Opening): void {
                const contacts = TestHelper.cast<{ opening: Opening; followed: number }>(pages.of(player).contacts);
                contacts.opening = opening;
                contacts.followed++;
            }

            /** Bob gets 4 vaccines from Carol, in every world */
            async function forged(): Promise<void> {
                const { veils, worlds } = pages.spectator.moves.ledger;
                const [first, second]: ReadonlyArray<Opening> = [8, 0].map((state: number, index: number) =>
                    ({ states: worlds.map(() => state), randomness: BigInt(index + 5), healings: 0 }));
                [BOB, CAROL].forEach((player: number) => pages.gone.add(player));
                await pages.meet(BOB, CAROL);
                const [contact] = pages.game.hall.inProgress();
                const { seal } = await pages.of(BOB).contacts.conclude(contact, pages.pages[BOB].moves.hall) as Conclusion;
                await pages.of(CAROL).contacts.currentOpening();
                await pages.send(BOB, {
                    type: CONCLUDE,
                    payload: { contact: contact.id, seal, states: [ExponentialElGamal.toHex(veils.veil(first)), ExponentialElGamal.toHex(veils.veil(second))] },
                });
                await pages.send(CAROL, { type: CONFIRM, payload: { contact: contact.id } });
                believes(BOB, first);
                believes(CAROL, second);
                pages.gone.clear();
            }

            beforeEach(async () => {
                await forged();
            });

            test('should name both, and rank the player they met by its device', async () => {
                await pages.meet(BOB, DAVE);
                await ended([BOB, CAROL]);
            });

            test('should judge neither, both gone, and rank the player they met by its device', async () => {
                await pages.meet(BOB, DAVE);
                [BOB, CAROL].forEach((player: number) => pages.gone.add(player));
                await ended([], [BOB, CAROL]);
            });

            test.each([['once', false], ['twice', true]])('should leave out the one gone, the other one keeping the key of what they did, meeting %s', async (_, again) => {
                if (again) {
                    await pages.meet(BOB, CAROL);
                }
                await pages.meet(BOB, DAVE);
                pages.gone.add(BOB);
                pages.tampers.set(CAROL, changing(DISCLOSE, (payload: object) => ({ ...payload, keys: [] })));
                await ended([CAROL], [BOB]);
            });
        });

        test('should name a player taking back a vaccine every page saw it use, behind an envelope nobody opens', async () => {
            await pages.meet(ALICE, CAROL);
            await pages.meet(ALICE, DAVE);
            await pages.heal(ALICE);
            await pages.close(0, ALICE, BOB);
            const ask = await pages.of(ALICE).sealed({ type: IGGameSessionType.ASK, payload: { to: BOB } }) as MatchMove;
            pages.tampers.set(BOB, changing(SEALED, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, tag: JUNK } })));
            await pages.heal(BOB);
            await pages.send(ALICE, ask);
            await pages.leave(ALICE);
            await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });

            const { contacts } = pages.of(ALICE);
            const opening = await contacts.currentOpening() as Opening;
            expect(opening.healings).toBe(1);
            TestHelper.cast<{ opening: Opening }>(contacts).opening = { ...opening, healings: 0 };
            await pages.meet(ALICE, ERIN);
            await ended([ALICE, BOB]);
        });

        test('should name a player who vouched for a device, then keeps the key it checked it with', async () => {
            await pages.close(0, ALICE, BOB);
            await pages.leave(ALICE);
            pages.gone.add(ALICE);
            pages.tampers.set(BOB, changing(DISCLOSE, (payload: object) => ({ ...payload, keys: [] })));
            await ended([BOB], [ALICE]);
            expect(reports(ZOE)).toEqual([`${ CheatReason.INVALID_REVEAL } player-1 ${ VOUCH }`]);
        });

        test('should know the device of a player from the one it met, having used a vaccine since a room nobody opens', async () => {
            await pages.close(0, ALICE, BOB);
            await pages.meet(ALICE, BOB);
            await pages.leave(ALICE, BOB);
            await pages.heal(ALICE);
            await pages.meet(ALICE, DAVE);
            [ALICE, BOB].forEach((player: number) => pages.gone.add(player));
            await ended([], [ALICE, BOB]);
        });

        test('should know the device of a player who met one gone from a room nobody opens, themselves gone', async () => {
            pages = await InfectionPages.start(cipher, 8);
            await pages.close(0, ALICE, BOB);
            await pages.meet(ALICE, BOB);
            await pages.leave(ALICE, BOB);
            await pages.meet(ALICE, CAROL);
            await pages.meet(CAROL, DAVE);
            [ALICE, BOB, CAROL].forEach((player: number) => pages.gone.add(player));
            await ended([], [ALICE, BOB, CAROL]);
        });

        test('should name a player giving a false device, and rank the player it met by its device', async () => {
            await pages.close(0, ALICE, BOB);
            const contacts = TestHelper.cast<{ opening: Opening }>(pages.of(ALICE).contacts);
            contacts.opening = { ...contacts.opening, states: contacts.opening.states.map(() => 1) };
            await pages.leave(ALICE);
            await pages.send(BOB, { type: VOUCH, payload: { stay: 0, player: ALICE } });
            await pages.meet(ALICE, DAVE);
            await pages.meet(DAVE, ERIN);
            await ended([ALICE, BOB]);
        });

        test('should name alone a player keeping the key of the last envelope of a player gone', async () => {
            await pages.close(0, ALICE, BOB);
            await pages.meet(ALICE, BOB);
            pages.gone.add(BOB);
            const confirmation: string = pages.spectator.moves.record(0).sealed[3].seal.tag;
            const kept: string[] = [];
            const { envelopes } = TestHelper.cast<{ envelopes: PlayerEnvelopes }>(pages.of(ALICE));
            const received = envelopes.receivedKeys.bind(envelopes);
            const tags = new Map(await Promise.all(received().map(async (key: string) => [key, await CryptoHelper.sha256(key)] as const)));
            vi.spyOn(envelopes, 'receivedKeys').mockImplementation(() => received().filter((key: string) => {
                const isKept: boolean = tags.get(key) === confirmation;
                kept.push(...isKept ? [key] : []);
                return !isKept;
            }));
            await ended([ALICE], [BOB]);
            expect(kept).toHaveLength(1);
            expect(reports(ZOE)).toEqual([`${ CheatReason.INVALID_REVEAL } player-0 ${ DISCLOSE }`]);
        });

        test('should name alone a player hiding a vaccine it used in the room', async () => {
            await pages.meet(ALICE, CAROL);
            await pages.close(0, ALICE, BOB);
            await pages.heal(ALICE);
            await pages.leave(ALICE);
            const { contacts } = pages.of(ALICE);
            TestHelper.cast<{ opening: Opening }>(contacts).opening = { ...await contacts.currentOpening() as Opening, healings: 0 };
            await pages.meet(ALICE, DAVE);

            expect(pages.game.events().at(-1)).toMatchObject({ kind: InfectionEventKind.CONTACT, first: ALICE });
            await ended([ALICE]);
            expect(reports(ZOE)).toEqual([`${ CheatReason.INVALID_REVEAL } player-0 ${ IGGameSessionType.CONCLUDE }`]);
        });

        test('should open the envelopes of a player gone with the keys of the other ones', async () => {
            await pages.close(0, ALICE, BOB);
            await pages.meet(ALICE, BOB);
            await pages.heal(ALICE);
            await pages.leave(ALICE);
            pages.gone.add(ALICE);
            await ended();
            expect(kinds(pages.game.events())).toEqual(['stay', 'contact', 'healing', 'ended']);
        });

        test('should judge neither player of a room gone without disclosing it, but the ones they met', async () => {
            await pages.close(0, ALICE, BOB);
            await pages.meet(ALICE, BOB);
            await pages.leave(ALICE);
            await pages.meet(ALICE, DAVE);
            [ALICE, BOB].forEach((player: number) => pages.gone.add(player));
            await ended([], [ALICE, BOB]);
            expect(kinds(pages.game.events())).toEqual(['stay', 'contact', 'ended']);
        });

        test('should not follow the contacts of a pair whose room nobody opens', async () => {
            await pages.close(0, ALICE, BOB);
            await pages.meet(ALICE, BOB);
            await pages.leave(ALICE, BOB);
            await pages.meet(ALICE, BOB);
            [ALICE, BOB].forEach((player: number) => pages.gone.add(player));
            await ended([], [ALICE, BOB]);
            expect(pages.faults.flat()).toEqual([]);
        });

        test('should name the author of an envelope which its own key does not open', async () => {
            await pages.close(0, ALICE, BOB);
            pages.tampers.set(ALICE, changing(SEALED, (payload: { seal: SealedEnvelope }) => ({ ...payload, seal: { ...payload.seal, data: '' } })));
            await pages.heal(ALICE);
            await pages.leave(ALICE);
            await ended([ALICE]);
        });
    });

    test('should disclose the keys of the room with the journals', async () => {
        await pages.close(0, ALICE, BOB);
        await pages.meet(ALICE, BOB);
        await ended();
        // The moves of Alice, then the envelopes of the contact, for Bob
        expect((pages.messagesOf(DISCLOSE, BOB)[0].payload as { keys: ReadonlyArray<string> }).keys.length).toBeGreaterThanOrEqual(3);
        expect(pages.messagesOf(MOVE)).toHaveLength(2);
        expect(pages.messagesOf(CONFIRM)).toEqual([]);
    });
});
