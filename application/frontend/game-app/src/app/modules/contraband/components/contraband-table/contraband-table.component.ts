import {
    afterRenderEffect, Component, computed, effect, ElementRef, inject, InjectionToken, input, linkedSignal, OnDestroy, signal, Signal, untracked, viewChild, WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FieldTree, form, max, min, required, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { canRematchOf, pastResultsOf, watchMatch } from '@app/modules/commit-reveal/helpers/commit-reveal-table.helper';
import { phaseClock, PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { SECONDS_PER_MINUTE, setupTimeOptions, signed } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { ChoiceFieldComponent, ChoiceOption } from '@app/modules/form/choice-field/choice-field.component';
import { touchedError } from '@app/modules/form/field-error';
import { StakeFieldComponent } from '@app/modules/form/stake-field/stake-field.component';
import { ChipFlight, ChipFlightsComponent } from '@app/modules/game-table/components/chip-flights/chip-flights.component';
import { middle, TablePoint } from '@app/modules/game-table/helpers/table-point.helper';
import { PrivateConversation } from '@app/modules/private-conversations/classes/private-conversation';
import { PrivateConversations } from '@app/modules/private-conversations/classes/private-conversations';
import { PrivatePayloads } from '@app/modules/private-conversations/classes/private-messages';
import { PastResult } from '@app/modules/room-layout/room-history/past-result';
import { SteadyHeightDirective } from '@app/modules/room-layout/steady-height.directive';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { map, switchMap } from 'rxjs';
import { ContrabandPayloads } from '../../classes/game-sessions/contraband-messages';
import { ContrabandSession, ContrabandSessionOptions } from '../../classes/game-sessions/contraband-session';
import { ContrabandEvent, ContrabandEventKind, ContrabandGameState, ContrabandPhase } from '../../classes/rules/contraband-game-state';
import { Call, CallKind, ContrabandVariant, Team, teamOf, trunkLimit } from '../../classes/rules/contraband-rules';
import { Crossing } from '../../classes/rules/schedule';
import { ContrabandResult, ContrabandStanding } from '../../classes/rules/standings';
import { CrossingEvent, eventText, lastSettled, SettledEvent, trunkText } from '../../helpers/contraband-texts.helper';
import { HeardContrabandTable, RevealTimes, tableSounds, TimedSound } from '../../helpers/table-sound.helper';
import { ContrabandMoneyComponent } from '../contraband-money/contraband-money.component';
import { ContrabandSeatComponent, CustomsRole } from '../contraband-seat/contraband-seat.component';
import { Bar, ContrabandTrunkComponent, TRUNK_REVEAL, TrunkReveal } from '../contraband-trunk/contraband-trunk.component';

/** The options of the session of the table: the rules of the game, lighter ones for the specs */
export const CONTRABAND_SESSION_OPTIONS = new InjectionToken<ContrabandSessionOptions>('CONTRABAND_SESSION_OPTIONS', { factory: (): ContrabandSessionOptions => ({}) });

/** The amounts a click types in the field of the trunk, or of the doubt, in millions */
const QUICK_AMOUNTS: ReadonlyArray<number> = [25, 50, 75, 100];
/** An indemnity takes off after the money of the trunk, both reaching the smuggler, in milliseconds */
const INDEMNITY_DELAY: number = 160;

/** A seat of the table, as it shows */
interface SeatView {
    readonly seat: number;
    readonly name: string | null;
    readonly awaited: boolean;
    readonly absent: boolean;
    readonly role: CustomsRole | null;
    readonly atm: number | null;
    readonly account: number | null;
    readonly balance: number | null;
}

/** The seats of a country, as they show */
interface TeamView {
    readonly team: Team;
    /** The money left in the ATMs of its players, none out of a match */
    readonly atms: number | null;
    readonly seats: ReadonlyArray<Readonly<SeatView>>;
}

/** A line of the standings, once the match is over */
interface StandingView {
    readonly name: string;
    readonly team: Team;
    readonly smuggled: number;
    readonly seized: number;
    readonly indemnities: TranslatableText;
    readonly share: number;
    readonly balance: TranslatableText;
}

/** A player of the game, at the customs */
interface PostView {
    readonly team: Team;
    readonly role: CustomsRole;
    readonly name: string;
    /** What the trunk revealed gave it, or took from it, once open */
    readonly gain: TranslatableText | null;
}

/** The trunk on the cloth */
interface TrunkView {
    /** The game it crosses in: another trunk for each one */
    readonly crossing: number;
    readonly text: TranslatableText;
    readonly open: boolean;
    /** It is being revealed */
    readonly opening: boolean;
    /** The money it holds, in banknotes */
    readonly amount: number;
    /** The bar it holds instead, in the Gold Rush */
    readonly bar: Bar | null;
}

/** The call of the inspector, stamped on the trunk */
interface StampView {
    readonly call: TranslatableText;
    readonly amount: TranslatableText | null;
}

/** The result of the match, for the local player */
interface WinnersView {
    readonly text: TranslatableText;
    readonly tone: 'win' | 'loss' | 'draw';
}

/** The customs of the game, on the cloth */
interface CustomsView {
    readonly info: Readonly<{ crossing: TranslatableText; variant: TranslatableText }>;
    /** The players of the game, the one of the other country first: none once the match is over */
    readonly posts: ReadonlyArray<Readonly<PostView>>;
    readonly trunk: Readonly<TrunkView>;
    readonly stamp: Readonly<StampView> | null;
    /** The most the trunk holds, in the classic variant, until it is revealed */
    readonly limit: number | null;
    /** The trunk the local player sealed, until it is revealed */
    readonly sealed: TranslatableText | null;
    readonly winners: Readonly<WinnersView> | null;
}

/** What the table shows of the match: the game as it is, or the one whose trunk is being revealed */
interface TableView {
    readonly customs: Readonly<CustomsView> | null;
    /** What the table waits for */
    readonly status: TranslatableText;
    readonly teams: ReadonlyArray<Readonly<TeamView>>;
    /** The games over of the match, packed late or settled */
    readonly crossings: ReadonlyArray<Readonly<CrossingEvent>>;
    readonly standings: ReadonlyArray<Readonly<StandingView>>;
}

/** A trunk revealed holding the table: the money moves once it is open, the next game starts once it was read */
interface Reveal {
    readonly game: ContrabandGameState;
    readonly event: Readonly<SettledEvent>;
    /** The table before the trunk was settled */
    readonly before: Readonly<TableView>;
    readonly opened: boolean;
}

/** The moves of a match the table showed, and what it showed then */
interface PlayedMoves {
    readonly game: ContrabandGameState | null;
    readonly events: number;
    readonly view: Readonly<TableView>;
}

/** The moves a render shows for the first time, applied live: the table plays them */
interface MovesShown {
    readonly game: ContrabandGameState | null;
    readonly events: number;
    /** The last trunk settled the table did not play yet */
    readonly settled: Readonly<SettledEvent> | undefined;
    /** The table before it */
    readonly before: Readonly<TableView>;
}

/**
 * The table of the Contraband: the customs on the cloth, with the players of the game, its trunk, the actions of the local
 * player and the last game over, between the seats of both countries, the one of the local player on the right, below on a
 * narrow page; the standings at the end. A trunk revealed holds the table while it opens, then while it is read. Before
 * the match, the player starting it picks its variant, the time of the customs and the games. The table holds the private
 * conversations of the room, the match declaring its own
 */
@Component({
    selector: 'app-contraband-table',
    templateUrl: './contraband-table.component.html',
    styleUrl: './contraband-table.component.scss',
    imports: [
        ChipFlightsComponent, ChoiceFieldComponent, ContrabandMoneyComponent, ContrabandSeatComponent, ContrabandTrunkComponent, MatButtonModule, StakeFieldComponent, SteadyHeightDirective,
        TranslocoDirective, TranslocoPipe,
    ],
    // The panel of the room narrows the table, not the window: the table lays itself out by its own width
    host: { class: '@container block max-w-[1100px] mx-auto px-4' },
})
export class ContrabandTableComponent implements OnDestroy {
    public readonly room = input.required<Room<ContrabandPayloads & PrivatePayloads>>();
    private readonly options: ContrabandSessionOptions = inject(CONTRABAND_SESSION_OPTIONS);
    private readonly soundService: SoundService = inject(SoundService);
    private readonly pageVisibility: PageVisibilityService = inject(PageVisibilityService);
    private readonly reducedMotion: ReducedMotionService = inject(ReducedMotionService);
    private readonly trunkReveal: Readonly<TrunkReveal> = inject(TRUNK_REVEAL);

    protected readonly session: Signal<ContrabandSession> = computed((): ContrabandSession => {
        const room: Room<ContrabandPayloads> = this.room();

        // The session state is made of signals, it must not become a dependency: only a new room recreates the session
        return untracked(() => new ContrabandSession(room, this.options));
    });
    /** The private conversations of the room, for its life: the page offers them in the panel of the room */
    public readonly conversations: Signal<PrivateConversations> = computed((): PrivateConversations => {
        const room: Room<PrivatePayloads> = this.room();
        return untracked(() => new PrivateConversations(room));
    });
    /** The local player plays the match, not over: leaving the page asks to confirm */
    private readonly inMatch: Signal<boolean> = watchMatch(this.session);

    protected readonly game: Signal<ContrabandGameState | null> = computed((): ContrabandGameState | null => this.session().game());
    protected readonly variants = ContrabandVariant;
    protected readonly countries = Team;
    protected readonly roles = CustomsRole;
    protected readonly bars = Bar;
    protected readonly variant: Signal<ContrabandVariant | undefined> = computed((): ContrabandVariant | undefined => this.game()?.variant);

    /** The variant, the time of the customs and the games the local player picks before starting the match */
    private readonly setupModel: WritableSignal<Readonly<{ variant: string; customsTime: string; games: string }>> = linkedSignal({
        source: this.session,
        computation: (session: ContrabandSession) => ({
            variant: ContrabandVariant.CLASSIC, customsTime: String(session.rules.defaultCustomsTime), games: String(session.rules.defaultGames),
        }),
    });
    protected readonly setupForm = form(this.setupModel, { name: 'contraband-setup' });
    protected readonly variantOptions: ReadonlyArray<Readonly<ChoiceOption>> = [
        { value: ContrabandVariant.CLASSIC, label: { key: this.key(marker('table.start.classic', undefined, 'contraband')) } },
        { value: ContrabandVariant.GOLD_RUSH, label: { key: this.key(marker('table.start.goldRush', undefined, 'contraband')) } },
    ];
    protected readonly customsTimes: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        setupTimeOptions(this.session().rules.customsTimes));
    protected readonly gameCounts: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        this.session().rules.gameCounts.map((count: number): ChoiceOption => ({
            value: String(count),
            label: { key: this.key(marker('table.start.gameCount', undefined, 'contraband')), params: { count } },
        })));

    /** The money of the trunk the smuggler types, none for each game: the amount is null while the field is empty */
    private readonly packModel: WritableSignal<Readonly<{ amount: number | null }>> = linkedSignal({ source: () => this.clock.roundKey(), computation: () => ({ amount: 0 }) });
    protected readonly packForm = form(this.packModel, (path) => {
        required(path.amount, { message: this.key(marker('table.pack.required', undefined, 'contraband')) });
        min(path.amount, 0, { message: this.key(marker('table.pack.min', undefined, 'contraband')) });
        max(path.amount, () => this.trunkMax(), { message: this.key(marker('table.pack.max', undefined, 'contraband')) });
        validate(path.amount, ({ value }) => Number.isInteger(value())
            ? undefined
            : { kind: 'integer', message: this.key(marker('table.pack.integer', undefined, 'contraband')) });
    }, { name: 'contraband-trunk' });
    /** The amount the inspector doubts, empty for each game */
    private readonly doubtModel: WritableSignal<Readonly<{ amount: number | null }>> = linkedSignal({ source: () => this.clock.roundKey(), computation: () => ({ amount: null }) });
    protected readonly doubtForm = form(this.doubtModel, (path) => {
        required(path.amount, { message: this.key(marker('table.doubt.required', undefined, 'contraband')) });
        min(path.amount, 1, { message: this.key(marker('table.doubt.min', undefined, 'contraband')) });
        max(path.amount, () => this.session().rules.maxDoubt, { message: this.key(marker('table.doubt.max', undefined, 'contraband')) });
        validate(path.amount, ({ value }) => Number.isInteger(value())
            ? undefined
            : { kind: 'integer', message: this.key(marker('table.doubt.integer', undefined, 'contraband')) });
    }, { name: 'contraband-doubt' });

    /** The most the trunk of the game holds, read during a match only: the money left in the ATM of its smuggler, up to the most a trunk holds */
    protected readonly trunkMax: Signal<number> = computed((): number => {
        const game: ContrabandGameState = this.game() as ContrabandGameState;
        return trunkLimit(game.rules, game.atms()[game.smuggler()]);
    });
    /** The local player, packing, has no gold bar left */
    protected readonly noGold: Signal<boolean> = computed((): boolean => (this.session().myAtm() as number) < this.session().rules.goldBar);
    protected readonly quickAmounts: ReadonlyArray<number> = QUICK_AMOUNTS;
    /** The money typed, in the trunk of the local player: none while its field is refused */
    protected readonly typed: Signal<number> = computed((): number => this.packForm().valid() ? this.packModel().amount as number : 0);
    /** What the call of the local player would cost: the amount doubted, once valid, or a check */
    protected readonly callHint: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const hint: string = this.key(marker('table.call.hint', undefined, 'contraband'));
        const { goldBar } = this.session().rules;

        if (this.game()?.variant === ContrabandVariant.GOLD_RUSH) {
            return { key: hint, params: { kind: 'check', amount: goldBar, indemnity: goldBar } };
        }
        if (this.doubtForm().invalid()) {
            return null;
        }
        const amount: number = this.doubtModel().amount as number;
        // A doubt of all the trunk may hold only misses an empty one
        return { key: hint, params: { kind: amount >= this.trunkMax() ? 'all' : 'part', amount, indemnity: amount / 2 } };
    });

    /** The game over last, kept while the next one is played: no pause parts two games */
    protected readonly lastCrossing: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const last: Readonly<CrossingEvent> | undefined = this.view().crossings.at(-1);
        return last === undefined ? null : eventText(last, this.session().players());
    });
    /** The games over of the match, packed late or settled */
    private readonly crossings: Signal<ReadonlyArray<Readonly<CrossingEvent>>> = computed((): ReadonlyArray<Readonly<CrossingEvent>> =>
        (this.game()?.events() ?? []).filter((event: Readonly<ContrabandEvent>): event is Readonly<CrossingEvent> =>
            event.kind === ContrabandEventKind.PACK_LATE || event.kind === ContrabandEventKind.SETTLED));
    /** The customs of the game in progress, or of the last one once the match is over */
    private readonly customs: Signal<Readonly<CustomsView> | null> = computed((): Readonly<CustomsView> | null => {
        const game: ContrabandGameState | null = this.game();

        if (game === null) {
            return null;
        }
        const over: boolean = game.phase() === ContrabandPhase.OVER;
        const last: Readonly<CrossingEvent> | undefined = this.crossings().at(-1);
        // The trunk of the last game keeps its stamp once the match is over
        const call: Readonly<Call> | null = over && last?.kind === ContrabandEventKind.SETTLED ? last.call : game.inspectorCall();
        return {
            info: this.infoOf(game, game.crossing()),
            posts: over ? [] : this.postsOf(game, game.schedule[game.crossing()], null),
            trunk: this.trunkOf(game),
            stamp: call === null ? null : this.stampOf(call),
            limit: over || game.variant === ContrabandVariant.GOLD_RUSH ? null : this.trunkMax(),
            sealed: this.sealed(),
            winners: this.winners(),
        };
    });

    /** The trunk the local player sealed, until it is revealed */
    private readonly sealed: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const amount: number | null = this.session().myTrunk();

        if (amount === null) {
            return null;
        }
        if (this.game()?.variant === ContrabandVariant.GOLD_RUSH) {
            return amount > 0 ? { key: this.key(marker('table.sealed.gold', undefined, 'contraband')) } : { key: this.key(marker('table.sealed.iron', undefined, 'contraband')) };
        }
        return { key: this.key(marker('table.sealed.amount', undefined, 'contraband')), params: { amount } };
    });

    /** The standings, once the match is over, in the order of the seats */
    private readonly standings: Signal<ReadonlyArray<Readonly<StandingView>>> = computed((): ReadonlyArray<Readonly<StandingView>> => {
        const result: ContrabandResult | null = this.session().played().result();
        const names: ReadonlyArray<string> = this.session().players();
        return (result?.standings ?? []).map((standing: Readonly<ContrabandStanding>): StandingView => ({
            name: names[standing.player],
            team: standing.team,
            smuggled: standing.smuggled,
            seized: standing.seized,
            indemnities: { key: this.key(marker('table.standings.signed', undefined, 'contraband')), params: signed(standing.indemnities) },
            share: standing.share,
            balance: { key: this.key(marker('table.standings.signed', undefined, 'contraband')), params: signed(standing.balance) },
        }));
    });
    /** The country winning, once the match is over: a loss for the players of the other one only */
    private readonly winners: Signal<Readonly<WinnersView> | null> = computed((): Readonly<WinnersView> | null => {
        const result: ContrabandResult | null = this.session().played().result();
        const mine: Team | null = this.session().myTeam();

        if (result === null) {
            return null;
        }
        if (result.winner === null) {
            return { text: this.resultText(result), tone: 'draw' };
        }
        return { text: this.resultText(result), tone: mine === null || mine === result.winner ? 'win' : 'loss' };
    });

    /** A seated player starts a new match once the former one is over */
    private readonly mayRematch: Signal<boolean> = canRematchOf(this.session);
    protected readonly canRematch: Signal<boolean> = computed((): boolean => this.mayRematch() && !this.busy());
    protected readonly canPack: Signal<boolean> = computed((): boolean => this.session().canPack() && !this.busy());
    protected readonly canCall: Signal<boolean> = computed((): boolean => this.session().canCall() && !this.busy());
    /** The local player plays the match: the cloth keeps the place of its actions */
    protected readonly playing: Signal<boolean> = computed((): boolean => this.session().myIndex() !== null);

    /** The local player is a player the game waits for */
    protected readonly myTurn: Signal<boolean> = computed((): boolean => this.session().canPack() || this.session().canCall());
    /** The clock of the phase, for the players it waits for: the page claims its time once over */
    protected readonly clock: PhaseClock = phaseClock(this.session, { extendingAway: (session: ContrabandSession) => session.extendingAway() });

    /** What the table waits for */
    private readonly status: Signal<TranslatableText> = computed((): TranslatableText => {
        const session: ContrabandSession = this.session();
        const game: ContrabandGameState | null = this.game();

        if (!session.started()) {
            return this.startStatus();
        }
        if (game === null) {
            return { key: this.key(marker('table.status.drawing', undefined, 'contraband')), params: { names: session.awaited().join(', ') } };
        }
        if (session.over()) {
            return { key: this.key(marker('table.status.over', undefined, 'contraband')) };
        }
        if (this.myTurn() && this.clock.low()) {
            return { key: this.key(marker('table.status.hurry', undefined, 'contraband')) };
        }
        // The local player to act reads its own prompt
        if (this.clock.waitingAway() && !this.myTurn()) {
            return { key: this.key(marker('table.status.away', undefined, 'contraband')), params: { names: session.awaitedAway().join(', ') } };
        }
        return this.phaseStatus(game);
    });

    /** The match as it is */
    private readonly liveView: Signal<Readonly<TableView>> = computed((): Readonly<TableView> => {
        const game: ContrabandGameState | null = this.game();
        return {
            customs: this.customs(),
            status: this.status(),
            teams: this.teamViews(game === null || game.phase() === ContrabandPhase.OVER ? null : game.schedule[game.crossing()]),
            crossings: this.crossings(),
            standings: this.standings(),
        };
    });

    /** The trunk revealed holding the table: a new match, or another room, lets it go */
    private readonly _reveal = signal<Readonly<Reveal> | null>(null);
    private readonly reveal: Signal<Readonly<Reveal> | null> = computed((): Readonly<Reveal> | null => {
        const reveal: Readonly<Reveal> | null = this._reveal();
        return reveal?.game === this.game() ? reveal : null;
    });
    private readonly _played = signal<Readonly<PlayedMoves> | null>(null);
    /**
     * A trunk settled the table did not play yet: it opens once the table is rendered, the render showing it keeps the
     * table as it was, not the game settled
     */
    private readonly unplayed: Signal<boolean> = computed((): boolean => {
        const played: Readonly<PlayedMoves> | null = this._played();
        const game: ContrabandGameState | null = this.game();
        return played?.game === game && lastSettled((game?.events() ?? []).slice(played.events)) !== undefined;
    });
    /** The table holds the match back while a trunk is revealed: no form of the next game, nor its clock, nor a seat to take */
    protected readonly busy: Signal<boolean> = computed((): boolean => this.reveal() !== null || this.unplayed());
    /** What the table shows: the game of the trunk revealed until it was read, its money moved once it is open */
    protected readonly view: Signal<Readonly<TableView>> = computed((): Readonly<TableView> => {
        const reveal: Readonly<Reveal> | null = this.reveal();
        if (reveal !== null) {
            return this.revealView(reveal);
        }
        return this.unplayed() ? (this._played() as Readonly<PlayedMoves>).view : this.liveView();
    });
    /** The part of the time of the phase left, from 1 to 0, read with the clock shown only */
    protected readonly timeLeft: Signal<number> = computed((): number => Math.min(1, (this.clock.left() as number) / this.session().phaseTime()));

    /** The games of the match over, the latest first */
    public readonly history: Signal<ReadonlyArray<TranslatableText>> = computed((): ReadonlyArray<TranslatableText> => {
        const names: ReadonlyArray<string> = this.session().players();
        return [...this.view().crossings].reverse().map((event: Readonly<CrossingEvent>) => eventText(event, names));
    });

    /** The result of each match over before the one in progress, by its number in the room, the latest first */
    public readonly pastResults: Signal<ReadonlyArray<Readonly<PastResult>>> = pastResultsOf(this.session, this.key(marker('table.match', undefined, 'contraband')),
        (result: ContrabandResult): TranslatableText => this.resultText(result));

    /** The session caught up with the history of the room: the table hears the changes from there, and flies their money */
    private liveSession: ContrabandSession | null = null;
    private heard: Readonly<{ session: ContrabandSession; game: ContrabandGameState | null; table: Readonly<HeardContrabandTable> }> | null = null;
    /** The moves last shown, with their session, their game, and the table shown */
    private shown: Readonly<{ session: ContrabandSession; game: ContrabandGameState | null; events: number; view: Readonly<TableView> }> | null = null;
    private readonly heardTable: Signal<Readonly<HeardContrabandTable>> = computed((): Readonly<HeardContrabandTable> => {
        const session: ContrabandSession = this.session();
        return {
            seatsTaken: session.tableSeats.seatsTaken(),
            events: this.game()?.events() ?? [],
            result: session.played().result(),
        };
    });

    /** The places of the money on the table: the trunk, and the players of the game at the customs */
    private readonly tableView: Signal<ElementRef<HTMLElement>> = viewChild.required('tableSection');
    /** The money the trunks revealed moved, flying over the table */
    private readonly chipFlights: Signal<ChipFlightsComponent> = viewChild.required('chipFlights');

    // A session catches up with the history of the room before its first live message: the table hears the changes from there
    private readonly catchingUp = toObservable(this.session).pipe(
        switchMap((session: ContrabandSession) => session.caughtUp.pipe(map(() => session))),
        takeUntilDestroyed(),
    ).subscribe((session: ContrabandSession) => {
        this.liveSession = session;
        this.heard = { session, game: session.game(), table: this.heardTable() };
        this.shown = { session, game: session.game(), events: this.heardTable().events.length, view: this.liveView() };
    });

    // A change of the table plays its sounds on every page, a hidden one included: a new match starts from an empty one
    private readonly sounds = effect(() => {
        const session: ContrabandSession = this.session();
        const game: ContrabandGameState | null = this.game();
        const table: Readonly<HeardContrabandTable> = this.heardTable();
        const previous: typeof this.heard = this.heard;
        this.heard = { session, game, table };
        if (previous?.session !== session) {
            this.soundService.preload([SoundEffect.SEAT_TAKEN, SoundEffect.CHESS_TURN_START, SoundEffect.POKER_CARD_TURN, SoundEffect.CHIPS]);
        }
        if (this.liveSession !== session || previous?.session !== session) {
            return;
        }
        const before: Readonly<HeardContrabandTable> = previous.game === game ? previous.table : { ...previous.table, events: [], result: null };
        untracked(() => tableSounds(before, table, session.myTeam(), this.soundTimes()).forEach(({ effect: sound, delay }: TimedSound) => this.soundService.play(sound, delay)));
    });

    // Once the table shows a trunk settled live, it opens: the table holds the game until the trunk was read. A hidden page,
    // which nobody reads, shows the game settled at once. The history of the room opens nothing
    private readonly plays = afterRenderEffect({
        earlyRead: (): Readonly<MovesShown> => {
            const session: ContrabandSession = this.session();
            const game: ContrabandGameState | null = this.game();
            const events: ReadonlyArray<Readonly<ContrabandEvent>> = this.heardTable().events;
            const view: Readonly<TableView> = this.liveView();
            const previous: typeof this.shown = this.shown;
            this.shown = { session, game, events: events.length, view };

            // Several trunks settled in one render, the page frozen meanwhile: the last one opens
            return this.liveSession === session && previous?.session === session && previous.game === game
                ? { game, events: events.length, settled: lastSettled(events.slice(previous.events)), before: previous.view }
                : { game, events: events.length, settled: undefined, before: view };
        },
        write: (shown: Signal<Readonly<MovesShown>>): void => {
            const { game, events, settled, before } = shown();

            // The moves play once: the signals they write must not play them again
            untracked(() => {
                if (settled !== undefined && this.pageVisibility.visible()) {
                    this.open(game as ContrabandGameState, settled, before);
                }
                this._played.set({ game, events, view: this.liveView() });
            });
        },
    });

    // A trunk revealed opens, then is read, each for its time. The page hidden meanwhile shows the match as it is
    private readonly revealing = effect((onCleanup: (cleanup: () => void) => void) => {
        const reveal: Readonly<Reveal> | null = this.reveal();

        if (reveal === null) {
            return;
        }
        if (!this.pageVisibility.visible()) {
            this._reveal.set(null);
            return;
        }
        const timer = setTimeout(() => {
            this._reveal.set(reveal.opened ? null : { ...reveal, opened: true });
            if (!reveal.opened) {
                this.launch(reveal.event);
            }
        }, reveal.opened ? this.trunkReveal.stay : this.trunkReveal.opening);
        onCleanup(() => clearTimeout(timer));
    });

    // Each game starts with untouched forms, their values emptied by their models: a form sent, or left touched by a player
    // out of time, shows no error before the player types in its next game
    private readonly untouched = effect(() => {
        this.clock.roundKey();
        untracked(() => {
            this.packForm().reset();
            this.doubtForm().reset();
        });
    });

    // The match declares its conversations in the ones of the room, as each message applies
    private readonly declaring = effect(() => {
        const conversations: PrivateConversations = this.conversations();
        const declared: ReadonlyArray<Readonly<PrivateConversation>> = this.session().conversations();
        untracked(() => conversations.declare(declared));
    });

    public ngOnDestroy(): void {
        this.session().destroy();
        this.conversations().destroy();
    }

    protected start(): void {
        void submit(this.setupForm, {
            action: () => {
                const { variant, customsTime, games } = this.setupModel();
                return Promise.resolve(this.session().start({ variant: variant as ContrabandVariant, customsTime: Number(customsTime), games: Number(games) }));
            },
        });
    }

    /** The smuggler packs the money typed, in the classic variant */
    protected pack(): void {
        void submit(this.packForm, { action: () => this.session().pack(this.packModel().amount as number) });
    }

    /** The smuggler packs a gold bar, or an iron bar, in the Gold Rush */
    protected packBar(gold: boolean): void {
        void this.session().pack(gold ? this.session().rules.goldBar : 0);
    }

    protected pass(): void {
        this.session().call({ kind: CallKind.PASS });
    }

    protected check(): void {
        this.session().call({ kind: CallKind.CHECK });
    }

    protected doubt(): void {
        void submit(this.doubtForm, {
            action: () => Promise.resolve(this.session().call({ kind: CallKind.DOUBT, amount: this.doubtModel().amount as number })),
        });
    }

    /** An amount picked by a click, in the field of the trunk or of the doubt */
    protected pick(field: FieldTree<number | null>, amount: number): void {
        field().value.set(amount);
        field().markAsTouched();
    }

    /** The error of the form of the local player, on its line */
    protected errorOf(field: FieldTree<unknown>): TranslatableText | undefined {
        return touchedError(field);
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

    /** The trunk settled opens, holding the table, then moves its money. A page asking for no motion shows it open at once */
    private open(game: ContrabandGameState, event: Readonly<SettledEvent>, before: Readonly<TableView>): void {
        const opened: boolean = this.reducedMotion.reduced() || this.trunkReveal.opening === 0;

        if (!opened || this.trunkReveal.stay > 0) {
            this._reveal.set({ game, event, before, opened });
        }
        if (opened) {
            this.launch(event);
        }
    }

    /** When a trunk revealed is heard: at once on a page hidden, once open on a page asking for no motion */
    private soundTimes(): RevealTimes {
        if (!this.pageVisibility.visible()) {
            return { lid: 0, opened: 0, rested: 0 };
        }
        const opened: number = this.reducedMotion.reduced() ? 0 : this.trunkReveal.opening / 1000;
        return { lid: opened * 2 / 3, opened, rested: opened + this.trunkReveal.stay / 1000 };
    }

    /**
     * The table while a trunk is revealed: the game it crossed in, its call, then what it holds once open. The money, the
     * line of the game and the history wait for it, the next game and the end of the match for the trunk to be read
     */
    private revealView({ game, event, before, opened }: Readonly<Reveal>): TableView {
        // The table showed the match before a trunk of it was settled
        const customs: Readonly<CustomsView> = before.customs as CustomsView;
        const sealed: TranslatableText = { key: this.key(marker('table.trunk.sealed', undefined, 'contraband')) };
        return {
            customs: {
                info: this.infoOf(game, event.crossing),
                posts: this.postsOf(game, event, opened ? event : null),
                trunk: { ...this.revealedTrunk(event, game.variant), opening: !opened, ...(opened ? {} : { text: sealed }) },
                stamp: this.stampOf(event.call),
                limit: opened ? null : customs.limit,
                sealed: opened ? null : customs.sealed,
                winners: null,
            },
            status: { key: this.key(marker('table.status.revealing', undefined, 'contraband')) },
            teams: opened ? this.teamViews(event) : before.teams,
            crossings: opened ? this.crossings() : before.crossings,
            standings: [],
        };
    }

    /** What the match is at: the game, the variant and the time of the customs */
    private infoOf(game: ContrabandGameState, crossing: number): CustomsView['info'] {
        return {
            crossing: { key: this.key(marker('table.info.crossing', undefined, 'contraband')), params: { number: crossing + 1, games: game.setup.games } },
            variant: {
                key: this.key(marker('table.info.variant', undefined, 'contraband')),
                params: { variant: game.variant, minutes: game.setup.customsTime / SECONDS_PER_MINUTE },
            },
        };
    }

    /** The players of a game, the one of the other country first, with what the trunk revealed gave them */
    private postsOf(game: ContrabandGameState, pair: Readonly<Crossing>, revealed: Readonly<SettledEvent> | null): ReadonlyArray<Readonly<PostView>> {
        const post = (role: CustomsRole, player: number, gain: number): PostView => ({
            team: teamOf(player, game.north),
            role,
            name: this.session().players()[player],
            gain: gain === 0 ? null : { key: this.key(marker('table.seat.balance', undefined, 'contraband')), params: signed(gain) },
        });
        const { smuggled, seized, indemnity } = revealed?.movement ?? { smuggled: 0, seized: 0, indemnity: 0 };
        const smuggler: PostView = post(CustomsRole.SMUGGLER, pair.smuggler, smuggled + indemnity);
        const inspector: PostView = post(CustomsRole.INSPECTOR, pair.inspector, seized - indemnity);
        return smuggler.team === this.bottomTeam() ? [inspector, smuggler] : [smuggler, inspector];
    }

    /** The trunk of the game in progress: packed, then sealed until it is revealed; the last one once the match is over */
    private trunkOf(game: ContrabandGameState): TrunkView {
        const shut: TrunkView = {
            crossing: game.crossing(), text: { key: this.key(marker('table.trunk.sealed', undefined, 'contraband')) }, open: false, opening: false, amount: 0, bar: null,
        };
        const last: Readonly<CrossingEvent> | undefined = this.crossings().at(-1);

        switch (game.phase()) {
            case ContrabandPhase.PACKING:
                // The local player shuts it as it seals it, its commitment on its way to the chain
                return { ...shut, text: { key: this.key(marker('table.trunk.packing', undefined, 'contraband')) }, open: this.session().myTrunk() === null };
            case ContrabandPhase.OVER:
                return last?.kind === ContrabandEventKind.SETTLED
                    ? this.revealedTrunk(last, game.variant)
                    : { ...shut, text: { key: this.key(marker('table.trunk.none', undefined, 'contraband')) }, open: true };
            default:
                return shut;
        }
    }

    /** A trunk revealed, open on what it holds: one withheld stays shut */
    private revealedTrunk(event: Readonly<SettledEvent>, variant: ContrabandVariant): TrunkView {
        const { crossing, contents } = event;
        let bar: Bar | null = null;
        if (variant === ContrabandVariant.GOLD_RUSH) {
            bar = contents === 0 ? Bar.IRON : Bar.GOLD;
        }
        return { crossing, text: trunkText(event, variant), open: contents !== null, opening: false, amount: contents ?? 0, bar };
    }

    private stampOf(call: Readonly<Call>): StampView {
        switch (call.kind) {
            case CallKind.PASS:
                return { call: { key: this.key(marker('table.call.pass', undefined, 'contraband')) }, amount: null };
            case CallKind.CHECK:
                return { call: { key: this.key(marker('table.call.check', undefined, 'contraband')) }, amount: null };
            case CallKind.DOUBT:
                return {
                    call: { key: this.key(marker('table.doubt.submit', undefined, 'contraband')) },
                    amount: { key: this.key(marker('table.trunk.amount', undefined, 'contraband')), params: { amount: call.amount } },
                };
        }
    }

    /** The country at the bottom of the table, or on its right: see teamViews() */
    private bottomTeam(): Team {
        return teamOf(this.session().tableSeats.bottomSeat(), this.session().rules.teamSeats);
    }

    /**
     * The seats of each country, the one of the local player last; for a spectator, the one of the first free seat while
     * the seats are open, else the North
     *
     * @param pair the players of the game shown, none out of a game
     */
    private teamViews(pair: Readonly<Crossing> | null): ReadonlyArray<Readonly<TeamView>> {
        const bottom: Team = this.bottomTeam();
        return [bottom === Team.NORTH ? Team.SOUTH : Team.NORTH, bottom].map((team: Team) => this.teamView(team, pair));
    }

    private teamView(team: Team, pair: Readonly<Crossing> | null): TeamView {
        const session: ContrabandSession = this.session();
        const game: ContrabandGameState | null = this.game();
        const first: number = team === Team.NORTH ? 0 : session.rules.teamSeats;
        const seats: ReadonlyArray<Readonly<SeatView>> = session.tableSeats.seats().slice(first, first + session.rules.teamSeats)
            .map((name: string | null, index: number) => this.seatView(first + index, name, pair));
        // The ATMs of the players of the match in the country, wherever they sit once it is over
        const atms: ReadonlyArray<number> | undefined = game?.atms().filter((_, player: number) => teamOf(player, session.north()) === team);
        return { team, atms: atms?.reduce((total: number, atm: number) => total + atm, 0) ?? null, seats };
    }

    private seatView(seat: number, name: string | null, pair: Readonly<Crossing> | null): SeatView {
        const session: ContrabandSession = this.session();
        const game: ContrabandGameState | null = this.game();
        const player: number = name === null || game === null ? -1 : session.players().indexOf(name);
        // A player of the match over, seated in the other country for the next one, shows its money in its country only
        const playing: number | null = player === -1 || teamOf(player, session.north()) !== teamOf(seat, session.rules.teamSeats) ? null : player;

        if (playing === null) {
            return { seat, name, awaited: name !== null && session.awaited().includes(name), absent: false, role: null, atm: null, account: null, balance: null };
        }
        const playingGame: ContrabandGameState = game as ContrabandGameState;
        // The balance waits for the last trunk to be read, as the rest of the end of the match
        const result: ContrabandResult | null = pair === null ? session.played().result() : null;
        return {
            seat,
            name,
            awaited: session.awaited().includes(name as string),
            absent: playingGame.absent().includes(playing),
            role: this.roleOf(pair, playing),
            atm: playingGame.atms()[playing],
            account: playingGame.accounts()[playing],
            balance: result?.standings[playing].balance ?? null,
        };
    }

    /** The part of a player in the game shown, none once the match is over */
    private roleOf(pair: Readonly<Crossing> | null, player: number): CustomsRole | null {
        if (pair?.smuggler === player) {
            return CustomsRole.SMUGGLER;
        }
        return pair?.inspector === player ? CustomsRole.INSPECTOR : null;
    }

    private startStatus(): TranslatableText {
        const session: ContrabandSession = this.session();
        const north: number = session.north();
        const south: number = session.players().length - north;

        if (north !== south || north < session.rules.minTeam) {
            return { key: this.key(marker('table.status.seats', undefined, 'contraband')), params: { north, south, min: session.rules.minTeam } };
        }
        return session.canStart()
            ? { key: this.key(marker('table.status.start', undefined, 'contraband')) }
            : { key: this.key(marker('table.status.waitingStart', undefined, 'contraband')), params: { count: session.players().length } };
    }

    private phaseStatus(game: ContrabandGameState): TranslatableText {
        const session: ContrabandSession = this.session();
        const smuggler: string = session.smuggler() as string;
        const inspector: string = session.inspector() as string;

        switch (game.phase()) {
            case ContrabandPhase.PACKING:
                if (session.canPack()) {
                    return { key: this.key(marker('table.status.pack', undefined, 'contraband')) };
                }
                return session.myTrunk() === null
                    ? { key: this.key(marker('table.status.packing', undefined, 'contraband')), params: { name: smuggler } }
                    : { key: this.key(marker('table.status.sealing', undefined, 'contraband')) };
            case ContrabandPhase.CUSTOMS:
                return session.canCall()
                    ? { key: this.key(marker('table.status.call', undefined, 'contraband')), params: { variant: game.variant } }
                    : { key: this.key(marker('table.status.customs', undefined, 'contraband')), params: { smuggler, inspector } };
            default:
                return { key: this.key(marker('table.status.revealing', undefined, 'contraband')) };
        }
    }

    /** The country winning, by how much, or a tie */
    private resultText(result: ContrabandResult): TranslatableText {
        return result.winner === null
            ? { key: this.key(marker('table.result.tie', undefined, 'contraband')) }
            : {
                key: this.key(marker('table.result.winner', undefined, 'contraband')),
                params: { team: result.winner, amount: Math.abs(result.totals[Team.NORTH] - result.totals[Team.SOUTH]) },
            };
    }

    /**
     * The money a trunk revealed moved, flying over the cloth: smuggled to the smuggler, seized to the inspector,
     * the indemnity from the inspector to the smuggler. Heard with the reveal
     */
    private launch({ movement: { smuggled, seized, indemnity } }: Readonly<SettledEvent>): void {
        const flights: ReadonlyArray<Readonly<{ amount: number; from: string; to: string; delay: number }>> = [
            { amount: smuggled, from: 'trunk', to: CustomsRole.SMUGGLER, delay: 0 },
            { amount: seized, from: 'trunk', to: CustomsRole.INSPECTOR, delay: 0 },
            { amount: indemnity, from: CustomsRole.INSPECTOR, to: CustomsRole.SMUGGLER, delay: smuggled > 0 ? INDEMNITY_DELAY : 0 },
        ].filter(({ amount }: Readonly<{ amount: number }>) => amount > 0);
        const table: HTMLElement = this.tableView().nativeElement;
        const origin: DOMRect = table.getBoundingClientRect();
        // The table still shows the game of the trunk: its trunk and its players at the customs
        const place = (id: string): TablePoint => middle((table.querySelector(`[data-place="${ id }"]`) as Element).getBoundingClientRect(), origin);

        this.chipFlights().launch(flights.map(({ amount, from, to, delay }): ChipFlight => ({ amount, from: place(from), to: place(to), delay })));
    }

    private key(key: string): string {
        return scopedKey(TranslationScope.CONTRABAND, key);
    }
}
