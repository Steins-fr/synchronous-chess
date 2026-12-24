import { contactOf, healingOf } from './device';
import { INFECTION_RULES } from './infection-rules';
import {
    contactInWorlds, decodeState, encodeState, healInWorlds, initialStates, maxStateOf, World, WorldContact, WorldStates, worldsOf,
} from './worlds';

describe('Worlds', () => {
    it('should list every draw, the ones of a single infected twice', () => {
        expect([5, 6, 7, 8].map((players: number) => worldsOf(INFECTION_RULES, players).length)).toEqual([20, 27, 21, 28]);

        const worlds: ReadonlyArray<World> = worldsOf(INFECTION_RULES, 5);
        expect(worlds.filter((world: World) => world.length === 1 && world[0] === 3)).toHaveLength(2);
        expect(worlds.slice(10, 14)).toEqual([[0, 1], [0, 2], [0, 3], [0, 4]]);
        expect(worldsOf(INFECTION_RULES, 7).every((world: World) => world.length === 2)).toBe(true);
    });

    it('should encode a state alike both ways, up to the greatest one', () => {
        for (let encoded = 0; encoded <= maxStateOf(8); encoded++) {
            expect(encodeState(decodeState(encoded))).toEqual(encoded);
        }
        expect(maxStateOf(8)).toEqual(15);
        expect(decodeState(5)).toEqual({ infected: true, vaccines: 2 });
    });

    it('should play the contacts and the healings in every world as in a single one', () => {
        const worlds: ReadonlyArray<World> = worldsOf(INFECTION_RULES, 5);
        const [alice, bob, carol]: ReadonlyArray<WorldStates> = [0, 1, 2].map((player: number) => initialStates(worlds, player));
        const none: ReadonlyArray<boolean> = worlds.map(() => false);

        const first: WorldContact = contactInWorlds(alice, bob, none);
        const second: WorldContact = contactInWorlds(first.first, first.second, first.paired);
        const third: WorldContact = contactInWorlds(healInWorlds(second.first, 1), carol, none);

        worlds.forEach((world: World, index: number) => {
            const [a, b, c] = [0, 1, 2].map((player: number) => ({ infected: world.includes(player), vaccines: 0 }));
            const once = contactOf(a, b, false);
            const twice = contactOf(once.first, once.second, !world.includes(0) && !world.includes(1));
            const last = contactOf(healingOf(twice.first).state, c, false);
            expect(decodeState(second.second[index])).toEqual(twice.second);
            expect([decodeState(third.first[index]), decodeState(third.second[index])]).toEqual([last.first, last.second]);
        });
        // The pair keeps the worlds it made its vaccines in
        expect(second.paired).toEqual(first.paired);
        expect(first.paired.filter(Boolean)).toHaveLength(9);
    });

    it('should heal nobody without healing', () => {
        expect(healInWorlds([1, 2, 3], 0)).toEqual([1, 2, 3]);
        expect(healInWorlds([1, 2, 5], 2)).toEqual([1, 0, 0]);
    });
});
