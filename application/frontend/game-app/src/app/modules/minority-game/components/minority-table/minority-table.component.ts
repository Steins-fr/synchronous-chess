import { Component, computed, effect, inject, InjectionToken, input, linkedSignal, OnDestroy, Signal, signal, untracked, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { canRematchOf, pastResultsOf, watchMatch } from '@app/modules/commit-reveal/helpers/commit-reveal-table.helper';
import { phaseClock, PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { setupTimeOf, setupTimeOptions } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { ChoiceFieldComponent, ChoiceOption } from '@app/modules/form/choice-field/choice-field.component';
import { noLink } from '@app/modules/form/rules/no-link.rule';
import { requiredText } from '@app/modules/form/rules/required-text.rule';
import { TextFieldComponent } from '@app/modules/form/text-field/text-field.component';
import { PastResult } from '@app/modules/room-layout/room-history/past-result';
import { SteadyHeightDirective } from '@app/modules/room-layout/steady-height.directive';
import { ChatPreferencesService } from '@app/services/chat-preferences/chat-preferences.service';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { maskOffensiveWords, OffensiveWords } from '@app/services/offensive-words/offensive-words';
import { OffensiveWordsService } from '@app/services/offensive-words/offensive-words.service';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { ReducedMotionService } from '@app/services/reduced-motion/reduced-motion.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { map, switchMap } from 'rxjs';
import { MinorityPayloads } from '../../classes/game-sessions/minority-messages';
import { MinoritySession, MinoritySessionOptions } from '../../classes/game-sessions/minority-session';
import { CastVote, MinorityEvent, MinorityGameState, MinorityPhase, RoundPoints, VoteOutcome } from '../../classes/rules/minority-game-state';
import { MinorityVariant, Vote } from '../../classes/rules/minority-rules';
import { QUESTION_MAX_LENGTH } from '../../classes/rules/question';
import { MinorityResult, MinorityStanding } from '../../classes/rules/standings';
import { countText, CountedEvent, eventText, lastCounted, Mask } from '../../helpers/minority-texts.helper';
import { DelayedSound, HeardMinorityTable, tableSounds } from '../../helpers/table-sound.helper';
import { VOTE_REVEAL, VoteReveal } from '../../helpers/vote-reveal';
import { MinoritySeatComponent } from '../minority-seat/minority-seat.component';
import { MinorityUrnComponent } from '../minority-urn/minority-urn.component';

/** The options of the session of the table: the rules of the game, lighter ones for the specs */
export const MINORITY_SESSION_OPTIONS = new InjectionToken<MinoritySessionOptions>('MINORITY_SESSION_OPTIONS', { factory: (): MinoritySessionOptions => ({}) });

/** A seat of the table, as it shows */
interface SeatView {
    readonly seat: number;
    readonly name: string | null;
    readonly awaited: boolean;
    readonly sealed: boolean;
    readonly absent: boolean;
    readonly asker: boolean;
    readonly eliminated: boolean;
    /** In the score variant, its total, and what the last question gave it */
    readonly points: number | null;
    readonly gain: number;
    readonly standing: TranslatableText | null;
    readonly winning: boolean;
}

/** A line of the standings, once the game is over */
interface StandingView {
    readonly name: string;
    readonly place: TranslatableText;
    /** The points of its player, or the question that eliminated it */
    readonly detail: TranslatableText;
    /** The millions won or lost, in the elimination variant */
    readonly balance: TranslatableText | null;
    readonly won: boolean;
}

/** A line of what the game is at, by its id */
interface InfoView {
    readonly id: string;
    readonly text: TranslatableText;
}

/** The question in progress, as it shows */
interface QuestionView {
    readonly title: TranslatableText;
    /** Its text, once asked */
    readonly text: string | null;
}

/** A camp of the last vote: its ballots, by the index of their players */
interface CampView {
    readonly vote: Vote;
    readonly ballots: ReadonlyArray<Readonly<{ player: number; name: string }>>;
    /** Its side of the vote, once counted: none on a tie or a unanimous vote */
    readonly side: 'majority' | 'minority' | null;
}

/** The ballots in the urn, on the ones the vote waits for */
interface UrnView {
    readonly ballots: number;
    readonly voters: number;
}

/** The result of the game, for the local player */
interface WinnersView {
    readonly text: TranslatableText;
    readonly tone: 'win' | 'loss' | 'draw';
}

/** The votes counted the table reveals: the ballots leave the urn one after the other, then comes the verdict */
interface Tally {
    readonly event: Readonly<CountedEvent>;
    /** The ballots out of the urn */
    readonly drawn: number;
    /** The verdict is told */
    readonly verdict: boolean;
}

/** The events of a game the page told already: a count after them is to reveal */
interface ToldEvents {
    readonly session: MinoritySession;
    readonly game: MinorityGameState | null;
    readonly events: number;
}

/** Nothing waits: a page hidden, which nobody reads, tells a count at once */
const AT_ONCE: VoteReveal = { lead: 0, ballot: 0, stay: 0 };

/**
 * The table of the Minority Game: on the cloth, the question, the urn between the camps of the yes and of the no, the
 * actions of the local player and the count of the last vote, over the seats; the standings at the end. The votes counted
 * hold the table: their ballots join their camps one by one, then the verdict is read. The game is on its next question
 * meanwhile: the table tells the one of the count, from its event. Before the game, the player starting it picks its
 * variant and the time of a vote
 */
@Component({
    selector: 'app-minority-table',
    templateUrl: './minority-table.component.html',
    styleUrl: './minority-table.component.scss',
    imports: [
        ChoiceFieldComponent, MatButtonModule, MinoritySeatComponent, MinorityUrnComponent, SteadyHeightDirective, TextFieldComponent, TranslocoDirective, TranslocoPipe,
    ],
    // The panel of the room narrows the table, not the window: the table lays itself out by its own width
    host: { class: '@container block max-w-[1100px] mx-auto px-4' },
})
export class MinorityTableComponent implements OnDestroy {
    public readonly room = input.required<Room<MinorityPayloads>>();
    private readonly options: MinoritySessionOptions = inject(MINORITY_SESSION_OPTIONS);
    private readonly soundService: SoundService = inject(SoundService);
    private readonly preferences: ChatPreferencesService = inject(ChatPreferencesService);
    private readonly offensiveWords: OffensiveWordsService = inject(OffensiveWordsService);
    private readonly pageVisibility: PageVisibilityService = inject(PageVisibilityService);
    private readonly reducedMotion: ReducedMotionService = inject(ReducedMotionService);
    private readonly voteReveal: Readonly<VoteReveal> = inject(VOTE_REVEAL);

    protected readonly session: Signal<MinoritySession> = computed((): MinoritySession => {
        const room: Room<MinorityPayloads> = this.room();

        // The session state is made of signals, it must not become a dependency: only a new room recreates the session
        return untracked(() => new MinoritySession(room, this.options));
    });
    /** The local player plays the game, still in: leaving the page asks to confirm */
    private readonly inMatch: Signal<boolean> = watchMatch(this.session);

    protected readonly game: Signal<MinorityGameState | null> = computed((): MinorityGameState | null => this.session().game());
    protected readonly votes = Vote;

    /** What the page told of the game: nothing until its session caught up with the history of the room, which reveals nothing */
    private readonly told = signal<Readonly<ToldEvents> | null>(null);
    /** The last count the page did not tell yet, holding the table: a new game, or another room, lets it go */
    private readonly untold: Signal<Readonly<CountedEvent> | null> = computed((): Readonly<CountedEvent> | null => {
        const told: Readonly<ToldEvents> | null = this.told();
        const game: MinorityGameState | null = this.game();

        if (told?.session !== this.session() || game === null || !this.pageVisibility.visible()) {
            return null;
        }
        const last: Readonly<CountedEvent> | undefined = lastCounted(game.events().slice(told.game === game ? told.events : 0));
        // No vote counted, no ballot to draw: the game goes on
        return last === undefined || last.votes.length === 0 ? null : last;
    });
    /** The count revealed. A page asking for no motion shows its ballots and its verdict at once, the time to read them kept */
    private readonly tally: WritableSignal<Readonly<Tally> | null> = linkedSignal({
        source: this.untold,
        computation: (event: Readonly<CountedEvent> | null): Tally | null => {
            const still: boolean = untracked(() => this.reducedMotion.reduced());
            return event === null ? null : { event, drawn: still ? event.votes.length : 0, verdict: still };
        },
    });
    /** The table holds the game back while the votes are revealed: no form, no clock, no seat to take, no end of the game */
    protected readonly busy: Signal<boolean> = computed((): boolean => this.tally() !== null);
    /** The events of the game the table tells: up to the count revealed, told with its verdict */
    private readonly events: Signal<ReadonlyArray<Readonly<MinorityEvent>>> = computed((): ReadonlyArray<Readonly<MinorityEvent>> => {
        const events: ReadonlyArray<Readonly<MinorityEvent>> = (this.game() as MinorityGameState).events();
        const tally: Readonly<Tally> | null = this.tally();

        if (tally === null) {
            return events;
        }
        const counted: number = events.indexOf(tally.event);
        return events.slice(0, tally.verdict ? counted + 1 : counted);
    });
    /** The question asked, as the local player reads it: its offensive words masked, while the setting of the chat hides them */
    private readonly mask: Signal<Mask> = computed((): Mask => {
        const words: OffensiveWords | undefined = this.offensiveWords.words();
        return words !== undefined && this.preferences.hideOffensiveWords.on() ? (text: string) => maskOffensiveWords(text, words) : (text: string) => text;
    });

    /** The variant and the time of a vote the local player picks before starting the game */
    private readonly setupModel: WritableSignal<Readonly<{ variant: string; voteTime: string }>> = linkedSignal({
        source: this.session,
        computation: (session: MinoritySession) => ({ variant: MinorityVariant.ELIMINATION, voteTime: String(session.rules.defaultVoteTime) }),
    });
    protected readonly setupForm = form(this.setupModel, { name: 'minority-setup' });
    protected readonly variantOptions: ReadonlyArray<Readonly<ChoiceOption>> = [
        { value: MinorityVariant.ELIMINATION, label: { key: this.key(marker('table.start.elimination', undefined, 'minority')) } },
        { value: MinorityVariant.SCORE, label: { key: this.key(marker('table.start.score', undefined, 'minority')) } },
    ];
    protected readonly voteTimes: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        setupTimeOptions(this.session().rules.voteTimes));

    /** The question the asker types, empty for each question */
    private readonly questionModel: WritableSignal<Readonly<{ text: string }>> = linkedSignal({ source: () => this.clock.roundKey(), computation: () => ({ text: '' }) });
    /** A question: too long, or holding a link or an e-mail address, it is refused, its error shown */
    protected readonly questionForm = form(this.questionModel, (path) => {
        requiredText(path.text, this.key(marker('table.question.required', undefined, 'minority')));
        // Counted as the session sends it, without its spaces around
        validate(path.text, ({ value }) => (value().trim().length > QUESTION_MAX_LENGTH
            ? { kind: 'maxLength', maxLength: QUESTION_MAX_LENGTH, message: this.key(marker('table.question.tooLong', undefined, 'minority')) }
            : undefined));
        noLink(path.text, this.key(marker('table.question.link', undefined, 'minority')));
    }, { name: 'minority-question' });

    /** The ballot the local player picks, before it seals it: none for each vote */
    protected readonly picked: WritableSignal<Vote | null> = linkedSignal({ source: () => this.clock.roundKey(), computation: () => null });

    /** The seats, from the bottom one of the local player, a spectator seeing the table from the first free seat */
    protected readonly seats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => {
        const { seats, seatOrder, mySeat }: MinoritySession['tableSeats'] = this.session().tableSeats;
        // The seats open as the last vote is counted, which turns the table of a spectator: once it was read
        const order: ReadonlyArray<number> = this.busy() && mySeat() === null ? seats().map((_, seat: number) => seat) : seatOrder();
        return order.map((seat: number) => this.seatView(seat, seats()[seat]));
    });
    /** The other seats, then the one of the local player, below them */
    protected readonly otherSeats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => this.seats().slice(1));
    protected readonly bottomSeat: Signal<Readonly<SeatView>> = computed((): Readonly<SeatView> => this.seats()[0]);

    /** The count revealed, else the latest one, shown until the next vote opens */
    private readonly lastCount: Signal<Readonly<CountedEvent> | null> = computed((): Readonly<CountedEvent> | null => {
        const phase: MinorityPhase | undefined = this.game()?.phase();
        const voting: boolean = phase === MinorityPhase.VOTING || phase === MinorityPhase.REVEALING;
        return this.tally()?.event ?? (voting ? null : lastCounted(this.events()) ?? null);
    });
    /** The verdict of the last count is told */
    private readonly verdict: Signal<Readonly<CountedEvent> | null> = computed((): Readonly<CountedEvent> | null =>
        this.tally()?.verdict === false ? null : this.lastCount());
    protected readonly lastCountText: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const last: Readonly<CountedEvent> | null = this.verdict();
        return last === null ? null : countText(last, this.session().players(), (this.game() as MinorityGameState).variant);
    });
    /** The camps of the last vote, the yes then the no */
    protected readonly camps: Signal<ReadonlyArray<Readonly<CampView>>> = computed((): ReadonlyArray<Readonly<CampView>> => {
        const drawn: ReadonlyArray<Readonly<CastVote>> = this.lastCount()?.votes.slice(0, this.tally()?.drawn) ?? [];
        const parted: boolean = this.verdict()?.outcome === VoteOutcome.MINORITY;
        const names: ReadonlyArray<string> = this.session().players();
        return [Vote.YES, Vote.NO].map((vote: Vote): CampView => {
            const ballots: CampView['ballots'] = drawn
                .filter((cast: Readonly<CastVote>) => cast.vote === vote)
                .map(({ player }: Readonly<CastVote>) => ({ player, name: names[player] }));
            const side: CampView['side'] = ballots.length > drawn.length / 2 ? 'majority' : 'minority';
            return { vote, ballots, side: parted ? side : null };
        });
    });
    /** The ballots sealed in the urn, then the ones left in it while they are revealed: none out of a vote */
    protected readonly urn: Signal<Readonly<UrnView> | null> = computed((): Readonly<UrnView> | null => {
        const game: MinorityGameState | null = this.game();
        const tally: Readonly<Tally> | null = this.tally();

        if (tally !== null) {
            const { votes } = tally.event;
            return { ballots: votes.length - tally.drawn, voters: votes.length };
        }
        return game?.phase() === MinorityPhase.VOTING || game?.phase() === MinorityPhase.REVEALING
            ? { ballots: game.committed().length, voters: game.alive().length }
            : null;
    });

    /** The question of the count revealed, else the one of the game, the last one once it is over */
    private readonly shownQuestion: Signal<Readonly<{ round: number; asker: number | null; question: string | null }>> = computed(() => {
        const game: MinorityGameState = this.game() as MinorityGameState;
        return this.tally()?.event ?? { round: game.round(), asker: game.asker(), question: game.question() };
    });
    /** Its texts */
    protected readonly question: Signal<Readonly<QuestionView> | null> = computed((): Readonly<QuestionView> | null => {
        const { round, asker, question }: Readonly<{ round: number; asker: number | null; question: string | null }> = this.shownQuestion();

        if (asker === null) {
            return null;
        }
        const params = { round: round + 1, rounds: this.session().rules.rounds, name: this.session().players()[asker] };
        return {
            title: this.game()?.variant === MinorityVariant.SCORE
                ? { key: this.key(marker('table.question.roundTitle', undefined, 'minority')), params }
                : { key: this.key(marker('table.question.title', undefined, 'minority')), params },
            text: question === null ? null : this.mask()(question),
        };
    });

    /** What the game is at: the question or the round, the players still in, the variant and the time of a vote */
    protected readonly info: Signal<ReadonlyArray<Readonly<InfoView>>> = computed((): ReadonlyArray<Readonly<InfoView>> => {
        const game: MinorityGameState | null = this.game();

        if (game === null) {
            return [];
        }
        const shown: number = this.shownQuestion().round;
        const variant: InfoView = {
            id: 'variant',
            text: { key: this.key(marker('table.info.variantTime', undefined, 'minority')), params: { variant: game.variant, ...setupTimeOf(game.setup.voteTime) } },
        };
        if (game.variant === MinorityVariant.SCORE) {
            const round: number = Math.min(shown + 1, this.session().rules.rounds);
            return [{ id: 'round', text: { key: this.key(marker('table.info.round', undefined, 'minority')), params: { round, rounds: this.session().rules.rounds } } }, variant];
        }
        return [
            { id: 'round', text: { key: this.key(marker('table.info.question', undefined, 'minority')), params: { round: shown + 1, count: game.eliminatedAt().filter((_, player: number) => !this.isOut(player)).length } } },
            variant,
            { id: 'stakes', text: { key: this.key(marker('table.info.stakes', undefined, 'minority')), params: { amount: game.players * this.session().rules.stake } } },
        ];
    });

    /** The end of the game, once its last count was read */
    private readonly result: Signal<MinorityResult | null> = computed((): MinorityResult | null => this.busy() ? null : this.session().played().result());
    /** The standings, once the game is over, by place, the players of a place in the order of the seats */
    protected readonly standings: Signal<ReadonlyArray<Readonly<StandingView>>> = computed((): ReadonlyArray<Readonly<StandingView>> => {
        const result: MinorityResult | null = this.result();
        const names: ReadonlyArray<string> = this.session().players();
        return result === null ? [] : [...result.standings]
            .sort((one: Readonly<MinorityStanding>, other: Readonly<MinorityStanding>) => one.place - other.place)
            .map((standing: Readonly<MinorityStanding>): StandingView => ({
                name: names[standing.player],
                place: this.placeText(standing),
                detail: this.detailText(standing),
                balance: standing.balance === null ? null : { key: this.key(marker('table.result.balance', undefined, 'minority')), params: { balance: standing.balance } },
                won: standing.winner,
            }));
    });
    /** The winners, once the game is over: a loss for the other players only, a spectator seeing them win */
    protected readonly winners: Signal<Readonly<WinnersView> | null> = computed((): Readonly<WinnersView> | null => {
        const result: MinorityResult | null = this.result();
        const me: number | null = this.session().myIndex();

        if (result === null) {
            return null;
        }
        const nobody: boolean = result.winners.length === 0;
        const text: TranslatableText = nobody
            ? { key: this.key(marker('table.result.noWinner', undefined, 'minority')) }
            : { key: this.key(marker('table.result.winners', undefined, 'minority')), params: { count: result.winners.length, names: this.names(result.winners, this.session().players()) } };
        if (me === null) {
            return { text, tone: nobody ? 'draw' : 'win' };
        }
        return { text, tone: result.winners.includes(me) ? 'win' : 'loss' };
    });
    /** The elimination variant tells the millions of each player */
    protected readonly withStakes: Signal<boolean> = computed((): boolean => this.game()?.variant === MinorityVariant.ELIMINATION);

    /** A seated player starts a new game once the former one is over */
    private readonly mayRematch: Signal<boolean> = canRematchOf(this.session);
    protected readonly canRematch: Signal<boolean> = computed((): boolean => this.mayRematch() && !this.busy());
    protected readonly canAsk: Signal<boolean> = computed((): boolean => this.session().canAsk() && !this.busy());
    protected readonly canVote: Signal<boolean> = computed((): boolean => this.session().canVote() && !this.busy());
    /** The local player plays the game: the cloth keeps the place of its actions */
    protected readonly playing: Signal<boolean> = computed((): boolean => this.session().myIndex() !== null);
    /** The local player follows the game, eliminated by a verdict told: until the last one was read, which nothing tells before */
    protected readonly out: Signal<boolean> = computed((): boolean => {
        const session: MinoritySession = this.session();
        const me: number = session.myIndex() as number;
        const revealed: number = this.tally()?.event.round ?? 0;
        return session.eliminated() && this.isOut(me) && (!session.over() || ((this.game() as MinorityGameState).eliminatedAt()[me] as number) < revealed);
    });

    /** The local player is a player the game waits for */
    protected readonly myTurn: Signal<boolean> = computed((): boolean => this.canAsk() || this.canVote());
    /** The clock of the phase, for the players it waits for: the page claims its time once over */
    protected readonly clock: PhaseClock = phaseClock(this.session, { extendingAway: (session: MinoritySession) => session.extendingAway() });

    /** The part of the time of the phase left, from 1 to 0, read with the clock shown only */
    protected readonly timeLeft: Signal<number> = computed((): number => Math.min(1, (this.clock.left() as number) / this.session().phaseTime()));

    /** What the table waits for */
    protected readonly status: Signal<TranslatableText> = computed((): TranslatableText => {
        const session: MinoritySession = this.session();
        const game: MinorityGameState | null = this.game();
        const names: string = session.awaited().join(', ');

        if (!session.started()) {
            return this.startStatus();
        }
        if (game === null) {
            return { key: this.key(marker('table.status.drawing', undefined, 'minority')), params: { names } };
        }
        if (this.busy()) {
            return { key: this.key(marker('table.status.revealing', undefined, 'minority')) };
        }
        if (session.over()) {
            return { key: this.key(marker('table.status.over', undefined, 'minority')) };
        }
        if (this.myTurn() && this.clock.low()) {
            return { key: this.key(marker('table.status.hurry', undefined, 'minority')) };
        }
        // The local player to act reads its own prompt
        if (this.clock.waitingAway() && !this.myTurn()) {
            return { key: this.key(marker('table.status.away', undefined, 'minority')), params: { names: this.session().awaitedAway().join(', ') } };
        }
        return this.phaseStatus(game, names);
    });

    /** The moves of the game, the latest first */
    public readonly history: Signal<ReadonlyArray<TranslatableText>> = computed((): ReadonlyArray<TranslatableText> => {
        const game: MinorityGameState | null = this.game();
        const names: ReadonlyArray<string> = this.session().players();
        const mask: Mask = this.mask();
        return game === null ? [] : [...this.events()].reverse().map((event: Readonly<MinorityEvent>) => eventText(event, names, game.variant, mask));
    });

    /** The result of each game over before the one in progress, by its number in the room, the latest first */
    public readonly pastResults: Signal<ReadonlyArray<Readonly<PastResult>>> = pastResultsOf(this.session, this.key(marker('table.game', undefined, 'minority')),
        (result: MinorityResult, players: ReadonlyArray<string>): TranslatableText => this.pastText(result, this.names(result.winners, players)));

    /** The session caught up with the history of the room: the table hears the changes from there */
    private liveSession: MinoritySession | null = null;
    private heard: Readonly<{ session: MinoritySession; game: MinorityGameState | null; table: Readonly<HeardMinorityTable> }> | null = null;
    private readonly heardTable: Signal<Readonly<HeardMinorityTable>> = computed((): Readonly<HeardMinorityTable> => {
        const session: MinoritySession = this.session();
        return {
            seatsTaken: session.tableSeats.seatsTaken(),
            events: this.game()?.events() ?? [],
            eliminated: session.eliminated(),
            result: session.played().result(),
        };
    });

    // A session catches up with the history of the room before its first live message: the table hears the changes from there
    private readonly catchingUp = toObservable(this.session).pipe(
        switchMap((session: MinoritySession) => session.caughtUp.pipe(map(() => session))),
        takeUntilDestroyed(),
    ).subscribe((session: MinoritySession) => {
        this.liveSession = session;
        this.heard = { session, game: session.game(), table: this.heardTable() };
        this.tell(session.game()?.events().length ?? 0);
    });

    // A change of the table plays its sounds on every page, a hidden one included: a new game starts from an empty one
    private readonly sounds = effect(() => {
        const session: MinoritySession = this.session();
        const game: MinorityGameState | null = this.game();
        const table: Readonly<HeardMinorityTable> = this.heardTable();
        const previous: typeof this.heard = this.heard;
        this.heard = { session, game, table };
        if (previous?.session !== session) {
            this.soundService.preload([SoundEffect.SEAT_TAKEN, SoundEffect.CHESS_TURN_START, SoundEffect.POKER_CARD_TURN]);
        }
        if (this.liveSession !== session || previous?.session !== session) {
            return;
        }
        const before: Readonly<HeardMinorityTable> = previous.game === game ? previous.table : { ...previous.table, events: [], eliminated: false, result: null };
        untracked(() => tableSounds(before, table, session.myIndex(), this.heardReveal()).forEach(({ effect: sound, delay }: DelayedSound) => this.soundService.play(sound, delay)));
    });

    // The count revealed goes on: the urn opens, its ballots leave it, the verdict is told, then read
    private readonly revealing = effect((onCleanup: (cleanup: () => void) => void) => {
        const tally: Readonly<Tally> | null = this.tally();

        if (tally !== null) {
            const timer = setTimeout(() => this.reveal(tally), this.waitOf(tally));
            onCleanup(() => clearTimeout(timer));
        }
    });

    // A page hidden tells the game as it is: shown again, it reveals the next counts only
    private readonly telling = effect(() => {
        const events: number = this.game()?.events().length ?? 0;
        if (!this.pageVisibility.visible() && this.liveSession === this.session()) {
            untracked(() => this.tell(events));
        }
    });

    // Each question starts with an untouched form: one left touched by an asker out of time shows no error the next time
    private readonly untouched = effect(() => {
        this.clock.roundKey();
        untracked(() => this.questionForm().reset());
    });

    public ngOnDestroy(): void {
        this.session().destroy();
    }

    protected start(): void {
        void submit(this.setupForm, {
            action: () => {
                const { variant, voteTime } = this.setupModel();
                return Promise.resolve(this.session().start({ variant: variant as MinorityVariant, voteTime: Number(voteTime) }));
            },
        });
    }

    protected ask(): void {
        void submit(this.questionForm, { action: () => Promise.resolve(this.session().ask(this.questionModel().text)) });
    }

    /** The local player seals the ballot it picked: its button waits for one */
    protected vote(): void {
        void this.session().vote(this.picked() as Vote);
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

    /** The next step of the count revealed: a ballot, the verdict, then the game as it is */
    private reveal({ event, drawn, verdict }: Readonly<Tally>): void {
        // Let go as its time was over: writing its next step would hold the table for good
        if (this.untold() !== event) {
            return;
        }
        if (verdict) {
            this.tell((this.game() as MinorityGameState).events().indexOf(event) + 1);
        } else {
            this.tally.set(drawn < event.votes.length ? { event, drawn: drawn + 1, verdict } : { event, drawn, verdict: true });
        }
    }

    /** The time a step of the count revealed lasts, in milliseconds */
    private waitOf({ drawn, verdict }: Readonly<Tally>): number {
        if (verdict) {
            return this.voteReveal.stay;
        }
        return drawn === 0 ? this.voteReveal.lead : this.voteReveal.ballot;
    }

    /** The first events of the game are told */
    private tell(events: number): void {
        this.told.set({ session: this.session(), game: this.game(), events });
    }

    /** The times a count is heard at: at once on a page hidden, its ballots together on a page asking for no motion */
    private heardReveal(): VoteReveal {
        if (!this.pageVisibility.visible()) {
            return AT_ONCE;
        }
        return this.reducedMotion.reduced() ? { ...AT_ONCE, stay: this.voteReveal.stay } : this.voteReveal;
    }

    /** Whether a player is eliminated, as the table tells it: the count revealed eliminates with its verdict */
    private isOut(player: number): boolean {
        const at: number | null = (this.game() as MinorityGameState).eliminatedAt()[player];
        const tally: Readonly<Tally> | null = this.tally();
        return at !== null && (tally === null || tally.verdict || at < tally.event.round);
    }

    private seatView(seat: number, name: string | null): SeatView {
        const session: MinoritySession = this.session();
        const game: MinorityGameState | null = this.game();
        const player: number = name === null || game === null ? -1 : session.players().indexOf(name);
        const awaited: boolean = name !== null && !this.busy() && session.awaited().includes(name);

        if (player === -1) {
            return { seat, name, awaited, sealed: false, absent: false, asker: false, eliminated: false, points: null, gain: 0, standing: null, winning: false };
        }
        const playing: MinorityGameState = game as MinorityGameState;
        const standing: Readonly<MinorityStanding> | undefined = this.result()?.standings[player];
        const eliminated: boolean = this.isOut(player);

        return {
            seat,
            name,
            awaited,
            sealed: !this.busy() && playing.phase() === MinorityPhase.VOTING && playing.committed().includes(player),
            // Out of the game, a player is no longer awaited: its absence tells nothing more
            absent: !eliminated && playing.absent().includes(player),
            asker: this.shownQuestion().asker === player && (this.busy() || !session.over()),
            eliminated,
            ...this.pointsOf(playing, player),
            standing: standing === undefined ? null : this.placeText(standing),
            winning: standing?.winner === true,
        };
    }

    /** The points of a player in the score variant, and what the last question gave it: the verdict of the count revealed gives them */
    private pointsOf(game: MinorityGameState, player: number): Pick<SeatView, 'points' | 'gain'> {
        if (game.variant !== MinorityVariant.SCORE) {
            return { points: null, gain: 0 };
        }
        const gained = (event: Readonly<CountedEvent> | null | undefined): number =>
            event?.points.find((scored: Readonly<RoundPoints>) => scored.player === player)?.points ?? 0;
        const waiting: number = this.verdict() === null ? gained(this.tally()?.event) : 0;
        return { points: game.scores()[player] - waiting, gain: gained(this.verdict()) };
    }

    private startStatus(): TranslatableText {
        const session: MinoritySession = this.session();
        const seated: number = session.tableSeats.taken().length;

        if (seated < session.rules.minPlayers) {
            return { key: this.key(marker('table.status.seats', undefined, 'minority')), params: { count: seated, min: session.rules.minPlayers } };
        }
        return session.canStart()
            ? { key: this.key(marker('table.status.start', undefined, 'minority')) }
            : { key: this.key(marker('table.status.waitingStart', undefined, 'minority')), params: { count: seated } };
    }

    private phaseStatus(game: MinorityGameState, names: string): TranslatableText {
        const session: MinoritySession = this.session();
        const asker: string | null = session.asker();

        switch (game.phase()) {
            case MinorityPhase.ASKING:
                if (asker === null) {
                    return { key: this.key(marker('table.status.drawingAsker', undefined, 'minority')) };
                }
                return this.canAsk()
                    ? { key: this.key(marker('table.status.ask', undefined, 'minority')) }
                    : { key: this.key(marker('table.status.asking', undefined, 'minority')), params: { name: asker } };
            case MinorityPhase.VOTING:
                if (this.canVote()) {
                    return { key: this.key(marker('table.status.vote', undefined, 'minority')) };
                }
                return session.myVote() === null
                    ? { key: this.key(marker('table.status.voting', undefined, 'minority')), params: { names } }
                    : this.sealedStatus();
            default:
                return { key: this.key(marker('table.status.revealing', undefined, 'minority')) };
        }
    }

    /**
     * The vote of the local player sealed: the others it waits for, its own commitment still on its way to the chain not
     * told. Once every other one is sealed, the votes are revealed next
     */
    private sealedStatus(): TranslatableText {
        const others: ReadonlyArray<string> = this.session().awaited().filter((name: string) => name !== this.room().localPlayer.name);
        return others.length === 0
            ? { key: this.key(marker('table.status.revealing', undefined, 'minority')) }
            : { key: this.key(marker('table.status.sealed', undefined, 'minority')), params: { names: others.join(', ') } };
    }

    private placeText(standing: Readonly<MinorityStanding>): TranslatableText {
        return standing.winner
            ? { key: this.key(marker('table.result.winner', undefined, 'minority')) }
            : { key: this.key(marker('table.result.place', undefined, 'minority')), params: { place: standing.place } };
    }

    private detailText(standing: Readonly<MinorityStanding>): TranslatableText {
        if (standing.points !== null) {
            return { key: this.key(marker('table.result.points', undefined, 'minority')), params: { count: standing.points } };
        }
        return standing.eliminatedAt === null
            ? { key: this.key(marker('table.result.in', undefined, 'minority')) }
            : { key: this.key(marker('table.result.out', undefined, 'minority')), params: { round: standing.eliminatedAt + 1 } };
    }

    private pastText(result: MinorityResult, winners: string): TranslatableText {
        if (result.winners.length === 0) {
            return { key: this.key(marker('table.pastNoWinner', undefined, 'minority')) };
        }
        if (result.variant === MinorityVariant.SCORE) {
            const points: number = result.standings[result.winners[0]].points as number;
            return { key: this.key(marker('table.pastScore', undefined, 'minority')), params: { winners, points } };
        }
        return { key: this.key(marker('table.past', undefined, 'minority')), params: { winners, count: result.winners.length } };
    }

    private names(players: ReadonlyArray<number>, names: ReadonlyArray<string>): string {
        return players.map((player: number) => names[player]).join(', ');
    }

    private key(key: string): string {
        return scopedKey(TranslationScope.MINORITY, key);
    }
}
