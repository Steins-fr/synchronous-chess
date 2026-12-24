import { ContactEffect, contactOf, DeviceState, HealingEffect, healingOf } from './device';

const healthy = (vaccines: number = 0): DeviceState => ({ infected: false, vaccines });
const infected = (vaccines: number = 0): DeviceState => ({ infected: true, vaccines });

describe('contactOf', () => {
    it('should give a vaccine to two healthy players, once for the pair', () => {
        expect(contactOf(healthy(1), healthy(), false)).toEqual({ first: healthy(2), second: healthy(1), effect: ContactEffect.VACCINES });
        expect(contactOf(healthy(1), healthy(), true)).toEqual({ first: healthy(1), second: healthy(), effect: ContactEffect.NOTHING });
    });

    it('should infect a healthy player without vaccine, whoever asked', () => {
        expect(contactOf(healthy(), infected(2), false)).toEqual({ first: infected(), second: infected(2), effect: ContactEffect.INFECTION });
        expect(contactOf(infected(2), healthy(), true)).toEqual({ first: infected(2), second: infected(), effect: ContactEffect.INFECTION });
    });

    it('should heal the infected player with a vaccine of the healthy one, infected in its place', () => {
        expect(contactOf(healthy(2), infected(3), false)).toEqual({ first: infected(1), second: healthy(3), effect: ContactEffect.SWAP });
        expect(contactOf(infected(3), healthy(2), true)).toEqual({ first: healthy(3), second: infected(1), effect: ContactEffect.SWAP });
    });

    it('should do nothing between two infected players', () => {
        expect(contactOf(infected(1), infected(), false)).toEqual({ first: infected(1), second: infected(), effect: ContactEffect.NOTHING });
    });
});

describe('healingOf', () => {
    it('should heal an infected player with one of its vaccines', () => {
        expect(healingOf(infected(2))).toEqual({ state: healthy(1), effect: HealingEffect.HEALED });
    });

    it('should lose the vaccine of a healthy player', () => {
        expect(healingOf(healthy(1))).toEqual({ state: healthy(), effect: HealingEffect.WASTED });
    });

    it('should do nothing without vaccine', () => {
        expect(healingOf(infected())).toEqual({ state: infected(), effect: HealingEffect.NOTHING });
    });
});
