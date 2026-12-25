import { computed, Signal, signal } from '@angular/core';
import { logHandlingFailure } from '@app/helpers/received-message-failure.helper';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage, AppMessagesOf } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { merge, Observable, Subject, Subscription } from 'rxjs';
import { GameRound, MatchPayloads, MatchTypes, RematchMessage, TimeoutMessage } from './match-messages';
import { MatchStart, ReadyMessage } from './match-start';
import { MatchGame, PlayedMatch } from './played-match';
import { SeatedPlayer, TableSeats } from './table-seats';

/** The rules every match has */
export interface MatchRules {
    /** The seats of the table */
    readonly seats: number;
}

/** A game the session plays, once its opening is over */
export interface MatchGameState extends MatchGame<unknown> {
    /** The indexes of the players the phase waits for */
    readonly awaited: Signal<ReadonlyArray<number>>;
    /** The moves of the game: a claim of a timeout names it */
    readonly step: Signal<number>;
    /** The seconds of the phase in progress */
    readonly phaseTime: Signal<number>;
    /** The time of the phase is over: the players it waits for missed it */
    close(): void;
}

/** What a game gives the session it is built on: read by the constructor of the session, before the fields of the game exist */
export interface MatchSessionConfig<Types extends MatchTypes, Payloads, Rules, Setup, Played> {
    readonly rules: Rules;
    /** The settings of the first game, until the first player seated picks others: null for a game without any */
    readonly defaultSetup: Readonly<Setup>;
    readonly types: Types;
    /** The types of every message of the game: the shared ones and its own moves */
    readonly messages: ReadonlyArray<keyof Payloads & string>;
    /** The types of the messages a page sends by itself: a move of its player may still be on its way */
    readonly automatic?: ReadonlyArray<string>;
    /** A game of the room, by its index, or a new attempt of its opening */
    readonly played: (index: number, attempt: number) => Played;
}

/**
 * The seconds a claim of a timeout may come before the end of the time of its phase, on the time of the chain: the
 * clocks of the pages start once they receive the block opening the phase
 */
const CLAIM_SLACK: number = 2;

/**
 * The matches of a room. The participants take the seats themselves, the first one seated picks the settings, and the
 * match starts once every seated player is ready, enough to play: the seats are final until it is over. The players open
 * it first, by drawing its secrets together, then play it.
 *
 * A phase closes as soon as every player it waits for acted, else once its time is over: a player claims it, the first
 * claim in the chain counting, and the players it waited for missed it. A claim coming before the time of the phase, on
 * the time of the chain, is void.
 *
 * The messages apply one after the other, in the order of the chain: the game applies each one in `apply()`, calling
 * `onSetup()`, `onReady()`, `onTimeout()` and `onRematch()` for the ones the games share. The fields of a class are set
 * once the constructor of its parent returns: everything the session needs to start comes through its config, and it
 * calls the hooks of the game only once built (in a computed, in the queue of the messages or in a method). The hooks
 * are methods, never arrow functions in fields, which would not exist yet.
 */
export abstract class MatchSession<
    Types extends MatchTypes,
    Payloads extends MatchPayloads<Types>,
    Rules extends MatchRules,
    Game extends MatchGameState,
    Setup,
    Played extends PlayedMatch<Game, Setup, unknown>,
> {
    public readonly rules: Rules = this.config.rules;

    private readonly _played = signal<Played>(this.config.played(0, 0));
    /** The game in progress, else the latest */
    public readonly played: Signal<Played> = this._played.asReadonly();
    private readonly _pastGames = signal<ReadonlyArray<Readonly<Played>>>([]);
    /** The games over before the one in progress, the first one first */
    public readonly pastGames: Signal<ReadonlyArray<Readonly<Played>>> = this._pastGames.asReadonly();
    /** The game, once its opening is over */
    public readonly game: Signal<Game | null> = computed((): Game | null => this._played().game());

    protected readonly _sending = signal<boolean>(false);
    /** A move of the local player waits for the chain: it acts once only, a second click sending nothing */
    public readonly sending: Signal<boolean> = this._sending.asReadonly();

    /** Every seated player was ready: the players are final until the game is over */
    public readonly started: Signal<boolean> = computed((): boolean => this._played().players().length > 0);
    public readonly over: Signal<boolean> = computed((): boolean => this._played().result() !== null);
    /** The seats are open until the game starts, and once it is over */
    public readonly seatsOpen: Signal<boolean> = computed((): boolean => !this.started() || this.over());

    public readonly tableSeats = new TableSeats(this.room, {
        count: this.rules.seats,
        types: { seat: this.config.types.seat, unseat: this.config.types.unseat },
        open: (): boolean => this.seatsOpen(),
        sending: this.sending,
    });
    /** The settings the first player seated picks, and the players ready: the last one starts the game */
    public readonly matchStart = new MatchStart<Setup>({
        localName: this.room.localPlayer.name,
        defaultSetup: this.config.defaultSetup,
        open: (): boolean => !this.started(),
        enough: (): boolean => this.enough(),
        awayPlayers: (): ReadonlyArray<string> => this.awayPlayers(),
        transmitReady: (message: ReadyMessage): void => this.readyRoom.transmitMessage(this.config.types.ready, message),
    });
    /** The seated players not connected: the seats are the players of the game while it is played */
    public readonly awayPlayers: Signal<ReadonlyArray<string>> = this.tableSeats.awayPlayers;
    /** The players of the game, the seated ones in the order of their seats until it starts */
    public readonly players: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => this.started()
        ? this._played().players()
        : this.tableSeats.taken().map((player: Readonly<SeatedPlayer>) => player.name));
    /** The index of the local player among the players, none for a spectator */
    public readonly myIndex: Signal<number | null> = computed((): number | null => this.indexOf(this.room.localPlayer.name));

    /** The players the game waits for: to open the game, then to act in each phase */
    public readonly awaited: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => {
        const game: Game | null = this.game();
        if (game === null) {
            return this._played().openingWaitingFor();
        }
        return game.awaited().map((player: number) => this.players()[player]);
    });
    /** The players the game waits for who are away */
    public readonly awaitedAway: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => {
        const away: ReadonlyArray<string> = this.awayPlayers();
        return this.awaited().filter((name: string) => away.includes(name));
    });
    /** The phases of the game: a claim of a timeout names it, a move closing the phase meanwhile voids it */
    public readonly step: Signal<number> = computed((): number => {
        const game: Game | null = this.game();
        return game === null ? this._played().openingStep() : this._played().openingSteps + game.step();
    });
    /** The seconds of the phase in progress */
    public readonly phaseTime: Signal<number> = computed((): number => this.game()?.phaseTime() ?? this.openingTime());

    private readonly _voidedClaims = signal<number>(0);
    /** The claims of the local player voided as too early: its clock waits again */
    public readonly voidedClaims: Signal<number> = this._voidedClaims.asReadonly();
    // The session applied a live message: it caught up with the history of the room
    protected live: boolean = false;
    private readonly _caughtUp = new Subject<void>();
    /** Emits once, right before the first live message applies: the table shows the history at once */
    public readonly caughtUp: Observable<void> = this._caughtUp.asObservable();

    /** The time of the chain the message in progress comes at, in milliseconds */
    protected now: number = 0;
    /** The time of the chain the phase in progress opened at */
    protected openedAt: number = 0;
    private readonly subscription: Subscription;
    /** The types of the messages which are no move of the player */
    private readonly moveless: ReadonlySet<string | undefined>;
    /** The messages apply one after the other, in the order of the chain: a reveal checks its commitment first */
    private queue: Promise<void> = Promise.resolve();
    private pending: number = 0;

    // The room, as it sends each message the games share
    private readonly readyRoom: Room<Record<Types['ready'], ReadyMessage>> = this.room;
    private readonly timeoutRoom: Room<Record<Types['timeout'], TimeoutMessage>> = this.room;
    private readonly rematchRoom: Room<Record<Types['rematch'], RematchMessage>> = this.room;

    protected constructor(protected readonly room: Room<Payloads>, protected readonly config: MatchSessionConfig<Types, Payloads, Rules, Setup, Played>) {
        // What the players tell of the seats and of the start, or their pages by themselves, leaves their moves on their way
        const { seat, setup, ready }: Types = config.types;
        this.moveless = new Set([seat, setup, ready, ...(config.automatic ?? [])]);
        this.subscription = merge(...config.messages.map((type: keyof Payloads & string) => room.messenger(type)))
            .subscribe((message: AppMessagesOf<Payloads>) => {
                this.pending++;
                const history: boolean = room.isHistory(message);
                this.queue = this.queue.then(async () => {
                    if (!history && !this.live) {
                        this.live = true;
                        this._caughtUp.next();
                    }
                    const step: string = this.stepKey();
                    // The move of the local player is in the chain: it may act again
                    if (message.from === room.localPlayer.name && !this.isAutomatic(message)) {
                        this._sending.set(false);
                    }
                    this.now = room.sequencedAt(message) ?? 0;
                    await logHandlingFailure(message, this.handle(message));
                    this.matchStart.follow(this.tableSeats.seats());
                    if (this.stepKey() !== step) {
                        this.openedAt = this.now;
                    }
                    // Once the messages received are applied, as a reloaded page catching up: the page acts on the chain
                    if (--this.pending === 0) {
                        await this.act();
                    }
                });
            });
    }

    public destroy(): void {
        this.subscription.unsubscribe();
    }

    public takeSeat(seat: number): void {
        this.tableSeats.takeSeat(seat);
    }

    public leaveSeat(): void {
        this.tableSeats.leaveSeat();
    }

    /** A seated player frees the seat of another one, away */
    public unseat(seat: number): void {
        this._sending.set(true);
        this.tableSeats.unseat(seat);
    }

    /**
     * The time of the phase is over: the players it waits for missed it. The claim names the step of the phase: a claim of
     * a phase closed meanwhile is void
     */
    public claimTimeout(): void {
        this._sending.set(true);
        this.timeoutRoom.transmitMessage(this.config.types.timeout, { ...this.round(), step: this.step() });
    }

    /** A player of the game over starts a new one */
    public rematch(): void {
        this._sending.set(true);
        this.rematchRoom.transmitMessage(this.config.types.rematch, { game: this._pastGames().length + 1 });
    }

    /** Applies a message of the chain: the game calls the handlers of the session for the messages the games share */
    protected abstract apply(message: AppMessagesOf<Payloads>): Promise<void>;

    /** A message of the local player its page sent by itself, or beside its moves: a move sent before it is still on its way */
    protected isAutomatic(message: AppMessagesOf<Payloads>): boolean {
        return this.moveless.has(message.type);
    }

    /** A message comes, before it applies: a game played in real time closes what is over at the time of the chain, `now` */
    protected elapse(): void {
        // Most games close their phases on a claim only
    }

    /** The seated players are enough to start the game */
    protected abstract enough(): boolean;

    /** The seconds of the step of the opening in progress */
    protected abstract openingTime(): number;

    /** What the local player owes the chain once the messages received are applied: a page reloaded acts from its tab */
    protected abstract act(): Promise<void>;

    /** The time of a phase of the game is over, before the game closes it */
    protected abstract onPhaseLate(game: Game): void;

    /** The opening in progress is given up, for a new attempt */
    protected abstract onReopened(): void;

    /** The table is cleared for a new game */
    protected abstract onCleared(): void;

    /** The game starts with the seated players and its settings: its opening begins */
    protected openPlayed(seated: ReadonlyArray<Readonly<SeatedPlayer>>, setup: Readonly<Setup>): void {
        this._played().open(seated, setup);
    }

    protected round(): GameRound {
        return { game: this._played().index, attempt: this._played().attempt };
    }

    protected isRound(payload: GameRound): boolean {
        return payload.game === this._played().index && payload.attempt === this._played().attempt;
    }

    protected indexOf(name: string): number | null {
        const index: number = this.players().indexOf(name);
        return index === -1 ? null : index;
    }

    /**
     * The first player seated picks the settings: ones the rules do not offer are reported
     *
     * @param setup undefined when the rules do not offer it
     */
    protected onSetup(message: AppMessage, setup: Readonly<Setup> | undefined): void {
        this.matchStart.onSetup(message.from, setup);
        if (setup === undefined) {
            this.room.reportCheat(message, CheatReason.INVALID_MESSAGE);
        }
    }

    /** A player is ready, or withdraws: once every seated player is, enough to play, the game starts on every page */
    protected onReady(message: AppMessage<Types['ready'], ReadyMessage>): void {
        if (this.matchStart.onReady(message.from, message.payload)) {
            this.openPlayed(this.tableSeats.taken(), this.matchStart.setup());
        }
    }

    /**
     * A player of the game tells the time of the phase is over, the first claim in the chain counting: a claim naming a
     * step past, or coming before the time of the phase on the time of the chain, is void. The opening over, its late
     * players lose their seats and the seats open again, for a new attempt; else they missed the phase
     */
    protected onTimeout(message: AppMessage<Types['timeout'], TimeoutMessage>): void {
        // A room without the time of a chain can not tell a claim too early
        const at: number | undefined = this.room.sequencedAt(message);

        if (this.indexOf(message.from) === null || !this.started() || !this.isRound(message.payload) || message.payload.step !== this.step()
            || this.awaited().length === 0) {
            return;
        }
        if (at !== undefined && at - this.openedAt < (this.phaseTime() - CLAIM_SLACK) * 1000) {
            if (message.from === this.room.localPlayer.name) {
                this._voidedClaims.update((count: number) => count + 1);
            }
            return;
        }

        const game: Game | null = this.game();
        if (game !== null) {
            this.onPhaseLate(game);
            game.close();
            return;
        }

        this.reopen(this.awaited());
    }

    /** The opening starts again, for a new attempt, without some players: they lose their seats, the seats open again */
    protected reopen(without: ReadonlyArray<string>): void {
        this.onReopened();
        without.forEach((name: string) => this.tableSeats.free(this.tableSeats.seatOf(name) as number));
        this._played.set(this.config.played(this._played().index, this._played().attempt + 1));
    }

    /**
     * A seated player starts a new game once the former one is over, its seats open: the first request starts it, the
     * others name a game started already. The new game starts from the settings of the former one
     */
    protected onRematch(from: string, game: number): void {
        if (this.tableSeats.seatOf(from) === null || !this.over() || game !== this._pastGames().length + 1) {
            return;
        }

        this._pastGames.update((games: ReadonlyArray<Readonly<Played>>) => [...games, this._played()]);
        this._played.set(this.config.played(game, 0));
        this.onCleared();
    }

    /**
     * The time of the message counts before what it tells: a phase it opens lasts from it, or the message, a claim naming
     * that phase, would count the time of the one before
     */
    private async handle(message: AppMessagesOf<Payloads>): Promise<void> {
        const step: string = this.stepKey();
        this.elapse();
        if (this.stepKey() !== step) {
            this.openedAt = this.now;
        }
        await this.apply(message);
    }

    private stepKey(): string {
        return `${ this._played().index }:${ this._played().attempt }:${ this.started() }:${ this.step() }`;
    }
}
