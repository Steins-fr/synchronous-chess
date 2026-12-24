import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ContactEffect, HealingEffect } from './device';
import { InfectionEventKind, InfectionGameState, InfectionPhase } from './infection-game-state';
import { INFECTION_RULES, VictoryRule } from './infection-rules';
import { KnownContact } from './replay';

const START: number = 50_000;
const SECOND: number = 1000;
const PLAYERS: number = 5;
/** The time of the chain, some seconds after the start */
const after = (seconds: number): number => START + seconds * SECOND;

describe('InfectionGameState', () => {
    let game: InfectionGameState;

    let contacts: number;

    /** The contact of two players, from its request to its confirmation */
    function touch(from: number, to: number, seconds: number): void {
        const id: number = contacts++;
        expect(game.ask(from, to, after(seconds))).toBe(Applied.APPLIED);
        game.hall.accept(to, id, after(seconds));
        game.hall.conclude(from, id);
        expect(game.confirmContact(to, id, after(seconds))).toMatchObject({ from, to });
    }

    beforeEach(() => {
        contacts = 0;
        game = new InfectionGameState(INFECTION_RULES, PLAYERS, { length: 600, victory: VictoryRule.THRESHOLD, threshold: 2 }, START);
    });

    it('should wait for nobody while the players meet', () => {
        expect(game.phase()).toBe(InfectionPhase.PLAYING);
        expect([game.awaited(), game.step(), game.phaseTime()]).toEqual([[], 0, 600]);
    });

    it('should list the contacts and the healings, its step kept', () => {
        expect(game.heal(0, after(1))).toBe(Applied.APPLIED);
        expect(game.heal(0, after(2))).toBe(Applied.APPLIED);
        expect(game.heal(2, after(2))).toBe(Applied.APPLIED);
        expect(game.healings.counts()).toEqual([2, 0, 1, 0, 0]);
        touch(0, 1, 3);

        // The healings of the players touching apply with their contact
        expect(game.healings.counts()).toEqual([0, 0, 1, 0, 0]);
        touch(3, 0, 4);
        expect(game.healings.counts()).toEqual([0, 0, 1, 0, 0]);
        expect(game.events()).toEqual([
            { kind: InfectionEventKind.HEALING, at: SECOND, player: 0 },
            { kind: InfectionEventKind.HEALING, at: 2 * SECOND, player: 0 },
            { kind: InfectionEventKind.HEALING, at: 2 * SECOND, player: 2 },
            { kind: InfectionEventKind.CONTACT, at: 3 * SECOND, first: 0, second: 1 },
            { kind: InfectionEventKind.CONTACT, at: 4 * SECOND, first: 3, second: 0 },
        ]);
        expect(game.step()).toEqual(0);
    });

    it('should not heal a player making a contact, nor confirm a contact unknown', () => {
        game.ask(0, 1, START);
        game.hall.accept(1, 0, START);

        expect(game.heal(0, START)).toBe(Applied.IGNORED);
        expect(game.heal(1, START)).toBe(Applied.IGNORED);
        expect(game.confirmContact(1, 0, START)).toBeUndefined();
        expect(game.events()).toEqual([]);
    });

    it('should ignore the healings beyond the vaccines a player may have', () => {
        [1, 2, 3, 4].forEach(() => expect(game.heal(0, START)).toBe(Applied.APPLIED));
        expect(game.heal(0, START)).toBe(Applied.IGNORED);
        expect(game.healings.counts()[0]).toEqual(4);
    });

    it('should tell a contact not made in time', () => {
        game.ask(0, 1, START);
        game.hall.accept(1, 0, START);
        game.elapse(after(10));

        expect(game.events()).toEqual([{ kind: InfectionEventKind.ABANDONED, at: 10 * SECOND, first: 0, second: 1 }]);
    });

    describe('check room', () => {
        it('should let a player read its device a single time', () => {
            game.ask(0, 1, START);
            game.ask(1, 0, START);
            expect(game.enterCheck(0, START)).toBe(Applied.APPLIED);
            // Its healing would come before its reading, or after it: it waits
            expect(game.heal(0, START)).toBe(Applied.IGNORED);
            expect(game.visit()).toEqual({ id: 0, player: 0, enteredAt: START, asked: false, readAt: null });
            // Out of the hall
            expect(game.hall.requests()).toEqual([]);
            expect(game.ask(0, 1, START)).toBe(Applied.IGNORED);
            expect(game.ask(1, 0, START)).toBe(Applied.IGNORED);
            expect(game.enterCheck(1, START)).toBe(Applied.IGNORED);
            expect(game.enterCheck(0, START)).toBe(Applied.IGNORED);

            expect(game.askAnswers(1, 0)).toBe(Applied.IGNORED);
            expect(game.askAnswers(0, 1)).toBe(Applied.IGNORED);
            expect(game.askAnswers(0, 0)).toBe(Applied.APPLIED);
            expect(game.askAnswers(0, 0)).toBe(Applied.IGNORED);
            game.readDevice(0, after(1));
            game.readDevice(0, after(2));
            expect(game.visit()).toMatchObject({ asked: true, readAt: after(1) });
            expect(game.checked()).toEqual([0]);

            expect(game.leaveCheck(1)).toBe(Applied.IGNORED);
            expect(game.leaveCheck(0)).toBe(Applied.APPLIED);
            expect(game.askAnswers(0, 0)).toBe(Applied.IGNORED);
            expect(game.checked()).toEqual([0]);
            expect(game.enterCheck(0, after(3))).toBe(Applied.IGNORED);
            expect(game.enterCheck(1, after(3))).toBe(Applied.APPLIED);
            expect(game.visit()?.id).toEqual(1);
            expect(game.events().map(({ kind }) => kind)).toEqual([InfectionEventKind.CHECK, InfectionEventKind.CHECK]);
        });

        it('should keep the check of a player the pages did not answer in time', () => {
            game.enterCheck(0, START);
            game.askAnswers(0, 0);
            game.elapse(after(30) - 1);
            expect(game.visit()).not.toBeNull();
            game.elapse(after(30));

            expect(game.visit()).toBeNull();
            expect(game.checked()).toEqual([]);
            expect(game.enterCheck(0, after(31))).toBe(Applied.APPLIED);
        });

        it('should use the check of a player leaving before the answers, or asking for none', () => {
            game.enterCheck(0, START);
            game.askAnswers(0, 0);
            game.leaveCheck(0);
            game.enterCheck(1, after(1));
            game.elapse(after(31));

            expect(game.visit()).toBeNull();
            expect(game.checked()).toEqual([0, 1]);
        });

        it('should use the check of the player answered late, not the one of the next player', () => {
            game.enterCheck(0, START);
            game.askAnswers(0, 0);
            game.elapse(after(30));
            game.enterCheck(1, after(30));
            game.readDevice(0, after(31));
            game.readDevice(0, after(32));

            expect(game.checked()).toEqual([0]);
            expect(game.visit()).toMatchObject({ player: 1, readAt: null });
        });

        it('should go on with the same reading for a player back in the room, its device as it was', () => {
            game.enterCheck(0, START);
            game.askAnswers(0, 0);
            game.elapse(after(30));
            game.enterCheck(1, after(30));
            game.leaveCheck(1);
            expect(game.enterCheck(0, after(31))).toBe(Applied.APPLIED);
            expect(game.visit()).toEqual({ id: 0, player: 0, enteredAt: after(31), asked: true, readAt: null });
            expect(game.askAnswers(0, 0)).toBe(Applied.IGNORED);
            game.readDevice(0, after(32));

            expect(game.checked()).toEqual([1, 0]);
            expect(game.visit()).toMatchObject({ id: 0, readAt: after(32) });
            expect(game.events().map(({ kind }) => kind)).toEqual([InfectionEventKind.CHECK, InfectionEventKind.CHECK]);
        });

        it('should empty the room some seconds after the reading', () => {
            game.enterCheck(0, START);
            game.askAnswers(0, 0);
            game.readDevice(0, after(2));
            game.elapse(after(17) - 1);
            expect(game.visit()).not.toBeNull();
            game.elapse(after(17));
            expect(game.visit()).toBeNull();
            expect(game.checked()).toEqual([0]);
        });

        it('should not let a player making a contact in, nor someone else than a player', () => {
            game.ask(0, 1, START);
            game.hall.accept(1, 0, START);

            expect(game.enterCheck(1, START)).toBe(Applied.IGNORED);
            expect(game.enterCheck(PLAYERS, START)).toBe(Applied.IGNORED);
        });
    });

    describe('end', () => {
        it('should close the meetings with the first block at the end of their time', () => {
            game.ask(0, 1, after(595));
            game.hall.accept(1, 0, after(595));
            game.ask(3, 4, after(580));
            game.hall.accept(4, 1, after(590));
            game.enterCheck(2, after(595));
            game.elapse(after(600) - 1);
            expect(game.phase()).toBe(InfectionPhase.PLAYING);
            game.elapse(after(620));

            expect(game.phase()).toBe(InfectionPhase.DISCLOSING);
            expect([game.step(), game.phaseTime(), game.visit()]).toEqual([1, 15, null]);
            expect(game.events().slice(1)).toEqual([
                // The players of the first one were still in time, the other ones not
                { kind: InfectionEventKind.ABANDONED, at: 600 * SECOND, first: 3, second: 4 },
                { kind: InfectionEventKind.ABANDONED, at: 600 * SECOND, first: 0, second: 1 },
                { kind: InfectionEventKind.ENDED, at: 600 * SECOND, agreed: false },
            ]);
            // No move applies anymore
            game.elapse(after(700));
            expect(game.ask(0, 1, after(620))).toBe(Applied.IGNORED);
            expect(game.heal(0, after(620))).toBe(Applied.IGNORED);
            expect(game.enterCheck(0, after(620))).toBe(Applied.IGNORED);
            expect(game.agree(0, true, [], after(620))).toBe(Applied.IGNORED);
            expect(game.events()).toHaveLength(4);
        });

        it('should end once every player agrees', () => {
            [0, 1, 2, 3].forEach((player: number) => game.agree(player, true, [], after(5)));
            expect(game.agreeing()).toEqual([0, 1, 2, 3]);
            game.agree(1, false, [], after(5));
            game.agree(4, true, [], after(5));
            expect(game.agreeing()).toEqual([0, 2, 3, 4]);
            expect(game.phase()).toBe(InfectionPhase.PLAYING);

            game.agree(1, true, [], after(6));
            expect(game.phase()).toBe(InfectionPhase.DISCLOSING);
            expect(game.events()).toEqual([{ kind: InfectionEventKind.ENDED, at: 6 * SECOND, agreed: true }]);
        });

        it('should end without the players every other one sees away, enough of them agreeing to open the draw', () => {
            game.agree(0, true, [2, 3, 4], START);
            game.agree(1, true, [2, 3, 4], START);
            // Sent again, an agreement counts once
            game.agree(1, true, [2, 3, 4], START);
            expect(game.phase()).toBe(InfectionPhase.PLAYING);
            game.agree(2, true, [3, 4], START);
            expect(game.phase()).toBe(InfectionPhase.DISCLOSING);
        });

        it('should not end on the word of a single page, a player leaving later being told by every one', () => {
            game.agree(0, true, [], START);
            game.agree(1, true, [], START);
            game.agree(2, true, [3, 4], START);
            expect(game.phase()).toBe(InfectionPhase.PLAYING);

            game.agree(0, true, [3, 4], START);
            game.agree(1, true, [3, 4], START);
            expect(game.phase()).toBe(InfectionPhase.DISCLOSING);
        });

        it('should wait for a player seen away who acts', () => {
            game.agree(0, true, [3, 4], START);
            game.agree(1, true, [3, 4], START);
            game.heal(4, START);
            game.agree(2, true, [3], START);
            expect(game.phase()).toBe(InfectionPhase.PLAYING);

            game.agree(4, true, [3], START);
            expect(game.phase()).toBe(InfectionPhase.DISCLOSING);
        });

        it('should disclose the journals, open the draw, then rank the players of the real world', () => {
            touch(1, 2, 1);
            touch(1, 3, 2);
            touch(0, 2, 3);
            game.heal(4, after(4));
            game.elapse(after(600));

            expect(game.open(0)).toBe(Applied.IGNORED);
            expect(game.awaited()).toEqual([0, 1, 2, 3, 4]);
            [0, 1, 2, 3].forEach((player: number) => expect(game.disclose(player)).toBe(Applied.APPLIED));
            expect(game.disclose(0)).toBe(Applied.IGNORED);
            expect(game.awaited()).toEqual([4]);
            game.disclose(4);
            expect(game.phase()).toBe(InfectionPhase.OPENING);
            expect(game.disclose(4)).toBe(Applied.IGNORED);

            expect(game.open(1)).toBe(Applied.APPLIED);
            expect(game.open(1)).toBe(Applied.IGNORED);
            expect(game.opened()).toEqual([1]);
            expect(game.awaited()).toEqual([0, 2, 3, 4]);
            game.finish([0], { cheaters: [3], unverified: [2], stays: new Map(), known: new Map() });

            expect(game.phase()).toBe(InfectionPhase.OVER);
            expect(game.awaited()).toEqual([]);
            expect(game.result()).toEqual({
                world: [0],
                outcomes: [
                    { effect: ContactEffect.VACCINES, carrier: null }, { effect: ContactEffect.VACCINES, carrier: null },
                    { effect: ContactEffect.SWAP, carrier: 0 }, { effect: HealingEffect.NOTHING, carrier: null },
                ],
                standings: [
                    { player: 1, state: { infected: false, vaccines: 2 }, place: 1, winner: true },
                    { player: 0, state: { infected: false, vaccines: 0 }, place: 2, winner: false },
                    { player: 4, state: { infected: false, vaccines: 0 }, place: 2, winner: false },
                ],
                cheaters: [3],
                unverified: [2],
            });
        });

        it('should open the draw without the journals of the players late, and end without winner when too few open it', () => {
            game.enterCheck(0, after(599));
            game.elapse(after(600));
            game.disclose(0);
            game.close();
            expect(game.phase()).toBe(InfectionPhase.OPENING);
            game.close();

            expect(game.phase()).toBe(InfectionPhase.OVER);
            expect(game.step()).toEqual(3);
            expect(game.result()).toEqual({ world: null, outcomes: [], standings: [], cheaters: [], unverified: [] });
        });
    });

    describe('the isolated rooms', () => {
        /** Players 0 and 1 closed in the room */
        function closed(): void {
            game.move(0, 0, after(1));
            game.move(1, 0, after(1));
            expect(game.closeRoom(0, [0, 1], after(2))).toMatchObject({ id: 0, room: 0, players: [0, 1] });
        }

        it('should take a player in a room out of the hall, its requests void', () => {
            game.ask(0, 1, START);
            game.ask(2, 0, START);
            expect(game.move(0, 0, after(1))).toBe(Applied.APPLIED);

            expect(game.hall.requests()).toEqual([]);
            expect([game.ask(0, 1, after(1)), game.ask(1, 0, after(1)), game.enterCheck(0, after(1)), game.ask(0, 9, after(1))])
                .toEqual([Applied.IGNORED, Applied.IGNORED, Applied.IGNORED, Applied.IGNORED]);
            expect(game.move(0, null, after(2))).toBe(Applied.APPLIED);
            expect(game.ask(0, 1, after(2))).toBe(Applied.APPLIED);
        });

        it('should not move a player making a contact, in the check room, or after the match', () => {
            game.ask(0, 1, START);
            game.accept(1, 0, START);
            game.enterCheck(2, START);
            expect([0, 1, 2].map((player: number) => game.move(player, 0, START))).toEqual([Applied.IGNORED, Applied.IGNORED, Applied.IGNORED]);
            expect(game.move(3, 5, START)).toBe(Applied.IGNORED);

            game.elapse(after(600));
            expect(game.move(3, 0, after(600))).toBe(Applied.IGNORED);
        });

        it('should tell a room closed, not what its players do in it', () => {
            game.heal(0, after(0));
            closed();

            expect(game.closeRoom(0, [0, 1], after(3))).toBeUndefined();
            expect([game.healings.counts()[0], game.healings.mayBe(0, 1), game.healings.mayBe(2, 1)]).toEqual([0, true, false]);
            expect(game.heal(0, after(3))).toBe(Applied.IGNORED);
            expect(game.events().at(-1)).toEqual({ kind: InfectionEventKind.STAY, at: 2 * SECOND, stay: 0, room: 0, players: [0, 1] });
        });

        it('should let a player out of a closed room meet nobody until its device is known, but heal itself', () => {
            closed();
            game.elapse(after(122));
            expect(game.rooms.places()).toEqual([null, null, null, null, null]);
            expect([game.ask(0, 2, after(122)), game.ask(2, 0, after(122)), game.enterCheck(0, after(122))]).toEqual([Applied.IGNORED, Applied.IGNORED, Applied.IGNORED]);
            expect(game.heal(0, after(122))).toBe(Applied.APPLIED);

            game.rooms.settle(0);
            expect(game.ask(0, 2, after(123))).toBe(Applied.APPLIED);
        });

        it('should open the rooms at the end, then tell what the players did in them, after their closing', () => {
            closed();
            touch(2, 3, 3);
            game.agree(0, true, [], after(4));
            [1, 2, 3, 4].forEach((player: number) => game.agree(player, true, [], after(4)));
            expect([game.phase(), game.rooms.stays()[0].endedAt]).toEqual([InfectionPhase.DISCLOSING, after(4)]);

            const inside = { kind: InfectionEventKind.CONTACT, at: 3 * SECOND, first: 0, second: 1 } as const;
            const known = new Map<number, KnownContact>([[1, { states: [{ infected: true, vaccines: 0 }, { infected: false, vaccines: 0 }], paired: false }]]);
            game.finish([0], { cheaters: [], unverified: [], stays: new Map([[0, [inside]]]), known });

            expect(game.events().map(({ kind }) => kind)).toEqual([
                InfectionEventKind.STAY, InfectionEventKind.CONTACT, InfectionEventKind.CONTACT, InfectionEventKind.ENDED,
            ]);
            expect(game.events()[1]).toEqual(inside);
            expect(game.result()?.outcomes).toEqual([{ effect: ContactEffect.INFECTION, carrier: 0 }, { effect: ContactEffect.INFECTION, carrier: 2 }]);
        });
    });
});
