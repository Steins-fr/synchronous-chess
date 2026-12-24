/** Who wins the match, picked by the first player seated */
export enum VictoryRule {
    /** The healthy players with enough vaccines, else the first of the ranking */
    THRESHOLD = 'threshold',
    /** The first of the ranking */
    RANKING = 'ranking',
    /** The healthy players with enough vaccines, completed by the ranking up to half of the players */
    HALF = 'half',
}

/** What the first player seated picks */
export interface InfectionSetup {
    /** The seconds of the match */
    readonly length: number;
    readonly victory: VictoryRule;
    /** The vaccines a healthy player qualifies with */
    readonly threshold: number;
}

/** The times are in seconds */
export interface InfectionRules {
    /** The seats of the table */
    readonly seats: number;
    /** The players a match needs */
    readonly minPlayers: number;
    /** The players up to whom a single one may be the first infected, their number hidden: above it, two are, and it is told */
    readonly hiddenCountPlayers: number;
    readonly lengths: ReadonlyArray<number>;
    readonly defaultLength: number;
    readonly defaultVictory: VictoryRule;
    readonly thresholds: ReadonlyArray<number>;
    readonly defaultThreshold: number;
    /** Each step of the draw of the first infected: the keys, the deals, the verdicts, then each rotation */
    readonly drawTime: number;
    /** A contact asked waits for its answer */
    readonly askTime: number;
    /** A contact refused may be asked again by the same player after it */
    readonly refusalTime: number;
    /** The pages of a contact accepted make it in this time, else it is void */
    readonly contactTime: number;
    /** A stay in the check room, from the entry: it covers the answers of the other pages */
    readonly checkTime: number;
    /** A stay in the check room, once its player read its device */
    readonly readingTime: number;
    /** The places of an isolated room */
    readonly roomPlaces: number;
    /** The players a second isolated room opens from: a single one below */
    readonly secondRoomPlayers: number;
    /** The players a room closes with */
    readonly minRoomPlayers: number;
    /** The closed rooms a player is in during a match at most: more than anyone can use, its page keeping the keys of all of them */
    readonly maxStays: number;
    /** A room stays closed for this time at most, then everyone is back in the hall */
    readonly roomTime: number;
    /** A player who left a closed room waits this time for another one to vouch for its device, then its page opens the stay to everyone */
    readonly vouchTime: number;
    /** Each step of the end: the journals disclosed, then the draw opened */
    readonly endingTime: number;
    /** What a step waits longer for a player away, once */
    readonly awayTime: number;
}

/** The Infection Game of Liar Game: from 5 to 8 players */
export const INFECTION_RULES: InfectionRules = {
    seats: 8,
    minPlayers: 5,
    hiddenCountPlayers: 6,
    lengths: [300, 600, 900],
    defaultLength: 600,
    defaultVictory: VictoryRule.THRESHOLD,
    thresholds: [2, 3, 4],
    defaultThreshold: 2,
    drawTime: 45,
    askTime: 20,
    refusalTime: 10,
    contactTime: 10,
    checkTime: 30,
    readingTime: 15,
    roomPlaces: 3,
    secondRoomPlayers: 6,
    minRoomPlayers: 2,
    maxStays: 40,
    roomTime: 120,
    vouchTime: 15,
    endingTime: 15,
    awayTime: 15,
};

/** The isolated rooms of a match */
export function roomCountOf({ secondRoomPlayers }: InfectionRules, players: number): number {
    return players < secondRoomPlayers ? 1 : 2;
}

/** Whether a setup received from the network is one the rules offer */
export function isSetup(rules: InfectionRules, setup: Readonly<Record<keyof InfectionSetup, unknown>>): setup is InfectionSetup {
    return (rules.lengths as unknown[]).includes(setup.length)
        && (Object.values(VictoryRule) as unknown[]).includes(setup.victory)
        && (rules.thresholds as unknown[]).includes(setup.threshold);
}
