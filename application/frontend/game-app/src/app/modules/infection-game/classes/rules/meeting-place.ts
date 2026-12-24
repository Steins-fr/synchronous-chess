import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { ContactInProgress } from './contact-board';
import { HealingCounts } from './healing-counts';

/** Where players touch each other: the hall, or a closed room. A move against its rules crossed another one: it is ignored */
export interface MeetingPlace {
    readonly healings: HealingCounts;
    /** The contact a player makes */
    contactOf(player: number): ContactInProgress | undefined;
    ask(from: number, to: number, at: number): Applied;
    withdraw(player: number): Applied;
    refuse(player: number, id: number, at: number): Applied;
    accept(player: number, id: number, at: number): Applied;
    conclude(player: number, id: number): Applied;
    /** @returns the contact made, none when there was none to confirm */
    confirmContact(player: number, id: number, at: number): ContactInProgress | undefined;
    heal(player: number, at: number): Applied;
}
