import {
    afterRenderEffect, Component, computed, ElementRef, inject, InjectionToken, input, linkedSignal, OnDestroy, output, signal, Signal, untracked, viewChild, WritableSignal,
} from '@angular/core';
import { disabled, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { otherSeat, SeatPair, TableSeat } from '@app/helpers/seat-pair.helper';
import { canRematchOf, pastResultsOf, watchMatch } from '@app/modules/commit-reveal/helpers/commit-reveal-table.helper';
import { HeldReveal, heldReveal } from '@app/modules/commit-reveal/helpers/held-reveal.helper';
import { PhaseClock, phaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { clockText, setupTimeOf, setupTimeOptions } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { ChoiceFieldComponent, ChoiceOption } from '@app/modules/form/choice-field/choice-field.component';
import { BanknotesComponent } from '@app/modules/game-table/components/banknotes/banknotes.component';
import { ChipFlight, ChipFlightsComponent } from '@app/modules/game-table/components/chip-flights/chip-flights.component';
import { MatchSetupComponent } from '@app/modules/game-table/components/match-setup/match-setup.component';
import { realTimeClock, secondsLeft } from '@app/modules/game-table/helpers/real-time-clock.helper';
import { startText } from '@app/modules/game-table/helpers/start-text.helper';
import { middle } from '@app/modules/game-table/helpers/table-point.helper';
import { PastResult } from '@app/modules/room-layout/room-history/past-result';
import { SteadyHeightDirective } from '@app/modules/room-layout/steady-height.directive';
import { ChatPreferencesService } from '@app/services/chat-preferences/chat-preferences.service';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { maskOffensiveWords, OffensiveWords } from '@app/services/offensive-words/offensive-words';
import { OffensiveWordsService } from '@app/services/offensive-words/offensive-words.service';
import { PageVisibilityService } from '@app/services/page-visibility/page-visibility.service';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { ThreeTaboosPayloads } from '../../classes/game-sessions/three-taboos-messages';
import { ComposedCard, ThreeTaboosSession, ThreeTaboosSessionOptions } from '../../classes/game-sessions/three-taboos-session';
import { Trunk } from '../../classes/rules/attack';
import {
    Attack, SettledTurn, ThreeTaboosEvent, ThreeTaboosEventKind, ThreeTaboosGameState, ThreeTaboosPhase, ThreeTaboosResult,
} from '../../classes/rules/three-taboos-game-state';
import { cardSizeOf, ThreeTaboosSetup } from '../../classes/rules/three-taboos-rules';
import { MoneyPlace, moneyTransfers, MoneyTransfer, pilesOf } from '../../helpers/money-transfers';
import { doubtsOf, HeardTaboosTable, Prompt, tableSounds, TimedSound } from '../../helpers/table-sound.helper';
import { eventTexts, Mask, resultText } from '../../helpers/taboo-texts.helper';
import { liveTurn, RevealStage, settledTurn, TABOO_REVEAL, TabooReveal, TabooState, TrunkView, TurnView } from '../../helpers/turn-view';
import { FinishButtonComponent } from '../finish-button/finish-button.component';
import { TabooCardComponent } from '../taboo-card/taboo-card.component';
import { TabooComposerComponent } from '../taboo-composer/taboo-composer.component';
import { TabooEnvelopeComponent } from '../taboo-envelope/taboo-envelope.component';
import { ChatNotice } from '../taboo-notice/taboo-notice.component';
import { TabooRole, TabooSeatComponent } from '../taboo-seat/taboo-seat.component';
import { TakeBarComponent, Taking } from '../take-bar/take-bar.component';
import { VaultAlarmComponent } from '../vault-alarm/vault-alarm.component';
import { VaultDoorsComponent } from '../vault-doors/vault-doors.component';
import { VaultTrunkComponent } from '../vault-trunk/vault-trunk.component';

/** The options of the session of the table: the rules of the game, lighter ones for the specs */
export const THREE_TABOOS_SESSION_OPTIONS = new InjectionToken<ThreeTaboosSessionOptions>('THREE_TABOOS_SESSION_OPTIONS', { factory: (): ThreeTaboosSessionOptions => ({}) });

/** The seconds the clock of an attack turns red at */
const HURRY_TIME: number = 10;
/** The last seconds to compose the card: it is sealed as it is */
const CLOSING_SECONDS: ReadonlySet<number | null> = new Set([3, 2, 1, 0]);
/** The money of a bundle, in millions: the trunks of a player holding more than 100 million could not show it in the usual ones */
const BUNDLE: number = 10;
const LARGE_BUNDLE: number = 20;
const FULL_TRUNK: number = 100;
/** The time between two piles of banknotes flying together, in milliseconds */
const PILE_DELAY: number = 90;
/** The seconds left to an attack told to a screen reader, the fewest first */
const HURRY_TOLD: ReadonlyArray<number> = [10, 30];

/** A seat of the table, as it shows */
interface SeatView {
    readonly seat: TableSeat;
    readonly name: string | null;
    readonly awaited: boolean;
    readonly role: TabooRole | null;
    readonly money: number | null;
    readonly gain: number | null;
    readonly outs: number;
    readonly said: string | null;
}

/** A clock of the table */
interface ClockView {
    readonly text: TranslatableText;
    /** The part of its time left, from 1 to 0 */
    readonly part: number;
    /** It runs out */
    readonly low: boolean;
}

const clockView = (left: number, whole: number, low: boolean): ClockView => ({ text: clockText(left), part: Math.min(1, left / whole), low });

const key = (text: string): string => scopedKey(TranslationScope.TABOO, text);

const isSettled = (event: ThreeTaboosEvent): event is SettledTurn => event.kind === ThreeTaboosEventKind.SETTLED;

/**
 * The table of The Three Taboos: the vault of the defender between the seats of both players, in its color, with the card of
 * its taboos, the envelope of the true one, its two trunks and the actions of the local player. The defender composes its card
 * there; the attack runs on the time of the chain; a turn settled holds the table while its envelope opens, then while it is
 * read. Before the match, the first player seated picks its attacks and their time
 */
@Component({
    selector: 'app-three-taboos-table',
    templateUrl: './three-taboos-table.component.html',
    styleUrl: './three-taboos-table.component.scss',
    imports: [
        BanknotesComponent, ChipFlightsComponent, ChoiceFieldComponent, FinishButtonComponent, MatButtonModule, MatchSetupComponent, SteadyHeightDirective, TabooCardComponent, TabooComposerComponent, TabooEnvelopeComponent, TabooSeatComponent,
        TakeBarComponent, TranslocoDirective, TranslocoPipe, VaultAlarmComponent, VaultDoorsComponent, VaultTrunkComponent,
    ],
    // The panel of the room narrows the table, not the window: the table lays itself out by its own width
    host: { class: '@container block max-w-[1100px] mx-auto px-4' },
})
export class ThreeTaboosTableComponent implements OnDestroy {
    public readonly room = input.required<Room<ThreeTaboosPayloads>>();
    /** The players whose messages the local player hides in the chat: the table shows none of theirs */
    public readonly hiddenAuthors = input<ReadonlySet<string>>(new Set());
    /** The local player wants to talk: the page opens the chat */
    public readonly talk = output<void>();

    private readonly options: ThreeTaboosSessionOptions = inject(THREE_TABOOS_SESSION_OPTIONS);
    private readonly preferences: ChatPreferencesService = inject(ChatPreferencesService);
    private readonly offensiveWords: OffensiveWordsService = inject(OffensiveWordsService);
    private readonly tabooReveal: Readonly<TabooReveal> = inject(TABOO_REVEAL);
    private readonly soundService: SoundService = inject(SoundService);
    private readonly pageVisibility: PageVisibilityService = inject(PageVisibilityService);

    protected readonly session: Signal<ThreeTaboosSession> = computed((): ThreeTaboosSession => {
        const room: Room<ThreeTaboosPayloads> = this.room();

        // The session state is made of signals, it must not become a dependency: only a new room recreates the session
        return untracked(() => new ThreeTaboosSession(room, this.options));
    });
    /** The local player plays the match, not over: leaving the page asks to confirm */
    protected readonly inMatch: Signal<boolean> = watchMatch(this.session);
    protected readonly game: Signal<ThreeTaboosGameState | null> = computed((): ThreeTaboosGameState | null => this.session().game());
    protected readonly sides = TableSeat;
    protected readonly states = TabooState;

    /** What the players write, as the local player reads it: the offensive words masked, while the setting of the chat hides them */
    private readonly mask: Signal<Mask> = computed((): Mask => {
        const words: OffensiveWords | undefined = this.offensiveWords.words();
        return words !== undefined && this.preferences.hideOffensiveWords.on() ? (text: string) => maskOffensiveWords(text, words) : (text: string) => text;
    });
    /** A word no taboo holds, whatever the setting: the other pages would mask it */
    protected readonly isOffensive: Signal<(word: string) => boolean> = computed(() => {
        const words: OffensiveWords | undefined = this.offensiveWords.words();
        return (word: string): boolean => words !== undefined && maskOffensiveWords(word, words) !== word;
    });

    /** The settings of the match, as the choice fields hold them: the first player seated picks them, the others read them */
    private readonly setupModel: WritableSignal<Readonly<{ attacks: string; attackTime: string }>> = linkedSignal(() => {
        const setup: Readonly<ThreeTaboosSetup> = this.session().matchStart.shownSetup();
        return { attacks: String(setup.attacks), attackTime: String(setup.attackTime) };
    });
    protected readonly setupForm = form(this.setupModel, (path) => {
        disabled(path, { when: () => !this.session().matchStart.canPick() });
    }, { name: 'taboo-setup' });
    protected readonly attackCounts: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        this.session().rules.attackCounts.map((count: number): ChoiceOption =>
            ({ value: String(count), label: { key: key(marker('table.start.attackCount', undefined, 'taboo')), params: { count } } })));
    protected readonly attackTimes: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        setupTimeOptions(this.session().rules.attackTimes));

    /** The time of the chain, while the attack goes on: once over, the page of a player tells the chain */
    private readonly now: Signal<number> = realTimeClock(this.session, {
        running: (session: ThreeTaboosSession) => session.game()?.phase() === ThreeTaboosPhase.ATTACK,
        end: (session: ThreeTaboosSession): number => {
            const { attack, setup }: ThreeTaboosGameState = session.game() as ThreeTaboosGameState;
            return (attack() as Attack).startedAt + (setup.attackTime + session.rules.graceTime) * 1000;
        },
    });
    /** The seconds left to the attack, as the ones to read its card: read while it goes on only */
    private readonly attackLeft: Signal<number> = computed((): number => {
        const { attack, setup }: ThreeTaboosGameState = this.game() as ThreeTaboosGameState;
        const { startedAt, pausedAt }: Attack = attack() as Attack;
        return secondsLeft(startedAt, setup.attackTime, pausedAt ?? this.now());
    });
    /** The seconds to read the card before its attack counts, none once it does */
    private readonly readingLeft: Signal<number> = computed((): number => {
        const { startedAt, acts }: Attack = this.game()?.attack() as Attack;
        // The wait of the split moves its start later, before the next tick of the clock: an attack begun is read already
        return acts.length > 0 ? 0 : Math.min(this.session().rules.readTime, Math.max(0, Math.ceil((startedAt - this.now()) / 1000)));
    });
    /** The clock of the phases waiting for a player: it stops during the attack. A card is sealed by itself on its time */
    protected readonly phase: PhaseClock = phaseClock(this.session, { elapsed: (session: ThreeTaboosSession) => session.phaseElapsed() });
    /** The clock of the table, null without any: the one of the attack stands still while it waits for the split */
    protected readonly clockShown: Signal<Readonly<ClockView> | null> = computed((): Readonly<ClockView> | null => {
        const { rules }: ThreeTaboosSession = this.session();
        const game: ThreeTaboosGameState | null = this.game();
        const phaseLeft: number | null = this.phase.left();

        if (this.attacks()) {
            const reading: number = this.readingLeft();
            return reading > 0 ? clockView(reading, rules.readTime, false) : clockView(this.attackLeft(), (game as ThreeTaboosGameState).setup.attackTime, this.attackLeft() <= HURRY_TIME);
        }
        return phaseLeft === null ? null : clockView(phaseLeft, this.session().phaseTime(), this.phase.low());
    });
    /** The time to compose the card runs out */
    protected readonly closing: Signal<boolean> = computed((): boolean => CLOSING_SECONDS.has(this.phase.left()));

    /** The turn settled, its envelope opening, then read: null once it was. A new match, or another room, lets it go */
    private readonly held: Signal<Readonly<HeldReveal<SettledTurn>> | null> = heldReveal(this.session, {
        items: (game: ThreeTaboosGameState): ReadonlyArray<ThreeTaboosEvent> => game.events(),
        subject: (untold: ReadonlyArray<ThreeTaboosEvent>) => [...untold].reverse().find(isSettled),
        // A card missed has no envelope to open
        steps: ({ taboos }: SettledTurn) => taboos.length === 0 ? 1 : 2,
        waitOf: (held: Readonly<HeldReveal<SettledTurn>>): number => this.tabooReveal[stageOf(held)],
        caughtUp: () => {
            this.heard = { session: this.session(), game: this.game(), table: this.heardTable() };
        },
    });
    /** The table holds the match back while a turn is told: no form of the next one, nor its clock, nor a seat to take */
    protected readonly busy: Signal<boolean> = computed((): boolean => this.held() !== null);
    protected readonly turn: Signal<Readonly<TurnView> | null> = computed((): Readonly<TurnView> | null => {
        const session: ThreeTaboosSession = this.session();
        const game: ThreeTaboosGameState | null = this.game();
        const held: Readonly<HeldReveal<SettledTurn>> | null = this.held();

        if (game === null) {
            return null;
        }
        // The last turn stays on the table once the match is over
        const last: SettledTurn | null = session.over() ? game.events().at(-1) as SettledTurn : null;
        const settled: SettledTurn | null = held?.subject ?? last;
        return settled === null
            ? liveTurn(game, session.mySecrets(), this.mask())
            : settledTurn(settled, game.events(), stageOf(held), session.myIndex(), this.mask());
    });
    /** The taboos broken without alarm: each one makes the beacons of the vault doubt */
    protected readonly doubts: Signal<number> = computed((): number => doubtsOf(this.turn() as TurnView));
    /** The envelope is about to open */
    protected readonly tense: Signal<boolean> = computed((): boolean => {
        const held: Readonly<HeldReveal<SettledTurn>> | null = this.held();
        return held !== null && stageOf(held) === RevealStage.SUSPENSE;
    });
    /** The player the turn told puts out */
    protected readonly outName: Signal<string | null> = computed((): string | null => {
        const out: number | null = this.busy() ? (this.turn() as TurnView).out : null;
        return out === null ? null : this.session().players()[out];
    });
    /** The turn told ends: the doors shut on it */
    protected readonly leaving: Signal<boolean> = computed((): boolean => this.held()?.last === true);
    /** The players tied: the doors part on the first turn of the sudden death */
    protected readonly sudden: Signal<boolean> = computed((): boolean => {
        const game: ThreeTaboosGameState = this.game() as ThreeTaboosGameState;
        return !this.busy() && !this.session().over() && game.turn() === game.setup.attacks * game.rules.seats;
    });
    /** The card to come lost a taboo */
    protected readonly cut: Signal<boolean> = computed((): boolean => {
        const game: ThreeTaboosGameState = this.game() as ThreeTaboosGameState;
        return !this.busy() && game.reduced() && game.phase() === ThreeTaboosPhase.COMPOSING;
    });
    /** The places of the taboos not given yet */
    protected readonly blanks: Signal<ReadonlyArray<number>> = computed((): ReadonlyArray<number> =>
        Array.from({ length: cardSizeOf(this.session().rules, this.game()?.reduced() === true) }, (_: unknown, index: number) => index + 1));
    /** The money of a bundle, the same during the whole attack */
    protected readonly bundle: Signal<number> = computed((): number => (this.turn() as TurnView).stock > FULL_TRUNK ? LARGE_BUNDLE : BUNDLE);
    /** What the match is at: the attack, or the sudden death, and its settings */
    protected readonly info: Signal<Readonly<{ turn: TranslatableText; terms: TranslatableText }> | null> = computed(() => {
        const game: ThreeTaboosGameState | null = this.game();
        const turn: Readonly<TurnView> | null = this.turn();
        if (game === null || turn === null) {
            return null;
        }
        const count: number = game.setup.attacks * game.rules.seats;
        return {
            turn: turn.turn >= count
                ? { key: key(marker('table.info.suddenDeath', undefined, 'taboo')) }
                : { key: key(marker('table.info.turn', undefined, 'taboo')), params: { number: turn.turn + 1, count } },
            terms: { key: key(marker('table.info.terms', undefined, 'taboo')), params: { attacks: game.setup.attacks, ...setupTimeOf(game.setup.attackTime) } },
        };
    });

    protected readonly canCompose: Signal<boolean> = computed((): boolean => this.session().canCompose() && !this.busy());
    /** The card of the local player is on its way: the composer gives way to its place */
    protected readonly composing: Signal<boolean> = computed((): boolean => this.canCompose() && this.turn() !== null);
    private readonly attacks: Signal<boolean> = computed((): boolean => {
        const phase: ThreeTaboosPhase | undefined = this.game()?.phase();
        return !this.busy() && (phase === ThreeTaboosPhase.ATTACK || phase === ThreeTaboosPhase.SPLITTING);
    });
    /** The local player attacks: its actions keep their place while they wait */
    protected readonly attacking: Signal<boolean> = computed((): boolean => this.attacks() && this.game()?.attacker() === this.session().myIndex());
    protected readonly defending: Signal<boolean> = computed((): boolean => this.attacks() && this.game()?.defender() === this.session().myIndex());
    protected readonly canAct: Signal<boolean> = computed((): boolean =>
        this.attacking() && this.session().canAttack() && this.readingLeft() === 0 && this.attackLeft() > 0);
    /** What the local player is asked to do, once it may */
    private readonly prompt: Signal<Prompt | null> = computed((): Prompt | null => {
        if (this.canCompose()) {
            return Prompt.COMPOSE;
        }
        return this.attacking() && this.readingLeft() === 0 ? Prompt.ATTACK : null;
    });
    /** The last seconds of the attack, as a screen reader tells them */
    protected readonly hurry: Signal<number | null> = computed((): number | null =>
        this.attacks() ? HURRY_TOLD.find((seconds: number) => this.attackLeft() <= seconds) ?? null : null);
    /** The trunks open, the last one opened last: read while the local player attacks only */
    protected readonly opened: Signal<ReadonlyArray<Trunk>> = computed((): ReadonlyArray<Trunk> => (this.game() as ThreeTaboosGameState).progress().open);

    /** A seated player starts a new match once the former one is over */
    private readonly mayRematch: Signal<boolean> = canRematchOf(this.session);
    protected readonly canRematch: Signal<boolean> = computed((): boolean => this.mayRematch() && !this.busy());

    /** The seat below is the one of the local player, else the first free one, else the second one */
    protected readonly bottomSeat: Signal<Readonly<SeatView>> = computed((): Readonly<SeatView> => this.seatView(this.session().tableSeats.bottomSeat()));
    protected readonly topSeat: Signal<Readonly<SeatView>> = computed((): Readonly<SeatView> => this.seatView(otherSeat(this.session().tableSeats.bottomSeat())));

    protected readonly result: Signal<Readonly<{ text: TranslatableText; won: boolean }> | null> = computed(() => {
        const result: ThreeTaboosResult | null = this.busy() ? null : this.session().played().result();
        const me: number | null = this.session().myIndex();
        return result === null ? null : { text: resultText(result, this.session().players()), won: me === null || me === result.winner };
    });

    /** The result a page just told, its match over live: the one of the history of the room is no feast */
    private readonly celebrated = signal<ThreeTaboosResult | null>(null);
    protected readonly celebrating: Signal<boolean> = computed((): boolean =>
        this.result()?.won === true && this.session().played().result() === this.celebrated());

    /** What the table waits for, or what the local player does */
    protected readonly status: Signal<TranslatableText> = computed((): TranslatableText => {
        const session: ThreeTaboosSession = this.session();
        const game: ThreeTaboosGameState | null = this.game();

        if (!session.started()) {
            return this.startStatus();
        }
        const held: Readonly<HeldReveal<SettledTurn>> | null = this.held();
        if (held !== null) {
            // A card missed: neither an attack nor an envelope
            return held.subject.taboos.length === 0
                ? { key: key(marker('table.status.missed', undefined, 'taboo')), params: { name: session.players()[otherSeat(held.subject.attacker)] } }
                : { key: key(marker('table.status.telling', undefined, 'taboo')) };
        }
        if (game !== null && session.over()) {
            return { key: key(marker('table.status.over', undefined, 'taboo')) };
        }
        // The local player to act reads its own prompt
        if (this.phase.waitingAway() && !this.canCompose()) {
            return { key: key(marker('table.status.away', undefined, 'taboo')), params: { names: session.awaitedAway().join(', ') } };
        }
        return game === null
            ? { key: key(marker('table.status.drawing', undefined, 'taboo')), params: { names: session.awaited().join(', ') } }
            : this.phaseStatus(game);
    });

    /** The events told: the ones after a turn the table holds wait for it, itself until it is told */
    private readonly told: Signal<ReadonlyArray<ThreeTaboosEvent>> = computed((): ReadonlyArray<ThreeTaboosEvent> => {
        const events: ReadonlyArray<ThreeTaboosEvent> = this.game()?.events() ?? [];
        const held: Readonly<HeldReveal<SettledTurn>> | null = this.held();
        if (held === null) {
            return events;
        }
        const settled: number = events.indexOf(held.subject);
        return events.slice(0, held.last ? settled + 1 : settled);
    });
    /** The events of the match, the latest first, the lines of each one in their order */
    public readonly history: Signal<ReadonlyArray<TranslatableText>> = computed((): ReadonlyArray<TranslatableText> => {
        const names: ReadonlyArray<string> = this.session().players();
        return [...this.told()].reverse().flatMap((event: ThreeTaboosEvent) => eventTexts(event, names, this.mask()));
    });
    /** What happened last */
    protected readonly last: Signal<TranslatableText | null> = computed((): TranslatableText | null => this.history()[0] ?? null);

    /** The result of each match over before the one in progress, by its number in the room, the latest first */
    public readonly pastResults: Signal<ReadonlyArray<Readonly<PastResult>>> = pastResultsOf(this.session, key(marker('table.match', undefined, 'taboo')), resultText);

    /** What the page reminds of above the chat, while a word may break a taboo */
    public readonly notice: Signal<Readonly<ChatNotice> | null> = computed((): Readonly<ChatNotice> | null =>
        this.attacks() ? { taboos: (this.turn() as TurnView).taboos, clock: (this.clockShown() as ClockView).text } : null);

    private readonly tableView: Signal<ElementRef<HTMLElement>> = viewChild.required('tableSection');
    private readonly moneyFlights: Signal<ChipFlightsComponent> = viewChild.required('moneyFlights');
    private readonly heardTable: Signal<Readonly<HeardTaboosTable>> = computed((): Readonly<HeardTaboosTable> => ({
        seatsTaken: this.session().tableSeats.seatsTaken(),
        turn: this.turn(),
        prompt: this.prompt(),
        result: this.busy() ? null : this.session().played().result(),
    }));
    /** The table the page heard last, in the match it showed: none until its session caught up with the history of the room */
    private heard: Readonly<{ session: ThreeTaboosSession; game: ThreeTaboosGameState | null; table: Readonly<HeardTaboosTable> }> | null = null;

    // Once the table shows a change applied live, it plays: its sounds, on a hidden page too, and the money moved flying over
    // it. A new match starts from an empty table
    private readonly plays = afterRenderEffect(() => {
        const session: ThreeTaboosSession = this.session();
        const game: ThreeTaboosGameState | null = this.game();
        const table: Readonly<HeardTaboosTable> = this.heardTable();
        const previous: typeof this.heard = this.heard;

        if (previous?.session !== session) {
            untracked(() => this.soundService.preload([SoundEffect.SEAT_TAKEN, SoundEffect.POKER_DEAL]));
            return;
        }
        this.heard = { session, game, table };
        const before: Readonly<HeardTaboosTable> = previous.game === game ? previous.table : { ...previous.table, turn: null, prompt: null, result: null };
        untracked(() => {
            tableSounds(before, table, session.myIndex()).forEach(({ effect, delay }: TimedSound) => this.soundService.play(effect, delay));
            if (before.result === null) {
                this.celebrated.set(table.result);
            }
            if (before.turn !== null && table.turn !== null && this.pageVisibility.visible()) {
                this.moneyFlights().launch(moneyTransfers(before.turn, table.turn).flatMap((transfer: MoneyTransfer) => this.flightsOf(transfer)));
            }
        });
    });

    public ngOnDestroy(): void {
        this.session().destroy();
    }

    /** The first player seated picked a setting: every page shows it */
    protected configure(): void {
        const { attacks, attackTime } = this.setupModel();
        this.session().configure({ attacks: Number(attacks), attackTime: Number(attackTime) });
    }

    protected compose(card: ComposedCard): void {
        void this.session().compose(card);
    }

    protected turnTrunk({ trunk, open }: TrunkView): void {
        if (open) {
            this.session().closeTrunk(trunk);
        } else {
            this.session().openTrunk(trunk);
        }
    }

    protected takeMoney({ trunk, amount }: Taking): void {
        this.session().takeFrom(trunk, amount);
    }

    protected finish(): void {
        this.session().finish();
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

    private seatView(seat: TableSeat): SeatView {
        const session: ThreeTaboosSession = this.session();
        const name: string | null = session.tableSeats.seats()[seat];
        const turn: Readonly<TurnView> | null = this.turn();
        const awaited: boolean = name !== null && !this.busy() && session.awaited().includes(name);
        const player: number = name === null ? -1 : session.players().indexOf(name);
        const said: string | undefined = name === null || this.hiddenAuthors().has(name) ? undefined : session.said().get(name);

        // Out of a match, or a player seated once it is over: it holds no money yet
        if (turn === null || player === -1) {
            return { seat, name, awaited, role: null, money: null, gain: null, outs: 0, said: null };
        }
        const role: TabooRole = player === turn.attacker ? TabooRole.ATTACKER : TabooRole.DEFENDER;
        return {
            seat,
            name,
            awaited,
            role: session.over() && !this.busy() ? null : role,
            money: turn.money[player as TableSeat],
            gain: (turn.gains as SeatPair<number> | null)?.[player as TableSeat] ?? null,
            outs: turn.outs[player as TableSeat],
            said: said === undefined ? null : this.mask()(said),
        };
    }

    /** Some money moved, in piles flying one after the other. None to or from a player whose seat is free already */
    private flightsOf({ amount, from, to }: MoneyTransfer): ReadonlyArray<ChipFlight> {
        const table: HTMLElement = this.tableView().nativeElement;
        const [start, end]: ReadonlyArray<Element | null> = [from, to].map((place: MoneyPlace) => table.querySelector(this.selectorOf(place)));
        if (start === null || end === null) {
            return [];
        }
        const origin: DOMRect = table.getBoundingClientRect();
        return pilesOf(amount).map((pile: number, index: number): ChipFlight =>
            ({ amount: pile, from: middle(start.getBoundingClientRect(), origin), to: middle(end.getBoundingClientRect(), origin), delay: index * PILE_DELAY }));
    }

    private selectorOf(place: MoneyPlace): string {
        if (typeof place === 'string') {
            return `[data-place="${ place }"]`;
        }
        return `#seat-${ this.bottomSeat().name === this.session().players()[place] ? 'bottom' : 'top' } [data-place="money"]`;
    }

    private startStatus(): TranslatableText {
        const session: ThreeTaboosSession = this.session();
        const seated: number = session.tableSeats.taken().length;
        return seated < session.rules.seats
            ? { key: key(marker('table.status.seated', undefined, 'taboo')), params: { count: seated } }
            : startText(session.matchStart);
    }

    private phaseStatus(game: ThreeTaboosGameState): TranslatableText {
        const session: ThreeTaboosSession = this.session();
        const attacker: string = session.attacker() as string;
        const defender: string = session.defender() as string;
        const isDefender: boolean = game.defender() === session.myIndex();

        if (session.secretsLost()) {
            return { key: key(marker('table.status.lost', undefined, 'taboo')) };
        }
        switch (game.phase()) {
            case ThreeTaboosPhase.COMPOSING:
                if (this.canCompose()) {
                    return { key: key(marker('table.status.compose', undefined, 'taboo')) };
                }
                return isDefender
                    ? { key: key(marker('table.status.sealing', undefined, 'taboo')) }
                    : { key: key(marker('table.status.composing', undefined, 'taboo')), params: { name: defender } };
            case ThreeTaboosPhase.ATTACK:
                return this.attackStatus(attacker, defender, isDefender);
            case ThreeTaboosPhase.SPLITTING:
                return { key: key(marker('table.status.splitting', undefined, 'taboo')), params: { name: defender } };
            default:
                return { key: key(marker('table.status.revealing', undefined, 'taboo')), params: { name: defender } };
        }
    }

    private attackStatus(attacker: string, defender: string, isDefender: boolean): TranslatableText {
        // Its seconds on the clock only: a screen reader would tell each one over the card
        if (this.readingLeft() > 0) {
            return { key: key(marker('table.status.read', undefined, 'taboo')) };
        }
        if (this.attacking()) {
            return { key: key(marker('table.status.attack', undefined, 'taboo')) };
        }
        return isDefender
            ? { key: key(marker('table.status.defend', undefined, 'taboo')), params: { name: attacker } }
            : { key: key(marker('table.status.attacking', undefined, 'taboo')), params: { attacker, defender } };
    }
}

/** What the table tells of a turn at a step of its reveal: the whole of it once it was told */
function stageOf(held: Readonly<HeldReveal<SettledTurn>> | null): RevealStage {
    if (held === null || held.last) {
        return RevealStage.SETTLED;
    }
    return held.step === 0 ? RevealStage.SUSPENSE : RevealStage.OPENED;
}
