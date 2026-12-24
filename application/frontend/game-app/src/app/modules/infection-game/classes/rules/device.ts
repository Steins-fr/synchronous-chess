/** The state of the device of a player: nobody reads it but in the check room, its player included */
export interface DeviceState {
    readonly infected: boolean;
    /** An infected player keeps its vaccines */
    readonly vaccines: number;
}

/** What a contact did to the devices */
export enum ContactEffect {
    /** Both healthy, for the first time of the pair: a vaccine each */
    VACCINES = 'vaccines',
    /** One infected, the other healthy without vaccine: both are infected */
    INFECTION = 'infection',
    /** One infected, the other healthy with a vaccine: the vaccine heals the first one, the other one is infected */
    SWAP = 'swap',
    NOTHING = 'nothing',
}

/** What a healing did to the device */
export enum HealingEffect {
    HEALED = 'healed',
    /** The player was healthy: the vaccine is lost */
    WASTED = 'wasted',
    /** The player had no vaccine */
    NOTHING = 'nothing',
}

export interface Contact {
    readonly first: DeviceState;
    readonly second: DeviceState;
    readonly effect: ContactEffect;
}

export interface Healing {
    readonly state: DeviceState;
    readonly effect: HealingEffect;
}

/** @param paired the pair made its vaccines already */
export function contactOf(first: DeviceState, second: DeviceState, paired: boolean): Contact {
    if (first.infected === second.infected) {
        return first.infected || paired
            ? { first, second, effect: ContactEffect.NOTHING }
            : {
                first: { ...first, vaccines: first.vaccines + 1 },
                second: { ...second, vaccines: second.vaccines + 1 },
                effect: ContactEffect.VACCINES,
            };
    }

    const healthy: DeviceState = first.infected ? second : first;
    if (healthy.vaccines === 0) {
        return { first: { ...first, infected: true }, second: { ...second, infected: true }, effect: ContactEffect.INFECTION };
    }
    const vaccinated: DeviceState = { infected: true, vaccines: healthy.vaccines - 1 };
    return first.infected
        ? { first: { ...first, infected: false }, second: vaccinated, effect: ContactEffect.SWAP }
        : { first: vaccinated, second: { ...second, infected: false }, effect: ContactEffect.SWAP };
}

/** A player uses a vaccine: it is lost, even healthy. Its page can not tell it more, not knowing its state */
export function healingOf(state: DeviceState): Healing {
    if (state.vaccines === 0) {
        return { state, effect: HealingEffect.NOTHING };
    }
    return { state: { infected: false, vaccines: state.vaccines - 1 }, effect: state.infected ? HealingEffect.HEALED : HealingEffect.WASTED };
}
