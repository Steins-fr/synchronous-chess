import { SECONDS_PER_MINUTE } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { TranslatableText } from '@app/types/translatable-text.type';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { ContactEffect, DeviceState, HealingEffect } from '../classes/rules/device';
import { InfectionEvent, InfectionEventKind, InfectionResult } from '../classes/rules/infection-game-state';
import { InfectionRules, InfectionSetup, VictoryRule } from '../classes/rules/infection-rules';
import { Outcome } from '../classes/rules/replay';

const key = (text: string): string => scopedKey(TranslationScope.INFECTION, text);

/** A time of the match, in milliseconds since its start: `2:41` in every language */
export function matchTime(at: number): string {
    const seconds: number = Math.floor(at / 1000);
    return `${ Math.floor(seconds / SECONDS_PER_MINUTE) }:${ String(seconds % SECONDS_PER_MINUTE).padStart(2, '0') }`;
}

/** The state of a device: the vaccines of an infected player heal it as it uses one */
export function stateText({ infected, vaccines }: DeviceState): TranslatableText {
    return infected
        ? { key: key(marker('table.state.infected', undefined, 'infection')), params: { count: vaccines } }
        : { key: key(marker('table.state.healthy', undefined, 'infection')), params: { count: vaccines } };
}

/** How many players are infected first, as the rules tell it */
export function firstInfectedText(rules: InfectionRules, players: number): TranslatableText {
    return players > rules.hiddenCountPlayers
        ? { key: key(marker('table.info.twoInfected', undefined, 'infection')) }
        : { key: key(marker('table.info.oneOrTwoInfected', undefined, 'infection')) };
}

/** Who wins the match */
export function victoryText({ victory, threshold }: Readonly<InfectionSetup>): TranslatableText {
    switch (victory) {
        case VictoryRule.THRESHOLD:
            return { key: key(marker('table.info.threshold', undefined, 'infection')), params: { count: threshold } };
        case VictoryRule.RANKING:
            return { key: key(marker('table.info.ranking', undefined, 'infection')) };
        case VictoryRule.HALF:
            return { key: key(marker('table.info.half', undefined, 'infection')), params: { count: threshold } };
    }
}

/** What a contact did, told once the match is over */
function contactText(time: string, first: string, second: string, { effect, carrier }: Outcome, carrierIsFirst: boolean): TranslatableText {
    // The player infected before the contact, then the other one
    const [name, other]: [string, string] = carrier === null || carrierIsFirst ? [first, second] : [second, first];
    switch (effect) {
        case ContactEffect.VACCINES:
            return { key: key(marker('table.told.vaccines', undefined, 'infection')), params: { time, first, second } };
        case ContactEffect.INFECTION:
            return { key: key(marker('table.told.infection', undefined, 'infection')), params: { time, name, other } };
        case ContactEffect.SWAP:
            return { key: key(marker('table.told.swap', undefined, 'infection')), params: { time, name, other } };
        default:
            return { key: key(marker('table.told.nothing', undefined, 'infection')), params: { time, first, second } };
    }
}

/** What a healing did, told once the match is over */
function healingText(time: string, name: string, { effect }: Outcome): TranslatableText {
    switch (effect) {
        case HealingEffect.HEALED:
            return { key: key(marker('table.told.healed', undefined, 'infection')), params: { time, name } };
        case HealingEffect.WASTED:
            return { key: key(marker('table.told.wasted', undefined, 'infection')), params: { time, name } };
        default:
            return { key: key(marker('table.told.noVaccine', undefined, 'infection')), params: { time, name } };
    }
}

/**
 * What every page knows of an event of the match, its players named
 *
 * @param outcome what it did, once the match is over
 */
export function eventText(event: InfectionEvent, names: ReadonlyArray<string>, outcome?: Outcome): TranslatableText {
    const time: string = matchTime(event.at);
    switch (event.kind) {
        case InfectionEventKind.CONTACT: {
            const [first, second]: [string, string] = [names[event.first], names[event.second]];
            return outcome === undefined
                ? { key: key(marker('table.event.contact', undefined, 'infection')), params: { time, first, second } }
                : contactText(time, first, second, outcome, outcome.carrier === event.first);
        }
        case InfectionEventKind.ABANDONED:
            return { key: key(marker('table.event.abandoned', undefined, 'infection')), params: { time, first: names[event.first], second: names[event.second] } };
        case InfectionEventKind.HEALING:
            return outcome === undefined
                ? { key: key(marker('table.event.healing', undefined, 'infection')), params: { time, name: names[event.player] } }
                : healingText(time, names[event.player], outcome);
        case InfectionEventKind.CHECK:
            return { key: key(marker('table.event.check', undefined, 'infection')), params: { time, name: names[event.player] } };
        case InfectionEventKind.STAY:
            return {
                key: key(marker('table.event.stay', undefined, 'infection')),
                params: { time, room: event.room + 1, names: event.players.map((player: number) => names[player]).join(', ') },
            };
        case InfectionEventKind.ENDED:
            return event.agreed
                ? { key: key(marker('table.event.agreed', undefined, 'infection')), params: { time } }
                : { key: key(marker('table.event.timeOver', undefined, 'infection')), params: { time } };
    }
}

/** The events of a match in their order, each one with what it did once the match is over and its draw open */
export function eventTexts(events: ReadonlyArray<InfectionEvent>, names: ReadonlyArray<string>, result: InfectionResult | null): ReadonlyArray<TranslatableText> {
    // A match nobody opened tells no outcome
    const outcomes: ReadonlyArray<Outcome> = result?.outcomes ?? [];
    let fact: number = 0;
    return events.map((event: InfectionEvent): TranslatableText =>
        eventText(event, names, event.kind === InfectionEventKind.CONTACT || event.kind === InfectionEventKind.HEALING ? outcomes[fact++] : undefined));
}

/** The players infected first, told once the match is over */
export function firstInfectedNames(world: ReadonlyArray<number>, names: ReadonlyArray<string>): TranslatableText {
    return {
        key: key(marker('table.told.first', undefined, 'infection')),
        params: { count: world.length, names: world.map((player: number) => names[player]).join(', ') },
    };
}

/**
 * What the local player did, in its notebook
 *
 * @param partner the other player of a contact
 * @param state what it read of its device, for the event of its check
 */
export function notebookText(event: InfectionEvent, partner: string, state: DeviceState | null): TranslatableText {
    const time: string = matchTime(event.at);
    switch (event.kind) {
        case InfectionEventKind.CONTACT:
            return { key: key(marker('table.notebook.contact', undefined, 'infection')), params: { time, name: partner } };
        case InfectionEventKind.ABANDONED:
            return { key: key(marker('table.notebook.abandoned', undefined, 'infection')), params: { time, name: partner } };
        case InfectionEventKind.HEALING:
            return { key: key(marker('table.notebook.healing', undefined, 'infection')), params: { time } };
        case InfectionEventKind.STAY:
            return { key: key(marker('table.notebook.stay', undefined, 'infection')), params: { time, room: event.room + 1 } };
        default:
            return state === null
                ? { key: key(marker('table.notebook.check', undefined, 'infection')), params: { time } }
                : readText(time, state);
    }
}

function readText(time: string, { infected, vaccines }: DeviceState): TranslatableText {
    return infected
        ? { key: key(marker('table.notebook.infected', undefined, 'infection')), params: { time, count: vaccines } }
        : { key: key(marker('table.notebook.healthy', undefined, 'infection')), params: { time, count: vaccines } };
}
