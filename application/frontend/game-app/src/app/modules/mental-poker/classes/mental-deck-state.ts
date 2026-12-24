import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { CardKey, MentalDeckMessage, MentalDeckMessageType } from '../mental-deck-messages';
import { SraCipher } from './sra-cipher';

export enum DeckPhase {
    /** The players encrypt and shuffle the deck, one after the other */
    SHUFFLING = 'shuffling',
    /** The players put a key of their own on each card, one after the other */
    LOCKING = 'locking',
    /** The cards can be dealt and opened */
    READY = 'ready',
    /** A player sent a deck that is not one: no card can be dealt */
    BROKEN = 'broken',
}

/** The deck as a player left it, in the chain */
export interface DeckStep {
    message: MentalDeckMessage;
    cards: ReadonlyArray<bigint>;
}

export interface PublishedKey {
    message: MentalDeckMessage;
    /** The rank of its message among the ones of the deck, in the order of the chain */
    rank: number;
    key: bigint;
}

export interface Disclosure {
    message: MentalDeckMessage;
    /** The rank of its message among the ones of the deck, in the order of the chain */
    rank: number;
    shuffleKey: bigint;
    cardKeys: ReadonlyArray<bigint>;
}

/** The cards dealt to a player */
export interface CardDeal {
    readonly positions: ReadonlyArray<number>;
    readonly recipient: string;
}

/** What a deal or an opening of the game waits for: the keys of these players */
export interface DeckWait {
    /** Its index among the deals and the openings of the deck, the same for every participant */
    readonly index: number;
    readonly keys: ReadonlyArray<{ readonly position: number; readonly player: string }>;
}

/** The players late for a wait, and the message telling it */
export interface DeckLateness {
    readonly message: MentalDeckMessage;
    readonly late: ReadonlyArray<string>;
}

/** A timeout naming the step of the deck in progress as the chain ordered it */
interface DeckTimeout {
    readonly message: MentalDeckMessage & { type: MentalDeckMessageType.TIMEOUT };
    readonly rank: number;
    /** The player who was to shuffle or lock the deck, none once ready: the deck waited for keys */
    readonly author: string | undefined;
}

/** A message the deck finds cheated, to report */
export interface DeckCheat {
    message: MentalDeckMessage;
    reason: CheatReason;
}

/**
 * What the chain tells of a deck: the decks the players left, the keys they gave and the ones the game asks for.
 * The messages apply in the order of the chain, the game asking for keys as its own messages apply: every participant
 * gets the same state, the same cheats included.
 */
export class MentalDeckState {
    public readonly shuffles: DeckStep[] = [];
    public readonly locks: DeckStep[] = [];
    /** The players whose key the game asked for, by position */
    private readonly requests = new Map<number, Set<string>>();
    /** The keys the players gave, by position then player */
    private readonly keys = new Map<number, Map<string, PublishedKey>>();
    public readonly disclosures = new Map<string, Disclosure>();
    /** The cards themselves, by number */
    public readonly plainDeck: ReadonlyArray<bigint>;
    private readonly timeouts: DeckTimeout[] = [];
    /** The messages of the deck applied: the rank of the latest one */
    private rank: number = 0;
    private _waits: number = 0;
    private disclosureRequested: boolean = false;
    private broken: boolean = false;

    /**
     * @param size the number of cards
     * @param players the players shuffling and locking the deck, in this order
     */
    public constructor(
        public readonly size: number,
        public readonly players: ReadonlyArray<string>,
        private readonly cipher: SraCipher,
    ) {
        if (new Set(players).size !== players.length || players.length < 2) {
            throw new Error(`A deck is played by 2 different players at least, not ${ players.join(', ') }`);
        }

        this.plainDeck = Array.from({ length: size }, (_, card: number) => cipher.encode(card));
    }

    public get phase(): DeckPhase {
        if (this.broken) {
            return DeckPhase.BROKEN;
        }

        if (this.shuffles.length < this.players.length) {
            return DeckPhase.SHUFFLING;
        }

        return this.locks.length < this.players.length ? DeckPhase.LOCKING : DeckPhase.READY;
    }

    /** The shuffles and the locks in the chain. The keys are no step: given one by one, they would put a timeout off */
    public get step(): number {
        return this.shuffles.length + this.locks.length;
    }

    /** The deals and the openings the game asked for */
    public get waits(): number {
        return this._waits;
    }

    /** The player who shuffles or locks the deck next */
    public get stepAuthor(): string | undefined {
        switch (this.phase) {
            case DeckPhase.SHUFFLING:
                return this.players[this.shuffles.length];
            case DeckPhase.LOCKING:
                return this.players[this.locks.length];
            default:
                return undefined;
        }
    }

    /** The deck to shuffle or lock next: the cards themselves for the first player */
    public get stepInput(): ReadonlyArray<bigint> {
        if (this.phase === DeckPhase.SHUFFLING) {
            return this.shuffles.at(-1)?.cards ?? this.plainDeck;
        }

        // Locking, the deck is shuffled already
        return ((this.locks.at(-1) ?? this.shuffles.at(-1)) as DeckStep).cards;
    }

    /** The deck once every player locked it, the cards being dealt from it */
    public get lockedDeck(): ReadonlyArray<bigint> {
        return this.locks[this.players.length - 1].cards;
    }

    public get isDisclosed(): boolean {
        return this.disclosures.size === this.players.length;
    }

    /** The keys of these positions go to their recipient only: every other player gives its own */
    public deal(deals: ReadonlyArray<CardDeal>): DeckWait {
        return this.request(deals.flatMap(({ positions, recipient }: CardDeal) => {
            if (!this.players.includes(recipient)) {
                throw new Error(`${ recipient } plays no deck`);
            }

            return this.keysOf(positions, this.players.filter((player: string) => player !== recipient));
        }));
    }

    /** The keys of these positions go to everyone: every player gives its own */
    public open(positions: ReadonlyArray<number>): DeckWait {
        return this.request(this.keysOf(positions, this.players));
    }

    /**
     * The players late for a wait: the first timeout naming it while it waited for others than its author. It reads the
     * chain only, whenever the game asks: a page catching up with the history of the room, the late keys applied already,
     * finds the same players as the ones which saw the timeout come
     */
    public latenessOf(wait: DeckWait): DeckLateness | undefined {
        for (const { message, rank, author } of this.timeouts) {
            const late: ReadonlyArray<string> = author === undefined ? this.missingAt(wait, rank) : [author];

            if (message.payload.wait === wait.index && late.length > 0 && !late.includes(message.from)) {
                return { message, late };
            }
        }

        return undefined;
    }

    public requestDisclosure(): void {
        this.disclosureRequested = true;
    }

    public get isDisclosureRequested(): boolean {
        return this.disclosureRequested;
    }

    /** The positions whose key of this player the game asked for, and the chain does not have */
    public missingKeys(player: string): ReadonlyArray<number> {
        return [...this.requests.entries()]
            .filter(([position, holders]) => holders.has(player) && this.keyOf(position, player) === undefined)
            .map(([position]) => position);
    }

    /** The players the deck waits for: to shuffle or lock it, to give the keys asked for or to disclose theirs */
    public get waitingFor(): ReadonlyArray<string> {
        if (this.phase === DeckPhase.BROKEN) {
            return [];
        }

        const author: string | undefined = this.stepAuthor;

        if (author !== undefined) {
            return [author];
        }

        return this.players.filter((player: string) => this.missingKeys(player).length > 0
            || (this.disclosureRequested && !this.disclosures.has(player)));
    }

    /** Every key the game asked for of this position is in the chain */
    public isSettled(position: number): boolean {
        if (this.phase !== DeckPhase.READY) {
            return false;
        }

        const holders: ReadonlySet<string> = this.requests.get(position) ?? new Set<string>();
        return [...holders].every((player: string) => this.keyOf(position, player) !== undefined);
    }

    /** The key of a player for a card, given for the card or disclosed */
    public keyOf(position: number, player: string): bigint | undefined {
        return this.keys.get(position)?.get(player)?.key ?? this.disclosures.get(player)?.cardKeys[position];
    }

    public publishedKeys(position: number): ReadonlyMap<string, Readonly<PublishedKey>> {
        return this.keys.get(position) ?? new Map<string, PublishedKey>();
    }

    /**
     * A message of the deck, in the order of the chain. A message out of its turn is ignored: the first one of a player
     * for a step is final, a reloaded page may send it again.
     * @returns the cheat of the message, if any
     */
    public apply(message: MentalDeckMessage): DeckCheat | undefined {
        if (!this.players.includes(message.from) || this.phase === DeckPhase.BROKEN) {
            return undefined;
        }

        this.rank++;

        switch (message.type) {
            case MentalDeckMessageType.SHUFFLE:
                return this.applyStep(message, DeckPhase.SHUFFLING, this.shuffles);
            case MentalDeckMessageType.LOCK:
                return this.applyStep(message, DeckPhase.LOCKING, this.locks);
            case MentalDeckMessageType.KEYS:
                return this.applyKeys(message);
            case MentalDeckMessageType.DISCLOSE:
                return this.applyDisclosure(message);
            case MentalDeckMessageType.TIMEOUT:
                this.applyTimeout(message);
                return undefined;
            default:
                return undefined;
        }
    }

    /** The keys of these players for each position */
    private keysOf(positions: ReadonlyArray<number>, players: ReadonlyArray<string>): DeckWait['keys'] {
        if (!positions.every((position: number) => Number.isInteger(position) && position >= 0 && position < this.size)) {
            throw new Error(`No card at ${ positions.join(', ') }`);
        }

        return positions.flatMap((position: number) => players.map((player: string) => ({ position, player })));
    }

    private request(keys: DeckWait['keys']): DeckWait {
        keys.forEach(({ position, player }) => {
            const requested: Set<string> = this.requests.get(position) ?? new Set<string>();
            requested.add(player);
            this.requests.set(position, requested);
        });
        return { index: this._waits++, keys };
    }

    /** The players of a wait whose key was not in the chain yet before the message of this rank */
    private missingAt(wait: DeckWait, rank: number): ReadonlyArray<string> {
        const missing: ReadonlyArray<string> = wait.keys
            .filter(({ position, player }) => [this.keys.get(position)?.get(player), this.disclosures.get(player)]
                .every((given: PublishedKey | Disclosure | undefined) => given === undefined || given.rank > rank))
            .map(({ player }) => player);
        return [...new Set(missing)];
    }

    /** A timeout crossing the step awaited is void, as no page can tell how long the deck waited: the first one counts */
    private applyTimeout(message: DeckTimeout['message']): void {
        if (message.payload.step === this.step) {
            this.timeouts.push({ message, rank: this.rank, author: this.stepAuthor });
        }
    }

    private applyStep(message: MentalDeckMessage & { type: MentalDeckMessageType.SHUFFLE | MentalDeckMessageType.LOCK }, phase: DeckPhase, steps: DeckStep[]): DeckCheat | undefined {
        if (this.phase !== phase || this.stepAuthor !== message.from) {
            return undefined;
        }

        const cards: ReadonlyArray<bigint | undefined> = Array.isArray(message.payload.cards)
            ? message.payload.cards.map((card: unknown) => this.cipher.parseValue(card))
            : [];
        const valid: boolean = cards.length === this.size
            && cards.every((card: bigint | undefined) => card !== undefined)
            // Each card of an honest deck is a different one
            && new Set(cards).size === this.size;

        if (!valid) {
            this.broken = true;
            return { message, reason: CheatReason.INVALID_SHUFFLE };
        }

        steps.push({ message, cards: cards as ReadonlyArray<bigint> });
        return undefined;
    }

    /** The keys of a player, whether the game asked for them yet or not: its messages may apply after the keys */
    private applyKeys(message: MentalDeckMessage & { type: MentalDeckMessageType.KEYS }): DeckCheat | undefined {
        if (this.phase !== DeckPhase.READY) {
            return undefined;
        }

        const given: unknown = message.payload.keys;
        const keys: ReadonlyArray<[number, bigint] | undefined> = Array.isArray(given) ? given.map((key: unknown) => this.parseCardKey(key)) : [undefined];

        if (keys.includes(undefined)) {
            return { message, reason: CheatReason.INVALID_CARD_KEY };
        }

        (keys as ReadonlyArray<[number, bigint]>).forEach(([position, key]) => {
            const published: Map<string, PublishedKey> = this.keys.get(position) ?? new Map<string, PublishedKey>();

            // The first key of a player for a card is final
            if (!published.has(message.from)) {
                published.set(message.from, { message, rank: this.rank, key });
                this.keys.set(position, published);
            }
        });
        return undefined;
    }

    private parseCardKey(cardKey: unknown): [number, bigint] | undefined {
        const { position, key } = (typeof cardKey === 'object' && cardKey !== null ? cardKey : {}) as Partial<Record<keyof CardKey, unknown>>;
        const parsed: bigint | undefined = this.cipher.parseKey(key);

        return Number.isInteger(position) && (position as number) >= 0 && (position as number) < this.size && parsed !== undefined
            ? [position as number, parsed]
            : undefined;
    }

    /** The disclosure of a player, whether the game asked for it yet or not: its messages may apply after it */
    private applyDisclosure(message: MentalDeckMessage & { type: MentalDeckMessageType.DISCLOSE }): DeckCheat | undefined {
        if (this.phase !== DeckPhase.READY || this.disclosures.has(message.from)) {
            return undefined;
        }

        const shuffleKey: bigint | undefined = this.cipher.parseKey(message.payload.shuffleKey);
        const cardKeys: ReadonlyArray<bigint | undefined> = Array.isArray(message.payload.cardKeys)
            ? message.payload.cardKeys.map((key: unknown) => this.cipher.parseKey(key))
            : [];

        if (shuffleKey === undefined || cardKeys.length !== this.size || cardKeys.includes(undefined)) {
            return { message, reason: CheatReason.INVALID_CARD_KEY };
        }

        this.disclosures.set(message.from, { message, rank: this.rank, shuffleKey, cardKeys: cardKeys as ReadonlyArray<bigint> });
        return undefined;
    }
}
