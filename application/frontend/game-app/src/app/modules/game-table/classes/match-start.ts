import { computed, Signal, signal } from '@angular/core';

export interface ReadyMessage {
    /** The player is ready, or withdraws: never a toggle, a message sent twice tells the same */
    ready: boolean;
    /** The seats and the settings the player saw: a message crossing a change of them is void */
    revision: number;
}

export interface MatchStartOptions<Setup> {
    readonly localName: string;
    /** The settings of the first match, alike on every page */
    readonly defaultSetup: Readonly<Setup>;
    /** Whether the table is before a match: never on a match over, which a start would replace */
    readonly open: () => boolean;
    /** Whether the seated players are enough to play */
    readonly enough: () => boolean;
    /** The seated players not connected */
    readonly awayPlayers: () => ReadonlyArray<string>;
    readonly transmitReady: (message: ReadyMessage) => void;
}

/** The settings the local player picked, until the chain sends them all back */
interface PickedSetup<Setup> {
    readonly setup: Readonly<Setup>;
    /** Its messages on their way: they may come back in another order */
    readonly pending: number;
}

/**
 * The start of a match: the first player seated picks its settings, and the match starts once every seated player is
 * ready. Nobody sends the start: each page starts the match as it applies the last ready of the chain, so no page can
 * forge it.
 *
 * Its session applies its messages in the order of the chain, with the ones of the seats, and tells it the seats once
 * each message is applied (`follow()`). A setting changed, or a player leaving its seat, withdraws every ready: they told
 * of another match. A player arriving withdraws none, having to be ready itself.
 *
 * @typeParam Setup the settings of a match, null for a game without any
 */
export class MatchStart<Setup = null> {
    private seats: ReadonlyArray<string | null> = [];
    private readonly _players = signal<ReadonlyArray<string>>([]);
    /** The seated players, in the order of their arrival */
    public readonly players: Signal<ReadonlyArray<string>> = this._players.asReadonly();
    private readonly _ready = signal<ReadonlyArray<string>>([]);
    /** The players ready */
    public readonly ready: Signal<ReadonlyArray<string>> = this._ready.asReadonly();
    /** The seated players not ready yet, in the order of their arrival */
    public readonly waitingFor: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> =>
        this._players().filter((name: string) => !this._ready().includes(name)));
    /** The seated players away: no player tells itself ready to play against them */
    public readonly awayPlayers: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => this.options.awayPlayers());

    private readonly _setup = signal<Readonly<Setup>>(this.options.defaultSetup);
    /** The settings of the chain, the ones the match starts with. They outlive a match */
    public readonly setup: Signal<Readonly<Setup>> = this._setup.asReadonly();
    private readonly picked = signal<Readonly<PickedSetup<Setup>> | null>(null);

    private readonly open: Signal<boolean> = computed((): boolean => this.options.open());
    /** The local player picks the settings: the first one seated, before a match */
    public readonly canPick: Signal<boolean> = computed((): boolean => this.open() && this._players()[0] === this.options.localName);
    /** The settings as the page shows them: the ones its player just picked, until the chain sends them back */
    public readonly shownSetup: Signal<Readonly<Setup>> = computed((): Readonly<Setup> => {
        const picked: Readonly<PickedSetup<Setup>> | null = this.picked();
        return picked !== null && this.canPick() ? picked.setup : this._setup();
    });

    public readonly seated: Signal<boolean> = computed((): boolean => this._players().includes(this.options.localName));
    public readonly isReady: Signal<boolean> = computed((): boolean => this._ready().includes(this.options.localName));
    /** The local player may tell it is ready, or withdraw: a withdrawal waits for nothing */
    public readonly canToggle: Signal<boolean> = computed((): boolean =>
        this.open() && this.seated() && (this.isReady() || (this.awayPlayers().length === 0 && this.picked() === null)));

    /** The seats and the settings the ready players agreed on */
    private revision: number = 0;

    public constructor(private readonly options: MatchStartOptions<Setup>) {}

    /** The local player is ready, or withdraws */
    public toggle(): void {
        this.options.transmitReady({ ready: !this.isReady(), revision: this.revision });
    }

    /** The settings the local player picks, which its session sends */
    public pick(setup: Readonly<Setup>): void {
        this.picked.update((picked: Readonly<PickedSetup<Setup>> | null) => ({ setup, pending: (picked?.pending ?? 0) + 1 }));
    }

    /**
     * The seats once a message is applied: the names only are compared, a message of a seat which moved nobody changes
     * nothing
     *
     * @param seats the player of each seat
     */
    public follow(seats: ReadonlyArray<string | null>): void {
        const former: ReadonlyArray<string | null> = this.seats;
        const names: ReadonlyArray<string> = seats.filter((name: string | null): name is string => name !== null);

        this.seats = seats;
        if (former.some((name: string | null, seat: number) => name !== null && seats[seat] !== name)) {
            this.renew();
        }
        this._players.update((players: ReadonlyArray<string>) => [
            ...players.filter((name: string) => names.includes(name)),
            ...names.filter((name: string) => !players.includes(name)),
        ]);
    }

    /**
     * Settings of the chain: they count from the first player seated only, before a match. Others are no cheating, sent
     * right before a seat was freed or a match started
     *
     * @param setup undefined when the rules do not offer it
     */
    public onSetup(from: string, setup: Readonly<Setup> | undefined): void {
        if (from === this.options.localName) {
            // Taken or not, the message is back
            this.picked.update((picked: Readonly<PickedSetup<Setup>> | null) =>
                picked === null || picked.pending === 1 ? null : { ...picked, pending: picked.pending - 1 });
        }
        if (setup !== undefined && this.open() && this._players()[0] === from) {
            this._setup.set(setup);
            this.renew();
        }
    }

    /**
     * A ready of the chain
     *
     * @returns whether the match starts: every seated player is ready, enough to play
     */
    public onReady(from: string, { ready, revision }: Readonly<ReadyMessage>): boolean {
        if (!this.open() || !this._players().includes(from) || revision !== this.revision) {
            return false;
        }

        const others: ReadonlyArray<string> = this._ready().filter((name: string) => name !== from);
        this._ready.set(ready === true ? [...others, from] : others);
        if (this.waitingFor().length > 0 || !this.options.enough()) {
            return false;
        }
        this.renew();
        return true;
    }

    /** Every ready told of other settings, other players or another match: the ones on their way are void */
    private renew(): void {
        this.revision++;
        this._ready.set([]);
    }
}
