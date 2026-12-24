import { contactInWorlds, healInWorlds, WorldContact, WorldStates } from '../rules/worlds';
import { VeiledPair } from './contact-ledger';
import { Opening, Veils } from './veils';

/** The players of a contact as both of their pages open it, the one asking first */
export interface OpenedContact {
    readonly before: readonly [Opening, Opening];
    readonly healings: readonly [number, number];
    /** The worlds the pair made its vaccines in, by a former contact */
    readonly paired: ReadonlyArray<boolean>;
    /** The randomness of the new states */
    readonly randomness: readonly [bigint, bigint];
}

/** What a contact makes of the openings of its players */
export interface ContactResult {
    readonly after: readonly [Opening, Opening];
    readonly paired: ReadonlyArray<boolean>;
}

/** The new states of the players of a contact, in every world: their healings apply first */
export function openContact({ before, healings, paired, randomness }: OpenedContact): ContactResult {
    const [first, second]: ReadonlyArray<WorldStates> = before.map(({ states }: Opening, index: number) => healInWorlds(states, healings[index]));
    const contact: WorldContact = contactInWorlds(first, second, paired);
    return {
        after: [{ states: contact.first, randomness: randomness[0] }, { states: contact.second, randomness: randomness[1] }],
        paired: contact.paired,
    };
}

/** Whether both openings are the ones of these veiled states */
export function areOpenings(veils: Veils, veiled: VeiledPair, openings: readonly [Opening, Opening]): boolean {
    return veils.isOpening(veiled[0], openings[0]) && veils.isOpening(veiled[1], openings[1]);
}

/** What the player asking seals for the other one: its opening, then the randomness of both new states */
export function writeConclusion(veils: Veils, opening: Opening, [first, second]: readonly [bigint, bigint]): string {
    // The randomness alone: an opening of no state
    return [opening, { states: [], randomness: first }, { states: [], randomness: second }].map((part: Opening) => veils.write(part)).join('|');
}

/** The conclusion received from the player asking, undefined when it is not of the form expected */
export function readConclusion(veils: Veils, text: string | undefined): { readonly opening: Opening; readonly randomness: readonly [bigint, bigint] } | undefined {
    const [opening, first, second, ...rest]: ReadonlyArray<string> = text?.split('|') ?? [];
    const parsed: Opening | undefined = veils.read(opening);
    if (parsed === undefined || rest.length > 0 || ![first, second].every((value: string | undefined) => value !== undefined && /^[0-9a-f]{64}$/.test(value))) {
        return undefined;
    }
    return { opening: parsed, randomness: [BigInt(`0x${ first }`), BigInt(`0x${ second }`)] };
}
