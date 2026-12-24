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

/** The match played again in the real world, once it is known: what each contact and each healing did */
export function replay(players: number, world: World, facts: ReadonlyArray<Fact>): Replay {
    const states: DeviceState[] = Array.from({ length: players }, (_, player: number) => ({ infected: world.includes(player), vaccines: 0 }));
    const paired = new Set<string>();

    const outcomes: ReadonlyArray<Outcome> = facts.map((fact: Fact): Outcome => {
        if (fact.kind === FactKind.HEALING) {
            const healing = healingOf(states[fact.player]);
            states[fact.player] = healing.state;
            return { effect: healing.effect, carrier: null };
        }
        const pair: string = [fact.first, fact.second].sort((a: number, b: number) => a - b).join('-');
        const infected: ReadonlyArray<number> = [fact.first, fact.second].filter((player: number) => states[player].infected);
        const contact = contactOf(states[fact.first], states[fact.second], paired.has(pair));
        [states[fact.first], states[fact.second]] = [contact.first, contact.second];
        if (contact.effect === ContactEffect.VACCINES) {
            paired.add(pair);
        }
        return { effect: contact.effect, carrier: infected.length === 1 ? infected[0] : null };
    });
    return { states, outcomes };
}
