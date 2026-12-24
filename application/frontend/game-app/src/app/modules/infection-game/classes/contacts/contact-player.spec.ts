import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { MadeDraw, makeDraw } from '@testing/infection-draw';
import { TEST_GROUP } from '@testing/sra-test-group';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { DrawPlayer } from '../draw/draw-player';
import { ContactInProgress } from '../rules/contact-board';
import { Fact, FactKind, replay } from '../rules/replay';
import { INFECTION_RULES } from '../rules/infection-rules';
import { encodeState, healInWorlds, World, worldsOf } from '../rules/worlds';
import { ContactLedger, VeiledPair } from './contact-ledger';
import { Conclusion, contactContext, ContactPlayer, ContactSeal } from './contact-player';
import { EnvelopeRecipient, seal, SealedEnvelope } from './sealed-envelope';
import { Opening, Veils } from './veils';

const PLAYERS: number = 5;

describe('ContactPlayer', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    const worlds: ReadonlyArray<World> = worldsOf(INFECTION_RULES, PLAYERS);
    let made: MadeDraw;
    let ledger: ContactLedger;
    let pages: ContactPlayer[];
    let healings: number[];
    let contacts: number;

    const pageOf = (player: number): ContactPlayer => new ContactPlayer(ledger, made.draw, made.players[player], player);
    const contactOf = (from: number, to: number, concluded: boolean = false): ContactInProgress =>
        ({ id: contacts, from, to, askedAt: 0, acceptedAt: 0, concluded });

    /** The contact accepted, then concluded by the page of the player asking */
    async function concluded(from: number, to: number): Promise<Conclusion> {
        ledger.accept(contacts, await pages[to].accept(contacts, from) as SealedEnvelope);
        const conclusion: Conclusion = await pages[from].conclude(contactOf(from, to), healings) as Conclusion;
        ledger.conclude(contacts, conclusion.seal, conclusion.after);
        return conclusion;
    }

    async function meet(from: number, to: number): Promise<void> {
        await concluded(from, to);
        expect(await pages[to].checks(contactOf(from, to, true), healings)).toBe(true);
        ledger.confirm(contactOf(from, to, true), healings);
        [healings[from], healings[to]] = [0, 0];
        contacts++;
    }

    beforeEach(async () => {
        sessionStorage.clear();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        made = await makeDraw(cipher, PLAYERS, worlds.length);
        ledger = new ContactLedger(new Veils(cipher, made.draw.list, made.draw.thresholdKey.key, PLAYERS), worlds, PLAYERS);
        pages = Array.from({ length: PLAYERS }, (_, player: number) => pageOf(player));
        healings = [0, 0, 0, 0, 0];
        contacts = 0;
    });

    afterEach(() => vi.restoreAllMocks());

    test('should give each device the state the rules give it in the real world, no page knowing it', async () => {
        // Given a match of many contacts and healings
        const facts: Fact[] = [];
        for (const [first, second] of [[0, 1], [1, 2], [0, 1], [3, 4], [2, 3], [4, 0], [1, 3], [2, 0], [0, 2], [4, 1], [2, 4], [3, 0]]) {
            if (contacts % 3 === 2) {
                healings[first]++;
                facts.push({ kind: FactKind.HEALING, player: first });
            }
            await meet(first, second);
            facts.push({ kind: FactKind.CONTACT, first, second });
        }

        // When the players decrypt everything together
        const real: World = worlds[(await Promise.all(made.draw.list.map((cipherText) => made.decrypt(cipherText)))).indexOf(1)];
        const states: Array<number | undefined> = await Promise.all(pages.map((_, player: number) => made.decrypt(ledger.stateOf(player))));

        // Then
        expect(states).toEqual(replay(PLAYERS, real, facts).states.map(encodeState));
        expect(ledger.made).toHaveLength(12);
    });

    test('should find its opening again once the page is reloaded', async () => {
        await meet(0, 1);
        await meet(2, 1);
        await meet(1, 0);
        // Asked twice at once, by a click and by the page itself
        const reloaded: ContactPlayer = pageOf(1);
        const [first, second] = await Promise.all([reloaded.currentOpening(), reloaded.currentOpening()]);
        expect([first, second]).toEqual([await pages[1].currentOpening(), await pages[1].currentOpening()]);
        for (const [player, page] of pages.entries()) {
            const opening: Opening = await pageOf(player).currentOpening() as Opening;
            expect(opening).toEqual(await page.currentOpening());
            expect(ledger.veils.isOpening(ledger.stateOf(player), opening)).toBe(true);
        }
    });

    test('should lose its opening with its secrets', async () => {
        await meet(0, 1);
        sessionStorage.clear();
        // The secrets of another draw in its tab
        await makeDraw(cipher, PLAYERS, worlds.length);
        const other = new ContactPlayer(ledger, made.draw, new DrawPlayer(made.draw, 0, new SecretStore<string>('infection', 'room', 'player-0')), 0);

        expect(await other.currentOpening()).toBeUndefined();
        expect(await other.accept(1, 2)).toBeUndefined();
        expect(await other.conclude(contactOf(0, 2), healings)).toBeUndefined();
        ledger.accept(1, await pages[1].accept(1, 0) as SealedEnvelope);
        expect(await other.conclude(contactOf(0, 1), healings)).toBeUndefined();
    });

    describe('a page not following the rules', () => {
        /** An envelope of a player, holding what it wants */
        async function forged(from: number, to: number, kind: ContactSeal, text: string): Promise<SealedEnvelope> {
            const { journal, pairKey } = await made.players[from].sealingKeys(to) as { journal: string; pairKey: bigint };
            const recipient: EnvelopeRecipient = { player: to, pairKey };
            return seal(journal, contactContext(made.draw, contacts, kind), from, [recipient], text);
        }

        test('should not conclude a contact whose player gave a wrong opening, or an unreadable one', async () => {
            const opening: Opening = await pages[1].currentOpening() as Opening;
            const healthy: string = ledger.veils.write({ ...opening, states: opening.states.map(() => 0) });
            for (const accepted of [await forged(1, 0, ContactSeal.ACCEPT, healthy), await forged(1, 0, ContactSeal.ACCEPT, 'opening'), await forged(1, 2, ContactSeal.ACCEPT, healthy)]) {
                ledger.accept(contacts, accepted);
                expect(await pages[0].conclude(contactOf(0, 1), healings)).toBeUndefined();
            }
        });

        test('should not confirm a contact not concluded, nor one whose new states are not the ones of the rules', async () => {
            expect(await pages[1].checks(contactOf(0, 1), healings)).toBe(false);
            const { seal: sealed, after } = await concluded(0, 1);
            expect(await pages[1].checks(contactOf(0, 1, true), healings)).toBe(true);
            // The healings are on the chain: they count alike for both
            expect(await pages[1].checks(contactOf(0, 1, true), [0, 1, 0, 0, 0])).toBe(true);

            const forgeries: ReadonlyArray<VeiledPair> = [[after[0], ledger.stateOf(1)], [ledger.stateOf(0), after[1]], [after[1], after[0]]];
            for (const forgery of forgeries) {
                ledger.conclude(contacts, sealed, forgery);
                expect(await pages[1].checks(contactOf(0, 1, true), healings)).toBe(false);
            }
        });

        test('should not confirm a contact whose player asking lies on its state, or whose conclusion can not be read', async () => {
            const { after } = await concluded(0, 1);
            const opening: Opening = await pages[0].currentOpening() as Opening;
            const [randomness, state] = ['5'.padStart(64, '0'), ledger.veils.write(opening)];
            const vaccinated: string = ledger.veils.write({ ...opening, states: healInWorlds(opening.states, 0).map(() => 2) });

            for (const text of [
                `${ vaccinated }|${ randomness }|${ randomness }`, `${ state }|${ randomness }`, state, `${ state }|${ randomness }|zz`,
                `${ state }|${ randomness }|${ randomness }|${ randomness }`, 'conclusion',
            ]) {
                ledger.conclude(contacts, await forged(0, 1, ContactSeal.CONCLUDE, text), after);
                expect(await pages[1].checks(contactOf(0, 1, true), healings)).toBe(false);
            }
            // Sealed for another player
            ledger.conclude(contacts, await forged(0, 2, ContactSeal.CONCLUDE, state), after);
            expect(await pages[1].checks(contactOf(0, 1, true), healings)).toBe(false);
        });
    });
});
