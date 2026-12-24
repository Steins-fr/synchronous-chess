import { ContactEffect, HealingEffect } from './device';
import { Fact, FactKind, KnownContact, replay } from './replay';

const contact = (first: number, second: number): Fact => ({ kind: FactKind.CONTACT, first, second });
const healing = (player: number): Fact => ({ kind: FactKind.HEALING, player });

describe('replay', () => {
    it('should play a match again in a world', () => {
        const { states, outcomes } = replay(5, [0], [
            contact(1, 2), contact(2, 1), contact(1, 3), contact(0, 1), contact(4, 1), healing(1), healing(2), healing(4),
        ]);

        expect(outcomes.map(({ effect }) => effect)).toEqual([
            ContactEffect.VACCINES, ContactEffect.NOTHING, ContactEffect.VACCINES, ContactEffect.SWAP, ContactEffect.INFECTION,
            HealingEffect.HEALED, HealingEffect.WASTED, HealingEffect.NOTHING,
        ]);
        // Who was infected before each contact, alone of its pair
        expect(outcomes.map(({ carrier }) => carrier)).toEqual([null, null, null, 0, 1, null, null, null]);
        expect(states).toEqual([
            { infected: false, vaccines: 0 }, { infected: false, vaccines: 0 }, { infected: false, vaccines: 0 },
            { infected: false, vaccines: 1 }, { infected: true, vaccines: 0 },
        ]);
    });

    it('should go on from the states the players of a contact opened themselves, whatever the rules gave them', () => {
        const known = new Map<number, KnownContact>([
            [1, { states: [{ infected: false, vaccines: 2 }, { infected: true, vaccines: 0 }], paired: false }],
            [2, { states: [{ infected: false, vaccines: 0 }, { infected: false, vaccines: 0 }], paired: true }],
        ]);
        const { states, outcomes } = replay(5, [0], [contact(3, 4), contact(1, 2), contact(1, 3)], known);

        expect(outcomes[1]).toEqual({ effect: ContactEffect.SWAP, carrier: 2 });
        expect(outcomes[2].effect).toEqual(ContactEffect.NOTHING);
        expect([states[1], states[2]]).toEqual([{ infected: false, vaccines: 0 }, { infected: false, vaccines: 0 }]);
    });
});
