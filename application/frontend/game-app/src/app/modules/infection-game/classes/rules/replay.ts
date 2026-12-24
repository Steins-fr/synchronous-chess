import { ContactEffect, contactOf, DeviceState, HealingEffect, healingOf } from './device';
import { World } from './worlds';

export enum FactKind {
    CONTACT = 'contact',
    HEALING = 'healing',
}

/** What the players did, in the order of the chain */
export type Fact =
    | { readonly kind: FactKind.CONTACT; readonly first: number; readonly second: number }
    | { readonly kind: FactKind.HEALING; readonly player: number };

/** What a fact did */
export interface Outcome {
    readonly effect: ContactEffect | HealingEffect;
    /** The player infected before the contact, the only one of the pair: it infected the other one, healed or not by it */
    readonly carrier: number | null;
}

export interface Replay {
    /** The state of each player in the end */
    readonly states: ReadonlyArray<DeviceState>;
    /** What each fact did, in their order */
    readonly outcomes: ReadonlyArray<Outcome>;
}

/** What the players of a contact opened of their devices themselves: a player may have used one the rules did not give it */
export interface KnownContact {
    /** Their states before it, the first player first */
    readonly states: readonly [DeviceState, DeviceState];
    /** The pair made its vaccines already */
    readonly paired: boolean;
}

/**
 * The match played again in the real world, once it is known: what each contact and each healing did
 *
 * @param known the contacts whose players opened their devices, by their rank among the facts: the rules tell the other ones
 */
export function replay(players: number, world: World, facts: ReadonlyArray<Fact>, known: ReadonlyMap<number, KnownContact> = new Map()): Replay {
    const states: DeviceState[] = Array.from({ length: players }, (_, player: number) => ({ infected: world.includes(player), vaccines: 0 }));
    const paired = new Set<string>();

    const outcomes: ReadonlyArray<Outcome> = facts.map((fact: Fact, rank: number): Outcome => {
        if (fact.kind === FactKind.HEALING) {
            const healing = healingOf(states[fact.player]);
            states[fact.player] = healing.state;
            return { effect: healing.effect, carrier: null };
        }
        const pair: string = [fact.first, fact.second].sort((a: number, b: number) => a - b).join('-');
        const opened: KnownContact | undefined = known.get(rank);
        if (opened !== undefined) {
            [states[fact.first], states[fact.second]] = opened.states;
        }
        const infected: ReadonlyArray<number> = [fact.first, fact.second].filter((player: number) => states[player].infected);
        const contact = contactOf(states[fact.first], states[fact.second], opened?.paired ?? paired.has(pair));
        [states[fact.first], states[fact.second]] = [contact.first, contact.second];
        if (contact.effect === ContactEffect.VACCINES) {
            paired.add(pair);
        }
        return { effect: contact.effect, carrier: infected.length === 1 ? infected[0] : null };
    });
    return { states, outcomes };
}
