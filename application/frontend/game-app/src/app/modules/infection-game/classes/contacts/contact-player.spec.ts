import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { InfectionContacts } from '@testing/infection-contacts';
import { MadeDraw, makeDraw } from '@testing/infection-draw';
import { TEST_GROUP } from '@testing/sra-test-group';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TimedLogger } from '@app/helpers/timed-logger.helper';
import { DrawPlayer } from '../draw/draw-player';
import { Fact, FactKind, replay } from '../rules/replay';
import { INFECTION_RULES } from '../rules/infection-rules';
import { encodeState, healInWorlds, World, worldsOf } from '../rules/worlds';
import { ContactLedger, VeiledPair } from './contact-ledger';
import { ContactMoves } from './contact-moves';
import { ContactPlayer } from './contact-player';
import { PlayerEnvelopes } from './player-envelopes';
import { SealedEnvelope } from './sealed-envelope';
import { Opening } from './veils';

const PLAYERS: number = 5;

describe('ContactPlayer', () => {
    const cipher = new ExponentialElGamal(TEST_GROUP);
    const worlds: ReadonlyArray<World> = worldsOf(INFECTION_RULES, PLAYERS);
    let table: InfectionContacts;
    let made: MadeDraw;
    let ledger: ContactLedger;
    let pages: ReadonlyArray<ContactPlayer>;
    let hall: ContactMoves;

    async function meet(from: number, to: number): Promise<void> {
        await table.conclude(from, to);
        expect(await pages[to].checks(table.contactOf(from, to), hall)).toBe(true);
        table.confirm(from, to);
    }

    beforeEach(async () => {
        sessionStorage.clear();
        vi.spyOn(TimedLogger, 'warn').mockImplementation(() => undefined);
        table = await InfectionContacts.start(cipher, PLAYERS);
        ({ made, ledger, pages, hall } = table);
    });

    afterEach(() => vi.restoreAllMocks());

    test('should give each device the state the rules give it in the real world, no page knowing it', async () => {
        // Given a match of many contacts and healings
        const facts: Fact[] = [];
        for (const [first, second] of [[0, 1], [1, 2], [0, 1], [3, 4], [2, 3], [4, 0], [1, 3], [2, 0], [0, 2], [4, 1], [2, 4], [3, 0]]) {
            if (table.next % 3 === 2) {
                table.heal(first);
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
        expect(ledger.steps).toHaveLength(16);
    });

    test('should find its opening again once the page is reloaded', async () => {
        await meet(0, 1);
        await meet(2, 1);
        await meet(1, 0);
        // Asked twice at once, by a click and by the page itself
        const reloaded: ContactPlayer = table.pageOf(1);
        const [first, second] = await Promise.all([reloaded.currentOpening(), reloaded.currentOpening()]);
        expect([first, second]).toEqual([await pages[1].currentOpening(), await pages[1].currentOpening()]);
        for (const [player, page] of pages.entries()) {
            const opening: Opening = await table.pageOf(player).currentOpening() as Opening;
            expect(opening).toEqual(await page.currentOpening());
            expect(ledger.veils.isOpening(ledger.stateOf(player), opening)).toBe(true);
        }
    });

    test('should lose its opening with its secrets', async () => {
        await meet(0, 1);
        sessionStorage.clear();
        // The secrets of another draw in its tab
        await makeDraw(cipher, PLAYERS, worlds.length);
        const other = new ContactPlayer(ledger, made.draw, new PlayerEnvelopes(new DrawPlayer(made.draw, 0, new SecretStore<string>('infection', 'room', 'player-0')), 0));

        expect(await other.currentOpening()).toBeUndefined();
        expect(await other.accept(1, 2, hall)).toBeUndefined();
        expect(await other.conclude(table.contactOf(0, 2), hall)).toBeUndefined();
        ledger.accept(1, await pages[1].accept(1, 0, hall) as SealedEnvelope);
        expect(await other.conclude(table.contactOf(0, 1), hall)).toBeUndefined();
    });

    describe('a page not following the rules', () => {
        /** An envelope of a player for the next contact, holding what it wants */
        async function forged(from: number, to: number, step: 'accept' | 'conclude', text: string): Promise<SealedEnvelope> {
            return await table.envelopes[from].seal(made.draw.context('contact', 'hall', table.next, step), [to], text) as SealedEnvelope;
        }

        test('should not conclude a contact whose player gave a wrong opening, or an unreadable one', async () => {
            const opening: Opening = await pages[1].currentOpening() as Opening;
            const healthy: string = ledger.veils.write({ ...opening, states: opening.states.map(() => 0) });
            for (const accepted of [await forged(1, 0, 'accept', healthy), await forged(1, 0, 'accept', 'opening'), await forged(1, 2, 'accept', healthy),
                // More vaccines used than every page saw
                await forged(1, 0, 'accept', ledger.veils.write({ ...opening, healings: 1 })), await forged(1, 0, 'accept', ledger.veils.write({ ...opening, healings: 5 }))]) {
                ledger.accept(table.next, accepted);
                expect(await pages[0].conclude(table.contactOf(0, 1), hall)).toBeUndefined();
            }
        });

        test('should not confirm a contact not concluded, nor one whose new states are not the ones of the rules', async () => {
            expect(await pages[1].checks(table.contactOf(0, 1), hall)).toBe(false);
            const { seal: sealed, after } = await table.conclude(0, 1);
            expect(await pages[1].checks(table.contactOf(0, 1), hall)).toBe(true);
            // A vaccine the player asking did not tell, every page having seen it
            table.heal(0);
            expect(await pages[1].checks(table.contactOf(0, 1), hall)).toBe(false);
            table.game.healings.apply(0);

            const forgeries: ReadonlyArray<VeiledPair> = [[after[0], ledger.stateOf(1)], [ledger.stateOf(0), after[1]], [after[1], after[0]]];
            for (const forgery of forgeries) {
                ledger.conclude(table.next, sealed, forgery, table.messageOf(0));
                expect(await pages[1].checks(table.contactOf(0, 1), hall)).toBe(false);
            }
        });

        test('should not confirm a contact whose player asking lies on its state, or whose conclusion can not be read', async () => {
            const { after } = await table.conclude(0, 1);
            const opening: Opening = await pages[0].currentOpening() as Opening;
            const [randomness, state] = ['5'.padStart(64, '0'), ledger.veils.write(opening)];
            const vaccinated: string = ledger.veils.write({ ...opening, states: healInWorlds(opening.states, 0).map(() => 2) });

            for (const text of [
                `${ vaccinated }|${ randomness }|${ randomness }`, `${ state }|${ randomness }`, state, `${ state }|${ randomness }|zz`,
                `${ state }|${ randomness }|${ randomness }|${ randomness }`, 'conclusion',
            ]) {
                ledger.conclude(table.next, await forged(0, 1, 'conclude', text), after, table.messageOf(0));
                expect(await pages[1].checks(table.contactOf(0, 1), hall)).toBe(false);
            }
            // Sealed for another player
            ledger.conclude(table.next, await forged(0, 2, 'conclude', state), after, table.messageOf(0));
            expect(await pages[1].checks(table.contactOf(0, 1), hall)).toBe(false);
        });
    });
});
