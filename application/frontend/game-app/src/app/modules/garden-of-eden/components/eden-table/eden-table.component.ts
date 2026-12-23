import { Component, computed, effect, inject, InjectionToken, input, linkedSignal, OnDestroy, Signal, untracked, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { disabled, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { canRematchOf, pastResultsOf, watchMatch } from '@app/modules/commit-reveal/helpers/commit-reveal-table.helper';
import { phaseClock, PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { setupTimeOf, setupTimeOptions, signed, SignedAmount } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { ChoiceFieldComponent, ChoiceOption } from '@app/modules/form/choice-field/choice-field.component';
import { MatchSetupComponent } from '@app/modules/game-table/components/match-setup/match-setup.component';
import { startText } from '@app/modules/game-table/helpers/start-text.helper';
import { PastResult } from '@app/modules/room-layout/room-history/past-result';
import { SteadyHeightDirective } from '@app/modules/room-layout/steady-height.directive';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { OneShotSoundEffect } from '@app/services/sound/sound-files';
import { SoundService } from '@app/services/sound/sound.service';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { map, switchMap } from 'rxjs';
import { EdenPayloads } from '../../classes/game-sessions/eden-messages';
import { EdenSession, EdenSessionOptions } from '../../classes/game-sessions/eden-session';
import { AppleOutcome, CastApple, RoundGain } from '../../classes/rules/apple-count';
import { EdenEvent, EdenEventKind, EdenGameState, EdenPhase, MissedReason } from '../../classes/rules/eden-game-state';
import { Apple, EdenSetup } from '../../classes/rules/eden-rules';
import { EdenResult, EdenStanding } from '../../classes/rules/standings';
import { appleReveal, AppleReveal } from '../../helpers/apple-reveal';
import { countsOf, countText, CountedEvent, eventText, lastCounted } from '../../helpers/eden-texts.helper';
import { ParadiseMargin, paradiseMargin } from '../../helpers/paradise-margin';
import { HeardEdenTable, tableSounds } from '../../helpers/table-sound.helper';
import { EdenAppleComponent } from '../eden-apple/eden-apple.component';
import { EdenBasketComponent, FallenApple } from '../eden-basket/eden-basket.component';
import { EdenGainsComponent } from '../eden-gains/eden-gains.component';
import { EdenRoundsComponent, RoundApples } from '../eden-rounds/eden-rounds.component';
import { EdenSeatComponent } from '../eden-seat/eden-seat.component';
import { EdenTreeComponent } from '../eden-tree/eden-tree.component';

/** The options of the session of the table: the rules of the game, lighter ones for the specs */
export const EDEN_SESSION_OPTIONS = new InjectionToken<EdenSessionOptions>('EDEN_SESSION_OPTIONS', { factory: (): EdenSessionOptions => ({}) });

/** A seat of the table, as it shows */
interface SeatView {
    readonly seat: number;
    readonly name: string | null;
    readonly awaited: boolean;
    readonly sealed: boolean;
    readonly absent: boolean;
    readonly out: boolean;
    /** What its player won or lost on the round before */
    readonly gain: Readonly<SignedAmount> | null;
    /** The millions of its player, once the game started */
    readonly balance: Readonly<SignedAmount> | null;
    /** What parts it from the loss of paradise, none once out */
    readonly margin: Readonly<ParadiseMargin> | null;
    readonly standing: TranslatableText | null;
    readonly winning: boolean;
}

/** A line of the standings, once the game is over */
interface StandingView {
    readonly name: string;
    readonly place: TranslatableText;
    /** Still in paradise, or the round it lost it */
    readonly detail: TranslatableText;
    readonly balance: TranslatableText;
}

/** A line of what the game is at, by its id */
interface InfoView {
    readonly id: string;
    readonly text: TranslatableText;
}

/** A basket of the garden: the apples of a color of the last round, and what each one won or lost */
interface BasketView {
    readonly apple: Apple;
    readonly fallen: ReadonlyArray<Readonly<FallenApple>>;
    readonly gain: Readonly<SignedAmount> | null;
}

/** The apples in the tree, on the ones the vote waits for */
interface TreeView {
    readonly apples: number;
    readonly voters: number;
}

/** The result of the game, for the local player */
interface WinnersView {
    readonly text: TranslatableText;
    readonly tone: 'win' | 'loss' | 'draw';
}

/** The colors of the apples, as their baskets stand */
const COLORS: ReadonlyArray<Apple> = [Apple.GOLD, Apple.SILVER, Apple.RED];

/** What a count gave a player, or took from it */
const gainOf = (count: Readonly<CountedEvent> | null, player: number): number =>
    count?.gains.find((round: Readonly<RoundGain>) => round.player === player)?.gain ?? 0;

/** The apples of a count, by color */
const applesOf = ({ votes }: Readonly<CountedEvent>): RoundApples => {
    const of = (apple: Apple): number => votes.filter((cast: Readonly<CastApple>) => cast.apple === apple).length;
    return { [Apple.GOLD]: of(Apple.GOLD), [Apple.SILVER]: of(Apple.SILVER), [Apple.RED]: of(Apple.RED) };
};

/**
 * The table of the Garden of Eden: the rounds and their apples, then the garden, its tree bearing the apples sealed
 * over the baskets of the last round, the actions of the local player, the seats and their balances, the standings at
 * the end. The apples counted hold the table: they fall in their baskets, then the verdict is read. The game is on its
 * next round meanwhile: the table tells the one of the count, from its events. Before the game, the first player seated
 * picks the time of a vote and the starting money
 */
@Component({
    selector: 'app-eden-table',
    templateUrl: './eden-table.component.html',
    styleUrl: './eden-table.component.scss',
    imports: [
        ChoiceFieldComponent, EdenAppleComponent, EdenBasketComponent, EdenGainsComponent, EdenRoundsComponent, EdenSeatComponent, EdenTreeComponent, MatButtonModule, MatchSetupComponent,
        SteadyHeightDirective, TranslocoDirective, TranslocoPipe,
    ],
    // The panel of the room narrows the table, not the window: the table lays itself out by its own width
    host: { class: '@container block max-w-[1100px] mx-auto px-4' },
})
export class EdenTableComponent implements OnDestroy {
    public readonly room = input.required<Room<EdenPayloads>>();
    private readonly options: EdenSessionOptions = inject(EDEN_SESSION_OPTIONS);
    private readonly soundService: SoundService = inject(SoundService);

    protected readonly session: Signal<EdenSession> = computed((): EdenSession => {
        const room: Room<EdenPayloads> = this.room();

        // The session state is made of signals, it must not become a dependency: only a new room recreates the session
        return untracked(() => new EdenSession(room, this.options));
    });
    /** The local player plays the game, still in paradise: leaving the page asks to confirm */
    private readonly inMatch: Signal<boolean> = watchMatch(this.session);

    protected readonly game: Signal<EdenGameState | null> = computed((): EdenGameState | null => this.session().game());
    protected readonly apples = Apple;

    /** The apples counted, revealed one basket after the other */
    protected readonly reveal: AppleReveal = appleReveal(this.session);
    /** The table holds the game back while the apples are revealed: no form, no clock, no seat to take, no end of the game */
    protected readonly busy: Signal<boolean> = computed((): boolean => this.reveal.count() !== null);

    /** The settings of the game, as the choice fields hold them: the first player seated picks them, the others read them */
    private readonly setupModel: WritableSignal<Readonly<{ voteTime: string; startMoney: string }>> = linkedSignal(() => {
        const setup: Readonly<EdenSetup> = this.session().matchStart.shownSetup();
        return { voteTime: String(setup.voteTime), startMoney: String(setup.startMoney) };
    });
    protected readonly setupForm = form(this.setupModel, (path) => {
        disabled(path, { when: () => !this.session().matchStart.canPick() });
    }, { name: 'eden-setup' });
    protected readonly voteTimes: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        setupTimeOptions(this.session().rules.voteTimes));
    protected readonly startMoneys: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        this.session().rules.startMoneys.map((amount: number): ChoiceOption =>
            ({ value: String(amount), label: { key: this.key(marker('table.start.money', undefined, 'eden')), params: { amount } } })));

    /** The apple the local player picks, before it seals it: none for each vote */
    protected readonly picked: WritableSignal<Apple | null> = linkedSignal({ source: () => this.clock.roundKey(), computation: () => null });

    /** The seats, from the bottom one of the local player, a spectator seeing the table from the first free seat */
    protected readonly seats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => {
        const { seats, seatOrder, mySeat }: EdenSession['tableSeats'] = this.session().tableSeats;
        // The seats open as the last round is counted, which turns the table of a spectator: once it was read
        const order: ReadonlyArray<number> = this.busy() && mySeat() === null ? seats().map((_, seat: number) => seat) : seatOrder();
        return order.map((seat: number) => this.seatView(seat, seats()[seat]));
    });
    /** The other seats, then the one of the local player, below them */
    protected readonly otherSeats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => this.seats().slice(1));
    protected readonly bottomSeat: Signal<Readonly<SeatView>> = computed((): Readonly<SeatView> => this.seats()[0]);

    /** The last count told, kept while the next round is voted */
    private readonly verdict: Signal<Readonly<CountedEvent> | null> = computed((): Readonly<CountedEvent> | null =>
        this.reveal.pending() ? null : lastCounted(this.reveal.events()));
    protected readonly lastCountText: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const last: Readonly<CountedEvent> | null = this.verdict();
        return last === null ? null : countText(last, this.session().players(), this.session().rules);
    });
    /** The line of the table of gains it fell on */
    protected readonly lastOutcome: Signal<AppleOutcome | null> = computed((): AppleOutcome | null => this.verdict()?.outcome ?? null);
    /** The baskets hold the apples of the round before, the next one voted */
    protected readonly past: Signal<boolean> = computed((): boolean => this.verdict() !== null && !this.busy() && !this.session().over());
    /** The apples fallen in each basket, then what they won or lost */
    protected readonly baskets: Signal<ReadonlyArray<Readonly<BasketView>>> = computed((): ReadonlyArray<Readonly<BasketView>> => {
        const revealed: Readonly<CountedEvent> | null = this.reveal.count();
        const fallen: ReadonlyArray<number> = this.reveal.fallen();
        const last: Readonly<CountedEvent> | null = revealed ?? this.verdict();
        const names: ReadonlyArray<string> = this.session().players();
        const down: ReadonlyArray<Readonly<CastApple>> = (last?.votes ?? []).filter(({ player }: Readonly<CastApple>) => revealed === null || fallen.includes(player));

        return COLORS.map((apple: Apple): BasketView => {
            const casts: ReadonlyArray<Readonly<CastApple>> = down.filter((cast: Readonly<CastApple>) => cast.apple === apple);
            return {
                apple,
                fallen: casts.map(({ player }: Readonly<CastApple>): FallenApple => ({ player, name: names[player], lone: player === last?.lone })),
                // The apples of a color win or lose the same
                gain: this.verdict() === null || casts.length === 0 ? null : signed(gainOf(last, casts[0].player)),
            };
        });
    });
    /** The apples sealed in the tree, then the ones left in it while they are revealed: none once the game is over */
    protected readonly tree: Signal<Readonly<TreeView> | null> = computed((): Readonly<TreeView> | null => {
        const game: EdenGameState = this.game() as EdenGameState;
        const revealed: Readonly<CountedEvent> | null = this.reveal.count();

        if (revealed !== null) {
            return { apples: revealed.votes.length - this.reveal.fallen().length, voters: revealed.votes.length };
        }
        return game.phase() === EdenPhase.OVER ? null : { apples: game.committed().length, voters: game.inPlay().length };
    });

    /** The round of the count revealed, else the one of the game */
    private readonly shownRound: Signal<number> = computed((): number => this.reveal.count()?.round ?? (this.game() as EdenGameState).round());
    /** The apples of every round told, null for the next ones */
    protected readonly rounds: Signal<ReadonlyArray<RoundApples | null>> = computed((): ReadonlyArray<RoundApples | null> => {
        const counts: ReadonlyArray<Readonly<CountedEvent>> = countsOf(this.reveal.events());
        return Array.from({ length: this.session().rules.rounds }, (_, round: number): RoundApples | null =>
            round < counts.length ? applesOf(counts[round]) : null);
    });
    /** The round played, none once the game is over */
    protected readonly currentRound: Signal<number | null> = computed((): number | null => this.busy() || !this.session().over() ? this.shownRound() : null);

    /** What the game is at: the round and the players still in, the time of a vote and the starting money */
    protected readonly info: Signal<ReadonlyArray<Readonly<InfoView>>> = computed((): ReadonlyArray<Readonly<InfoView>> => {
        const game: EdenGameState | null = this.game();

        if (game === null) {
            return [];
        }
        const inPlay: number = game.outAt().filter((_, player: number) => !this.isOut(player)).length;
        return [
            {
                id: 'round',
                text: { key: this.key(marker('table.info.round', undefined, 'eden')), params: { round: this.shownRound() + 1, rounds: this.session().rules.rounds, count: inPlay } },
            },
            {
                id: 'terms',
                text: { key: this.key(marker('table.info.terms', undefined, 'eden')), params: { ...setupTimeOf(game.setup.voteTime), amount: game.setup.startMoney } },
            },
        ];
    });

    /** The end of the game, once its last count was read */
    private readonly result: Signal<EdenResult | null> = computed((): EdenResult | null => this.busy() ? null : this.session().played().result());
    /** The standings, once the game is over, by place, the players of a place in the order of the seats */
    protected readonly standings: Signal<ReadonlyArray<Readonly<StandingView>>> = computed((): ReadonlyArray<Readonly<StandingView>> => {
        const result: EdenResult | null = this.result();
        const names: ReadonlyArray<string> = this.session().players();
        return result === null ? [] : [...result.standings]
            .sort((one: Readonly<EdenStanding>, other: Readonly<EdenStanding>) => one.place - other.place)
            .map((standing: Readonly<EdenStanding>): StandingView => ({
                name: names[standing.player],
                place: this.placeText(standing),
                detail: standing.outAt === null
                    ? { key: this.key(marker('table.result.in', undefined, 'eden')) }
                    : { key: this.key(marker('table.result.out', undefined, 'eden')), params: { round: standing.outAt + 1 } },
                balance: { key: this.key(marker('table.money', undefined, 'eden')), params: signed(standing.balance) },
            }));
    });
    /** The winners, once the game is over: a loss for the other players only, a spectator seeing them win */
    protected readonly winners: Signal<Readonly<WinnersView> | null> = computed((): Readonly<WinnersView> | null => {
        const result: EdenResult | null = this.result();
        const me: number | null = this.session().myIndex();

        if (result === null) {
            return null;
        }
        const nobody: boolean = result.winners.length === 0;
        if (me === null) {
            return { text: this.winnersText(result), tone: nobody ? 'draw' : 'win' };
        }
        return { text: this.winnersText(result), tone: result.winners.includes(me) ? 'win' : 'loss' };
    });

    /** A seated player starts a new game once the former one is over */
    private readonly mayRematch: Signal<boolean> = canRematchOf(this.session);
    protected readonly canRematch: Signal<boolean> = computed((): boolean => this.mayRematch() && !this.busy());
    protected readonly canVote: Signal<boolean> = computed((): boolean => this.session().canVote() && !this.busy());
    /** The local player plays the game: the garden keeps the place of its actions */
    protected readonly playing: Signal<boolean> = computed((): boolean => this.session().myIndex() !== null);
    /** The local player lost paradise, as the table told it */
    private readonly lostParadise: Signal<boolean> = computed((): boolean => {
        const me: number | null = this.session().myIndex();
        return me !== null && this.game() !== null && this.isOut(me);
    });
    /** It follows the rest of the game: until the last round was read, which nothing tells before */
    protected readonly following: Signal<boolean> = computed((): boolean => {
        const session: EdenSession = this.session();
        const revealed: number = this.reveal.count()?.round ?? 0;
        return this.lostParadise() && (!session.over() || ((this.game() as EdenGameState).outAt()[session.myIndex() as number] as number) < revealed);
    });

    /** The clock of the phase, for the players it waits for: the page claims its time once over */
    protected readonly clock: PhaseClock = phaseClock(this.session, { extendingAway: (session: EdenSession) => session.extendingAway() });

    /** The part of the time of the phase left, from 1 to 0, read with the clock shown only */
    protected readonly timeLeft: Signal<number> = computed((): number => Math.min(1, (this.clock.left() as number) / this.session().phaseTime()));

    /** What the table waits for */
    protected readonly status: Signal<TranslatableText> = computed((): TranslatableText => {
        const session: EdenSession = this.session();
        const game: EdenGameState | null = this.game();
        const names: string = session.awaited().join(', ');

        if (!session.started()) {
            return this.startStatus();
        }
        if (game === null) {
            return { key: this.key(marker('table.status.drawing', undefined, 'eden')), params: { names } };
        }
        if (this.busy()) {
            return { key: this.key(marker('table.status.revealing', undefined, 'eden')) };
        }
        if (session.over()) {
            return { key: this.key(marker('table.status.over', undefined, 'eden')) };
        }
        if (session.canVote() && this.clock.low()) {
            return { key: this.key(marker('table.status.hurry', undefined, 'eden')) };
        }
        // The local player to vote reads its own prompt
        if (this.clock.waitingAway() && !session.canVote()) {
            return { key: this.key(marker('table.status.away', undefined, 'eden')), params: { names: session.awaitedAway().join(', ') } };
        }
        if (game.phase() === EdenPhase.REVEALING) {
            return { key: this.key(marker('table.status.revealing', undefined, 'eden')) };
        }
        if (session.canVote()) {
            return { key: this.key(marker('table.status.pick', undefined, 'eden')) };
        }
        return session.myApple() === null
            ? { key: this.key(marker('table.status.voting', undefined, 'eden')), params: { names } }
            : this.sealedStatus();
    });

    /** The moves of the game, the latest first */
    public readonly history: Signal<ReadonlyArray<TranslatableText>> = computed((): ReadonlyArray<TranslatableText> => {
        const game: EdenGameState | null = this.game();
        const names: ReadonlyArray<string> = this.session().players();
        return game === null ? [] : [...this.reveal.events()].reverse().map((event: Readonly<EdenEvent>) => eventText(event, names, this.session().rules));
    });

    /** The result of each game over before the one in progress, by its number in the room, the latest first */
    public readonly pastResults: Signal<ReadonlyArray<Readonly<PastResult>>> = pastResultsOf(this.session, this.key(marker('table.game', undefined, 'eden')),
        (result: EdenResult, players: ReadonlyArray<string>): TranslatableText => result.winners.length === 0
            ? { key: this.key(marker('table.pastNoWinner', undefined, 'eden')) }
            : {
                key: this.key(marker('table.past', undefined, 'eden')),
                params: { count: result.winners.length, winners: this.names(result.winners, players), ...signed(result.standings[result.winners[0]].balance) },
            });

    /** The session caught up with the history of the room: the table hears the changes from there */
    private liveSession: EdenSession | null = null;
    private heard: Readonly<{ session: EdenSession; game: EdenGameState | null; table: Readonly<HeardEdenTable> }> | null = null;
    private readonly heardTable: Signal<Readonly<HeardEdenTable>> = computed((): Readonly<HeardEdenTable> => {
        const session: EdenSession = this.session();
        return {
            seatsTaken: session.tableSeats.seatsTaken(),
            count: this.reveal.count(),
            fallen: this.reveal.fallen().length,
            events: this.reveal.events(),
            lostParadise: this.lostParadise(),
            result: this.result(),
        };
    });

    // A session catches up with the history of the room before its first live message: the table hears the changes from there
    private readonly catchingUp = toObservable(this.session).pipe(
        switchMap((session: EdenSession) => session.caughtUp.pipe(map(() => session))),
        takeUntilDestroyed(),
    ).subscribe((session: EdenSession) => {
        this.liveSession = session;
        this.heard = { session, game: session.game(), table: this.heardTable() };
    });

    // A change of the table plays its sounds on every page, a hidden one included: a new game starts from an empty one
    private readonly sounds = effect(() => {
        const session: EdenSession = this.session();
        const game: EdenGameState | null = this.game();
        const table: Readonly<HeardEdenTable> = this.heardTable();
        const previous: typeof this.heard = this.heard;
        this.heard = { session, game, table };
        if (previous?.session !== session) {
            this.soundService.preload([SoundEffect.SEAT_TAKEN, SoundEffect.APPLE_FALL]);
        }
        if (this.liveSession !== session || previous?.session !== session) {
            return;
        }
        const before: Readonly<HeardEdenTable> = previous.game === game ? previous.table : { ...previous.table, count: null, fallen: 0, events: [], lostParadise: false, result: null };
        untracked(() => tableSounds(before, table, session.myIndex()).forEach((sound: OneShotSoundEffect) => this.soundService.play(sound)));
    });

    public ngOnDestroy(): void {
        this.session().destroy();
    }

    /** The first player seated picked a setting: every page shows it */
    protected configure(): void {
        const { voteTime, startMoney } = this.setupModel();
        this.session().configure({ voteTime: Number(voteTime), startMoney: Number(startMoney) });
    }

    /** The local player seals the apple it picked: its button waits for one */
    protected vote(): void {
        void this.session().vote(this.picked() as Apple);
    }

    protected rematch(): void {
        this.session().rematch();
    }

    protected takeSeat(seat: number): void {
        this.session().takeSeat(seat);
    }

    protected leaveSeat(): void {
        this.session().leaveSeat();
    }

    protected release(seat: number): void {
        this.session().unseat(seat);
    }

    /** Whether a player lost paradise, as the table tells it: the count revealed puts out with its verdict */
    private isOut(player: number): boolean {
        const at: number | null = (this.game() as EdenGameState).outAt()[player];
        return at !== null && !(this.reveal.pending() && at === this.shownRound());
    }

    /** Whether a player let a phase close without acting: the count revealed forgets the ones it puts out, with its verdict */
    private isAbsent(game: EdenGameState, player: number): boolean {
        const round: number | null = this.reveal.pending() ? this.shownRound() : null;
        return game.absent().includes(player) || (round !== null && game.outAt()[player] === round && game.events().some((event: Readonly<EdenEvent>) =>
            event.kind === EdenEventKind.MISSED && event.reason === MissedReason.LATE && event.round === round && event.players.includes(player)));
    }

    private seatView(seat: number, name: string | null): SeatView {
        const session: EdenSession = this.session();
        const game: EdenGameState | null = this.game();
        const player: number = name === null || game === null ? -1 : session.players().indexOf(name);
        const awaited: boolean = name !== null && !this.busy() && session.awaited().includes(name);

        if (player === -1) {
            return { seat, name, awaited, sealed: false, absent: false, out: false, gain: null, balance: null, margin: null, standing: null, winning: false };
        }
        const playing: EdenGameState = game as EdenGameState;
        const standing: Readonly<EdenStanding> | undefined = this.result()?.standings[player];
        const out: boolean = this.isOut(player);
        const gain: number = gainOf(this.verdict(), player);
        // The balance of the game holds what the count revealed gives already
        const balance: number = playing.balances()[player] - (this.reveal.pending() ? gainOf(this.reveal.count(), player) : 0);

        return {
            seat,
            name,
            awaited,
            sealed: !this.busy() && playing.phase() === EdenPhase.VOTING && playing.committed().includes(player),
            absent: this.isAbsent(playing, player),
            out,
            gain: gain === 0 ? null : signed(gain),
            balance: signed(balance),
            margin: out ? null : paradiseMargin(balance, session.rules),
            standing: standing === undefined ? null : this.placeText(standing),
            winning: standing?.winner === true,
        };
    }

    private startStatus(): TranslatableText {
        const session: EdenSession = this.session();
        const seated: number = session.tableSeats.taken().length;

        if (seated < session.rules.minPlayers) {
            return { key: this.key(marker('table.status.seats', undefined, 'eden')), params: { count: seated, min: session.rules.minPlayers } };
        }
        return startText(session.matchStart);
    }

    /**
     * The apple of the local player sealed: the others it waits for, its own commitment still on its way to the chain not
     * told. Once every other one is sealed, the apples are revealed next
     */
    private sealedStatus(): TranslatableText {
        const others: ReadonlyArray<string> = this.session().awaited().filter((name: string) => name !== this.room().localPlayer.name);
        return others.length === 0
            ? { key: this.key(marker('table.status.revealing', undefined, 'eden')) }
            : { key: this.key(marker('table.status.sealed', undefined, 'eden')), params: { names: others.join(', ') } };
    }

    private placeText(standing: Readonly<EdenStanding>): TranslatableText {
        return standing.winner
            ? { key: this.key(marker('table.result.winner', undefined, 'eden')) }
            : { key: this.key(marker('table.result.place', undefined, 'eden')), params: { place: standing.place } };
    }

    private winnersText({ winners, standings }: Readonly<EdenResult>): TranslatableText {
        if (winners.length === 0) {
            return { key: this.key(marker('table.result.noWinner', undefined, 'eden')) };
        }
        return winners.length === standings.length
            ? { key: this.key(marker('table.result.everyone', undefined, 'eden')) }
            : { key: this.key(marker('table.result.winners', undefined, 'eden')), params: { count: winners.length, names: this.names(winners, this.session().players()) } };
    }

    private names(players: ReadonlyArray<number>, names: ReadonlyArray<string>): string {
        return players.map((player: number) => names[player]).join(', ');
    }

    private key(key: string): string {
        return scopedKey(TranslationScope.EDEN, key);
    }
}
