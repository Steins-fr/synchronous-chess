import { Contact, ContactEffect, contactOf, DeviceState, healingOf } from './device';
import { InfectionRules } from './infection-rules';

/** A possible draw: the players infected first */
export type World = ReadonlyArray<number>;

/**
 * The state of a device in each world, encoded: 1 when infected, 2 for each vaccine. Which world is the real one is the
 * secret of the match: a page knows this list of its own player, and of the ones it touched, but not its state
 */
export type WorldStates = ReadonlyArray<number>;

export interface WorldContact {
    readonly first: WorldStates;
    readonly second: WorldStates;
    /** The worlds the pair made its vaccines in */
    readonly paired: ReadonlyArray<boolean>;
}

/**
 * The draws of a match, in the order of the encrypted list. Up to `hiddenCountPlayers` players, one or two are infected:
 * the worlds of a single one are listed twice, for both numbers to come about as often. Above, two are
 */
export function worldsOf(rules: InfectionRules, players: number): ReadonlyArray<World> {
    const everyone: ReadonlyArray<number> = Array.from({ length: players }, (_, player: number) => player);
    const alone: ReadonlyArray<World> = players > rules.hiddenCountPlayers ? [] : everyone.map((player: number) => [player]);
    const pairs: ReadonlyArray<World> = everyone.flatMap((first: number) => everyone.slice(first + 1).map((second: number) => [first, second]));
    return [...alone, ...alone, ...pairs];
}

/** The greatest encoded state: a player makes vaccines once with each other one */
export function maxStateOf(players: number): number {
    return encodeState({ infected: true, vaccines: players - 1 });
}

export function encodeState({ infected, vaccines }: DeviceState): number {
    return Number(infected) + 2 * vaccines;
}

export function decodeState(encoded: number): DeviceState {
    return { infected: encoded % 2 === 1, vaccines: Math.floor(encoded / 2) };
}

/** The states of a player as the match starts */
export function initialStates(worlds: ReadonlyArray<World>, player: number): WorldStates {
    return worlds.map((world: World) => encodeState({ infected: world.includes(player), vaccines: 0 }));
}

/** The states of two players after a contact, in every world */
export function contactInWorlds(first: WorldStates, second: WorldStates, paired: ReadonlyArray<boolean>): WorldContact {
    const contacts: ReadonlyArray<Contact> = first.map((state: number, world: number) =>
        contactOf(decodeState(state), decodeState(second[world]), paired[world]));
    return {
        first: contacts.map((contact: Contact) => encodeState(contact.first)),
        second: contacts.map((contact: Contact) => encodeState(contact.second)),
        paired: contacts.map((contact: Contact, world: number) => paired[world] || contact.effect === ContactEffect.VACCINES),
    };
}

/** The states of a player after some healings, in every world */
export function healInWorlds(states: WorldStates, healings: number): WorldStates {
    return Array.from({ length: healings }).reduce<WorldStates>((healed: WorldStates) =>
        healed.map((state: number) => encodeState(healingOf(decodeState(state)).state)), states);
}
