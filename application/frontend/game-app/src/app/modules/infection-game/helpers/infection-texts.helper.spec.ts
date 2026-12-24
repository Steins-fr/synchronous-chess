import { translated } from '@testing/translatable-text.helper';
import { describe, expect, test } from 'vitest';
import { ContactEffect, HealingEffect } from '../classes/rules/device';
import { InfectionEvent, InfectionEventKind, InfectionResult } from '../classes/rules/infection-game-state';
import { INFECTION_RULES, VictoryRule } from '../classes/rules/infection-rules';
import { Outcome } from '../classes/rules/replay';
import { eventText, eventTexts, firstInfectedNames, firstInfectedText, matchTime, notebookText, stateText, victoryText } from './infection-texts.helper';

const NAMES: ReadonlyArray<string> = ['alice', 'bob', 'carol'];
const AT: number = 125_000;
const CONTACT: InfectionEvent = { kind: InfectionEventKind.CONTACT, at: AT, first: 0, second: 1 };
const HEALING: InfectionEvent = { kind: InfectionEventKind.HEALING, at: AT, player: 2 };
const CHECK: InfectionEvent = { kind: InfectionEventKind.CHECK, at: AT, player: 1 };
const ABANDONED: InfectionEvent = { kind: InfectionEventKind.ABANDONED, at: AT, first: 0, second: 1 };
const STAY: InfectionEvent = { kind: InfectionEventKind.STAY, at: AT, stay: 0, room: 1, players: [0, 2] };

describe('Infection texts', () => {
    test('should tell a time of the match since its start', () => {
        expect([0, 59_999, 61_000, 600_000].map(matchTime)).toEqual(['0:00', '0:59', '1:01', '10:00']);
    });

    test('should tell the state of a device', () => {
        expect(translated(stateText({ infected: true, vaccines: 1 }))).toEqual('Infected, 1 vaccine');
        expect(translated(stateText({ infected: false, vaccines: 0 }))).toEqual('Healthy, 0 vaccines');
    });

    test.each([[5, '1 or 2 first infected'], [6, '1 or 2 first infected'], [7, '2 first infected']])('should tell how many of %i players are infected first', (players, expected) => {
        expect(translated(firstInfectedText(INFECTION_RULES, players))).toEqual(expected);
    });

    test.each([
        [VictoryRule.THRESHOLD, 'To win: healthy with 3 vaccines, else first of the ranking'],
        [VictoryRule.HALF, 'To win: healthy with 3 vaccines, or in the first half of the ranking'],
        [VictoryRule.RANKING, 'To win: first of the ranking'],
    ])('should tell who wins: %s', (victory, expected) => {
        expect(translated(victoryText({ length: 300, victory, threshold: 3 }))).toEqual(expected);
    });

    test.each<[InfectionEvent, string]>([
        [CONTACT, '2:05 · alice and bob: contact'],
        [ABANDONED, '2:05 · alice and bob: contact not made'],
        [HEALING, '2:05 · carol uses a vaccine'],
        [CHECK, '2:05 · bob enters the check room'],
        [STAY, '2:05 · Isolated room 2 closed: alice, carol'],
        [{ kind: InfectionEventKind.ENDED, at: AT, agreed: true }, '2:05 · The players agree to end the match'],
        [{ kind: InfectionEventKind.ENDED, at: AT, agreed: false }, '2:05 · The time is over'],
    ])('should tell an event as every page knows it: %o', (event, expected) => {
        expect(translated(eventText(event, NAMES))).toEqual(expected);
    });

    test.each<[InfectionEvent, Outcome, string]>([
        [CONTACT, { effect: ContactEffect.VACCINES, carrier: null }, '2:05 · alice and bob: a vaccine each'],
        [CONTACT, { effect: ContactEffect.INFECTION, carrier: 0 }, '2:05 · alice infects bob'],
        [CONTACT, { effect: ContactEffect.INFECTION, carrier: 1 }, '2:05 · bob infects alice'],
        [CONTACT, { effect: ContactEffect.SWAP, carrier: 1 }, '2:05 · bob infects alice, whose vaccine heals bob'],
        [CONTACT, { effect: ContactEffect.NOTHING, carrier: null }, '2:05 · alice and bob: contact without effect'],
        [HEALING, { effect: HealingEffect.HEALED, carrier: null }, '2:05 · carol heals'],
        [HEALING, { effect: HealingEffect.WASTED, carrier: null }, '2:05 · carol loses a vaccine, already healthy'],
        [HEALING, { effect: HealingEffect.NOTHING, carrier: null }, '2:05 · carol has no vaccine to use'],
    ])('should tell what an event did once the match is over: %o %o', (event, outcome, expected) => {
        expect(translated(eventText(event, NAMES, outcome))).toEqual(expected);
    });

    test('should give each contact and healing its outcome, in the order of the match, none before its end', () => {
        const events: ReadonlyArray<InfectionEvent> = [CHECK, CONTACT, ABANDONED, HEALING];
        const outcomes: ReadonlyArray<Outcome> = [{ effect: ContactEffect.INFECTION, carrier: 0 }, { effect: HealingEffect.HEALED, carrier: null }];
        const result: InfectionResult = { world: [0], outcomes, standings: [], cheaters: [], unverified: [] };

        expect(eventTexts(events, NAMES, result).map(translated)).toEqual([
            '2:05 · bob enters the check room', '2:05 · alice infects bob', '2:05 · alice and bob: contact not made', '2:05 · carol heals',
        ]);
        expect(eventTexts(events, NAMES, null).map(translated)[1]).toEqual('2:05 · alice and bob: contact');
        expect(eventTexts(events, NAMES, { ...result, world: null, outcomes: [] }).map(translated)[3]).toEqual('2:05 · carol uses a vaccine');
    });

    test('should name the first infected', () => {
        expect([[1], [0, 2]].map((world) => translated(firstInfectedNames(world, NAMES)))).toEqual(['First infected: bob', 'First infected: alice, carol']);
    });

    test('should tell the notebook of a player what it did and read', () => {
        expect([
            notebookText(CONTACT, 'bob', null), notebookText(ABANDONED, 'bob', null), notebookText(HEALING, '', null), notebookText(CHECK, '', null),
            notebookText(CHECK, '', { infected: true, vaccines: 0 }), notebookText(CHECK, '', { infected: false, vaccines: 1 }), notebookText(STAY, '', null),
        ].map(translated)).toEqual([
            '2:05 · Contact with bob', '2:05 · Contact with bob not made', '2:05 · Vaccine used', '2:05 · Check room',
            '2:05 · Checked: infected, 0 vaccines', '2:05 · Checked: healthy, 1 vaccine', '2:05 · Isolated room 2 closed',
        ]);
    });
});
