import { Component, computed, effect, inject, InjectionToken, input, linkedSignal, OnDestroy, output, Signal, untracked, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { disabled, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { canRematchOf, pastResultsOf, watchMatch } from '@app/modules/commit-reveal/helpers/commit-reveal-table.helper';
import { phaseClock, PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { clockText, setupTimeOptions } from '@app/modules/commit-reveal/helpers/table-texts.helper';
import { ChoiceFieldComponent, ChoiceOption } from '@app/modules/form/choice-field/choice-field.component';
import { MatchSetupComponent } from '@app/modules/game-table/components/match-setup/match-setup.component';
import { secondsLeft } from '@app/modules/game-table/helpers/real-time-clock.helper';
import { startText } from '@app/modules/game-table/helpers/start-text.helper';
import { PrivateConversation } from '@app/modules/private-conversations/classes/private-conversation';
import { PrivateConversations } from '@app/modules/private-conversations/classes/private-conversations';
import { PrivatePayloads } from '@app/modules/private-conversations/classes/private-messages';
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
import { DeviceReading } from '../../classes/checks/check-room';
import { InfectionPayloads } from '../../classes/game-sessions/infection-messages';
import { InfectionSession, InfectionSessionOptions } from '../../classes/game-sessions/infection-session';
import { ClosedRoom } from '../../classes/rooms/closed-room';
import { ContactBoard, ContactInProgress, ContactRequest, isOver } from '../../classes/rules/contact-board';
import { MeetingPlace } from '../../classes/rules/meeting-place';
import { CheckVisit, InfectionEvent, InfectionEventKind, InfectionGameState, InfectionPhase, InfectionResult } from '../../classes/rules/infection-game-state';
import { InfectionSetup, VictoryRule } from '../../classes/rules/infection-rules';
import { IsolatedRooms, Stay } from '../../classes/rules/isolated-rooms';
import { Standing } from '../../classes/rules/standings';
import { hallClock } from '../../helpers/hall-clock';
import { eventTexts, firstInfectedNames, firstInfectedText, matchTime, notebookText, stateText, victoryText } from '../../helpers/infection-texts.helper';
import { stateReveal, StateReveal } from '../../helpers/state-reveal';
import { HeardInfectionTable, tableSounds } from '../../helpers/table-sound.helper';
import { CheckRoomState, InfectionCheckRoomComponent } from '../infection-check-room/infection-check-room.component';
import { DeviceView, InfectionDeviceComponent } from '../infection-device/infection-device.component';
import { InfectionNotebookComponent } from '../infection-notebook/infection-notebook.component';
import { InfectionRoomComponent, IsolatedRoomView } from '../infection-room/infection-room.component';
import { ContactSlot, InfectionSeatComponent } from '../infection-seat/infection-seat.component';

/** The options of the session of the table: the rules of the game, a small group for the specs */
export const INFECTION_SESSION_OPTIONS = new InjectionToken<InfectionSessionOptions>('INFECTION_SESSION_OPTIONS', { factory: (): InfectionSessionOptions => ({}) });

/** The seconds left from which the table tells the match ends */
const HURRY_TIME: number = 10;

/** A seat of the table, as it shows */
interface SeatView {
    readonly seat: number;
    readonly name: string | null;
    /** The index of its player in the match, -1 out of it */
    readonly player: number;
    readonly away: boolean;
    readonly checking: boolean;
    readonly isolated: number | null;
    readonly contact: ContactSlot;
    readonly contacts: number | null;
    readonly withMe: number | null;
    readonly state: TranslatableText | null;
    readonly infected: boolean;
    readonly first: boolean;
    readonly winning: boolean;
}

/** The check room, as it shows */
interface CheckRoomView {
    readonly state: CheckRoomState;
    readonly name: string;
    readonly left: number;
    readonly timeLeft: number;
}

/** A line of the standings, once the match is over */
interface StandingView {
    readonly name: string;
    /** None for a player out of the ranking */
    readonly place: number | null;
    readonly state: TranslatableText;
    readonly winner: boolean;
}

/** The end of the match, for the local player */
interface WinnersView {
    readonly text: TranslatableText;
    readonly tone: 'win' | 'loss' | 'draw';
}

/** The settings, as the choice fields hold them */
type SetupModel = Readonly<{ length: string; victory: VictoryRule; threshold: string }>;

/**
 * The table of the Infection Game: the hall, its check room, the device of the local player and the isolated rooms, then the
 * players and the contact each one offers. It holds the private conversations of the room, one for each closed room. The
 * players act at any time: the match has no turn, its clock is the one of the chain. Once it is over, the devices open one
 * after the other. Before the match, the first player seated picks its settings
 */
@Component({
    selector: 'app-infection-table',
    templateUrl: './infection-table.component.html',
    imports: [
        ChoiceFieldComponent, InfectionCheckRoomComponent, InfectionDeviceComponent, InfectionNotebookComponent, InfectionRoomComponent, InfectionSeatComponent, MatButtonModule,
        MatchSetupComponent, SteadyHeightDirective, TranslocoDirective, TranslocoPipe,
    ],
    // The panel of the room narrows the table, not the window: the table lays itself out by its own width
    host: { class: '@container block max-w-[1100px] mx-auto px-4' },
})
export class InfectionTableComponent implements OnDestroy {
    public readonly room = input.required<Room<InfectionPayloads & PrivatePayloads>>();
    /** The conversation the local player asks for, by its id: the panel of the room shows it */
    public readonly talk = output<string>();
    private readonly options: InfectionSessionOptions = inject(INFECTION_SESSION_OPTIONS);
    private readonly soundService: SoundService = inject(SoundService);

    protected readonly session: Signal<InfectionSession> = computed((): InfectionSession => {
        const room: Room<InfectionPayloads> = this.room();

        // The session state is made of signals, it must not become a dependency: only a new room recreates the session
        return untracked(() => new InfectionSession(room, this.options));
    });
    /** The private conversations of the room, for its life: the page offers them in the panel of the room */
    public readonly conversations: Signal<PrivateConversations> = computed((): PrivateConversations => {
        const room: Room<PrivatePayloads> = this.room();
        return untracked(() => new PrivateConversations(room));
    });
    /** The local player plays the match: leaving the page asks to confirm */
    protected readonly inMatch: Signal<boolean> = watchMatch(this.session);

    protected readonly game: Signal<InfectionGameState | null> = computed((): InfectionGameState | null => this.session().game());
    /** The local player among the ones of the match, null for a spectator */
    private readonly me: Signal<number | null> = computed((): number | null => this.session().myIndex());

    /** The settings of the match, as the choice fields hold them: the first player seated picks them, the others read them */
    private readonly setupModel: WritableSignal<SetupModel> = linkedSignal((): SetupModel => {
        const { length, victory, threshold }: Readonly<InfectionSetup> = this.session().matchStart.shownSetup();
        return { length: String(length), victory, threshold: String(threshold) };
    });
    protected readonly setupForm = form(this.setupModel, (path) => {
        disabled(path, { when: () => !this.session().matchStart.canPick() });
        // The ranking alone counts no vaccines to reach
        disabled(path.threshold, { when: ({ valueOf }) => valueOf(path.victory) === VictoryRule.RANKING });
    }, { name: 'infection-setup' });
    protected readonly lengths: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        setupTimeOptions(this.session().rules.lengths));
    protected readonly victories: ReadonlyArray<Readonly<ChoiceOption>> = [
        { value: VictoryRule.THRESHOLD, label: { key: this.key(marker('table.start.victories.threshold', undefined, 'infection')) } },
        { value: VictoryRule.HALF, label: { key: this.key(marker('table.start.victories.half', undefined, 'infection')) } },
        { value: VictoryRule.RANKING, label: { key: this.key(marker('table.start.victories.ranking', undefined, 'infection')) } },
    ];
    protected readonly thresholds: Signal<ReadonlyArray<Readonly<ChoiceOption>>> = computed((): ReadonlyArray<Readonly<ChoiceOption>> =>
        this.session().rules.thresholds.map((threshold: number): ChoiceOption =>
            ({ value: String(threshold), label: { key: this.key(marker('table.start.vaccines', undefined, 'infection')), params: { count: threshold } } })));

    /** The time of the chain, while the players meet */
    private readonly now: Signal<number> = hallClock(this.session);
    /** The seconds left to meet, null out of a match */
    private readonly matchLeft: Signal<number | null> = computed((): number | null => {
        const game: InfectionGameState | null = this.game();
        return game?.phase() === InfectionPhase.PLAYING ? secondsLeft(game.startedAt, game.setup.length, this.now()) : null;
    });
    /** The players meet: once the time is over, the chain closes the match with the next message */
    protected readonly meeting: Signal<boolean> = computed((): boolean => (this.matchLeft() ?? 0) > 0);

    /** The clock of the draw before the match, and of the devices opened after it */
    protected readonly phase: PhaseClock = phaseClock(this.session);
    protected readonly clockShown: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const left: number | null = this.matchLeft();
        return left === null ? this.phase.text() : clockText(left);
    });
    protected readonly clockLow: Signal<boolean> = computed((): boolean => {
        const left: number | null = this.matchLeft();
        return left === null ? this.phase.low() : left <= HURRY_TIME;
    });
    /** The part of the time left, from 1 to 0, read with the clock shown only */
    protected readonly timeLeft: Signal<number> = computed((): number =>
        Math.min(1, (this.matchLeft() ?? this.phase.left() as number) / this.session().phaseTime()));

    /** The devices opened once the match is over, one after the other */
    protected readonly reveal: StateReveal = stateReveal(this.session);

    /** The contacts waiting for their answer where the local player is, their time not over, read while the players meet */
    private readonly requests: Signal<ReadonlyArray<ContactRequest>> = computed((): ReadonlyArray<ContactRequest> => {
        const askTime: number = this.session().rules.askTime;
        return (this.session().board() as ContactBoard).requests().filter(({ askedAt }: ContactRequest) => !isOver(askedAt, askTime, this.now()));
    });
    /** The stay in progress in the check room, its time not over */
    private readonly visit: Signal<Readonly<CheckVisit> | null> = computed((): Readonly<CheckVisit> | null => {
        const visit: CheckVisit | null = this.game()?.visit() ?? null;
        return visit !== null && this.meeting() && this.visitLeft(visit) > 0 ? visit : null;
    });
    /** The local player is in the check room, its device not read yet */
    private readonly isReading: Signal<boolean> = computed((): boolean => {
        const visit: Readonly<CheckVisit> | null = this.visit();
        return visit?.readAt === null && visit.player === this.me();
    });
    /** The contact the local player makes, its time not over, read by a player while the players meet */
    private readonly myContact: Signal<ContactInProgress | null> = computed((): ContactInProgress | null => {
        const contact: ContactInProgress | undefined = (this.session().board() as ContactBoard).contactOf(this.me() as number);
        return contact === undefined || isOver(contact.acceptedAt, this.session().rules.contactTime, this.now()) ? null : contact;
    });

    protected readonly canMove: Signal<boolean> = computed((): boolean => this.session().canMove() && this.meeting());
    /** The isolated room of the local player, from 0, null in the hall or for a spectator */
    private readonly myPlace: Signal<number | null> = computed((): number | null => this.placeOf(this.me()));
    /** Its page lacks the key of an envelope of its closed room: it follows it no more */
    private readonly isLost: Signal<boolean> = computed((): boolean => this.session().myRoom()?.readable() === false);
    protected readonly canHeal: Signal<boolean> = computed((): boolean => {
        const me: number | null = this.me();
        const place: MeetingPlace = this.session().myRoom() ?? this.game() as InfectionGameState;
        return me !== null && this.canMove() && this.myContact() === null && !this.isReading() && !this.isLost() && place.healings.canHeal(me);
    });
    /** The local player used its single check */
    protected readonly checked: Signal<boolean> = computed((): boolean => {
        const me: number | null = this.me();
        return me !== null && this.game()?.checked().includes(me) === true;
    });
    protected readonly canEnter: Signal<boolean> = computed((): boolean => this.canMove()
        && this.visit() === null && !this.checked() && this.myContact() === null && this.isInHall(this.me() as number));
    protected readonly checkRoom: Signal<Readonly<CheckRoomView>> = computed((): Readonly<CheckRoomView> => {
        const visit: Readonly<CheckVisit> | null = this.visit();
        if (visit === null) {
            return { state: CheckRoomState.FREE, name: '', left: 0, timeLeft: 0 };
        }
        const { checkTime, readingTime } = this.session().rules;
        const left: number = this.visitLeft(visit);
        const mine: CheckRoomState = visit.readAt === null ? CheckRoomState.READING : CheckRoomState.READ;
        return {
            state: visit.player === this.me() ? mine : CheckRoomState.HELD,
            name: this.session().players()[visit.player],
            left,
            timeLeft: left / (visit.readAt === null ? checkTime : readingTime),
        };
    });
    /** The isolated rooms: a match of 5 players has a single one */
    protected readonly isolatedRooms: Signal<ReadonlyArray<Readonly<IsolatedRoomView>>> = computed((): ReadonlyArray<Readonly<IsolatedRoomView>> => {
        const { rooms }: InfectionGameState = this.game() as InfectionGameState;
        return Array.from({ length: rooms.count }, (_, room: number) => this.roomView(rooms, room));
    });
    protected readonly rooms = CheckRoomState;
    protected readonly phases = InfectionPhase;

    /** What the local player knows of its device */
    protected readonly device: Signal<Readonly<DeviceView>> = computed((): Readonly<DeviceView> => {
        const reading: DeviceReading | null = this.session().reading();
        if (reading === null) {
            // Its page lost what it read, or read nothing before it left: in the check room, it may still read it
            return this.checked() && this.visit()?.player !== this.me()
                ? { state: null, infected: false, note: { key: this.key(marker('table.device.unread', undefined, 'infection')) } }
                : { state: null, infected: false, note: { key: this.key(marker('table.device.unknown', undefined, 'infection')) } };
        }
        if (reading.state === null) {
            return { state: null, infected: false, note: { key: this.key(marker('table.device.forged', undefined, 'infection')) } };
        }
        const checkedAt: number = this.checks()[reading.visit].at;
        const since: ReadonlyArray<InfectionEvent> = this.myEvents().slice(this.myEvents().indexOf(this.checks()[reading.visit]) + 1);
        const count = (kind: InfectionEventKind): number => since.filter((event: InfectionEvent) => event.kind === kind).length;
        return {
            state: stateText(reading.state),
            infected: reading.state.infected,
            note: {
                key: this.key(marker('table.device.read', undefined, 'infection')),
                params: { time: matchTime(checkedAt), contacts: count(InfectionEventKind.CONTACT), healings: count(InfectionEventKind.HEALING) },
            },
        };
    });
    /** The local player agrees to end the match */
    protected readonly agreeing: Signal<boolean> = computed((): boolean => {
        const me: number | null = this.me();
        return me !== null && this.game()?.agreeing().includes(me) === true;
    });

    private readonly events: Signal<ReadonlyArray<InfectionEvent>> = computed((): ReadonlyArray<InfectionEvent> => this.game()?.events() ?? []);
    /** The events the local player knows: the ones of its closed rooms too, each page knowing them all once the match is over */
    private readonly knownEvents: Signal<ReadonlyArray<InfectionEvent>> = computed((): ReadonlyArray<InfectionEvent> => {
        const inside: ReadonlyMap<number, ReadonlyArray<InfectionEvent>> = this.game()?.result()?.world ? new Map() : this.session().roomEvents();
        return this.events().flatMap((event: InfectionEvent): ReadonlyArray<InfectionEvent> =>
            event.kind === InfectionEventKind.STAY ? [event, ...inside.get(event.stay) ?? []] : [event]);
    });
    /** The entries of the check room, by the rank of their stay */
    private readonly checks: Signal<ReadonlyArray<InfectionEvent>> = computed((): ReadonlyArray<InfectionEvent> =>
        this.events().filter(({ kind }: InfectionEvent) => kind === InfectionEventKind.CHECK));
    /** The events of the local player */
    private readonly myEvents: Signal<ReadonlyArray<InfectionEvent>> = computed((): ReadonlyArray<InfectionEvent> =>
        this.knownEvents().filter((event: InfectionEvent) => playersOf(event).includes(this.me() as number)));
    /** What the local player did, and what it read of its device: none for a spectator */
    protected readonly notebook: Signal<ReadonlyArray<TranslatableText>> = computed((): ReadonlyArray<TranslatableText> => {
        const reading: DeviceReading | null = this.session().reading();
        return this.myEvents().map((event: InfectionEvent): TranslatableText => {
            const partner: number | undefined = playersOf(event).find((player: number) => player !== this.me());
            const isRead: boolean = reading !== null && this.checks()[reading.visit] === event;
            return notebookText(event, partner === undefined ? '' : this.session().players()[partner], isRead ? (reading as DeviceReading).state : null);
        }).reverse();
    });
    /** The latest event of the hall, for every page, or of the closed room of the local player */
    protected readonly lastEvent: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const inside: ReadonlyArray<InfectionEvent> = this.session().myRoom()?.events() ?? [];
        return eventTexts(inside.length > 0 ? inside : this.events(), this.session().players(), null).at(-1) ?? null;
    });

    /** What the match is played with: the first infected, then who wins */
    protected readonly terms: Signal<ReadonlyArray<Readonly<{ id: string; text: TranslatableText }>>> = computed(() => {
        const session: InfectionSession = this.session();
        const setup: Readonly<InfectionSetup> | null = session.setup();
        return setup === null ? [] : [
            { id: 'first-infected', text: firstInfectedText(session.rules, session.players().length) },
            { id: 'victory', text: victoryText(setup) },
        ];
    });

    /** The seats, from the one of the local player, a spectator seeing the table from the first free seat */
    private readonly seats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => {
        const { seats, seatOrder, mySeat }: InfectionSession['tableSeats'] = this.session().tableSeats;
        // The seats open as the match ends, which turns the table of a spectator: once the devices are open
        const order: ReadonlyArray<number> = this.reveal.busy() && mySeat() === null ? seats().map((_, seat: number) => seat) : seatOrder();
        return order.map((seat: number) => this.seatView(seat, seats()[seat]));
    });
    /** The other seats, then the one of the local player, below them */
    protected readonly otherSeats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => this.seats().slice(1));
    protected readonly bottomSeat: Signal<Readonly<SeatView>> = computed((): Readonly<SeatView> => this.seats()[0]);

    /** The first infected, told once the match is over */
    protected readonly firstInfected: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const world: ReadonlyArray<number> | null = this.reveal.firstTold() ? (this.game()?.result()?.world ?? null) : null;
        return world === null ? null : firstInfectedNames(world, this.session().players());
    });
    protected readonly standings: Signal<ReadonlyArray<Readonly<StandingView>>> = computed((): ReadonlyArray<Readonly<StandingView>> => {
        const result: InfectionResult | null = this.reveal.result();
        const names: ReadonlyArray<string> = this.session().players();
        if (!result?.world) {
            return [];
        }
        return [
            ...result.standings.map(({ player, place, state, winner }: Standing): StandingView => ({ name: names[player], place, state: stateText(state), winner })),
            ...names.flatMap((name: string, player: number): ReadonlyArray<StandingView> => {
                const text: TranslatableText | null = this.unrankedText(result, player);
                return text === null ? [] : [{ name, place: null, state: text, winner: false }];
            }),
        ];
    });
    /** The winners, once the devices are open: a loss for the other players only, a spectator seeing them win */
    protected readonly winners: Signal<Readonly<WinnersView> | null> = computed((): Readonly<WinnersView> | null => {
        const result: InfectionResult | null = this.reveal.result();
        const me: number | null = this.me();
        if (result === null) {
            return null;
        }
        const winners: ReadonlyArray<number> = winnersOf(result);
        if (winners.length === 0) {
            return { text: { key: this.key(marker('table.result.closed', undefined, 'infection')) }, tone: 'draw' };
        }
        return {
            text: { key: this.key(marker('table.result.winners', undefined, 'infection')), params: { count: winners.length, names: this.names(winners, this.session().players()) } },
            tone: me === null || winners.includes(me) ? 'win' : 'loss',
        };
    });

    /** A seated player starts a new match once the former one is over */
    private readonly mayRematch: Signal<boolean> = canRematchOf(this.session);
    protected readonly canRematch: Signal<boolean> = computed((): boolean => this.mayRematch() && !this.reveal.busy());

    /** What the table waits for, or what the local player may do */
    protected readonly status: Signal<TranslatableText> = computed((): TranslatableText => {
        const session: InfectionSession = this.session();
        const game: InfectionGameState | null = this.game();

        if (!session.started()) {
            return this.startStatus();
        }
        if (session.secretsLost() && !session.over()) {
            return { key: this.key(marker('table.status.lost', undefined, 'infection')) };
        }
        if (game === null) {
            return this.phase.waitingAway()
                ? this.awayStatus()
                : { key: this.key(marker('table.status.drawing', undefined, 'infection')), params: { names: session.awaited().join(', ') } };
        }
        if (this.meeting()) {
            return this.me() === null ? { key: this.key(marker('table.status.watching', undefined, 'infection')) } : this.meetingStatus();
        }
        if (session.over() && !this.reveal.busy()) {
            return { key: this.key(marker('table.status.over', undefined, 'infection')) };
        }
        return this.phase.waitingAway() ? this.awayStatus() : { key: this.key(marker('table.status.opening', undefined, 'infection')) };
    });

    /** The events of the match, the latest first: what they did is told once it is over */
    public readonly history: Signal<ReadonlyArray<TranslatableText>> = computed((): ReadonlyArray<TranslatableText> => {
        const first: TranslatableText | null = this.firstInfected();
        const texts: ReadonlyArray<TranslatableText> = eventTexts(this.events(), this.session().players(), this.reveal.result());
        return [...first === null ? [] : [first], ...texts].reverse();
    });

    /** The result of each match over before the one in progress, by its number in the room, the latest first */
    public readonly pastResults: Signal<ReadonlyArray<Readonly<PastResult>>> = pastResultsOf(this.session, this.key(marker('table.match', undefined, 'infection')),
        (result: InfectionResult, players: ReadonlyArray<string>): TranslatableText => {
            const winners: ReadonlyArray<number> = winnersOf(result);
            return winners.length === 0
                ? { key: this.key(marker('table.pastClosed', undefined, 'infection')) }
                : { key: this.key(marker('table.past', undefined, 'infection')), params: { count: winners.length, names: this.names(winners, players) } };
        });

    // The table as the page last heard it, once its session applies live messages
    private liveSession: InfectionSession | null = null;
    private heard: Readonly<{ session: InfectionSession; game: InfectionGameState | null; table: Readonly<HeardInfectionTable> }> | null = null;
    private readonly heardTable: Signal<Readonly<HeardInfectionTable>> = computed((): Readonly<HeardInfectionTable> => {
        const game: InfectionGameState | null = this.game();
        // Once the meetings are over, every page learns the contacts of the closed rooms
        const isMeeting: boolean = game?.phase() === InfectionPhase.PLAYING;
        return {
            seatsTaken: this.session().tableSeats.seatsTaken(),
            asked: isMeeting && this.me() !== null ? this.requests().filter(({ to }: ContactRequest) => to === this.me()) : [],
            contacts: isMeeting ? this.knownEvents().filter(({ kind }: InfectionEvent) => kind === InfectionEventKind.CONTACT).length : 0,
            stays: game?.rooms.stays().length ?? 0,
            // None opens in a match nobody could open
            opened: game?.result()?.world ? this.reveal.opened() : 0,
            end: this.winners()?.tone ?? null,
        };
    });

    // A session catches up with the history of the room before its first live message: the table hears the changes from there
    private readonly catchingUp = toObservable(this.session).pipe(
        switchMap((session: InfectionSession) => session.caughtUp.pipe(map(() => session))),
        takeUntilDestroyed(),
    ).subscribe((session: InfectionSession) => {
        this.liveSession = session;
        this.heard = { session, game: session.game(), table: this.heardTable() };
    });

    // A change of the table plays its sounds on every page, a hidden one included: a new match starts from an empty one
    private readonly sounds = effect(() => {
        const session: InfectionSession = this.session();
        const game: InfectionGameState | null = this.game();
        const table: Readonly<HeardInfectionTable> = this.heardTable();
        const previous: typeof this.heard = this.heard;
        this.heard = { session, game, table };
        if (previous?.session !== session) {
            this.soundService.preload([SoundEffect.SEAT_TAKEN, SoundEffect.DEVICE_ASKED, SoundEffect.DEVICE_BEEP, SoundEffect.DOOR_CLOSED]);
        }
        if (this.liveSession !== session || previous?.session !== session) {
            return;
        }
        const before: Readonly<HeardInfectionTable> = previous.game === game ? previous.table : { ...previous.table, asked: [], contacts: 0, stays: 0, opened: 0, end: null };
        untracked(() => tableSounds(before, table).forEach((sound: OneShotSoundEffect) => this.soundService.play(sound)));
    });

    // The players away the local player told as it agreed to end the match: once others leave, its page tells them, for the
    // match to end without them
    private toldAway: string = '';
    private readonly agreement = effect(() => {
        const away: string = this.session().awayPlayers().join('|');
        if (!this.agreeing()) {
            this.toldAway = away;
        } else if (this.canMove() && this.session().isHistoryApplied() && away !== this.toldAway) {
            untracked(() => this.agree(true));
        }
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

    /** The first player seated picked a setting: every page shows it */
    protected configure(): void {
        const { length, victory, threshold }: SetupModel = this.setupModel();
        this.session().configure({ length: Number(length), victory, threshold: Number(threshold) });
    }

    protected ask(player: number): void {
        void this.session().askContact(player);
    }

    protected withdraw(): void {
        this.session().withdrawContact();
    }

    /** The player of a seat asks for a contact: accepted */
    protected accept(player: number): void {
        void this.session().acceptContact(this.requestFrom(player) as number);
    }

    protected refuse(player: number): void {
        this.session().refuseContact(this.requestFrom(player) as number);
    }

    protected heal(): void {
        this.session().heal();
    }

    protected enter(): void {
        this.session().enterCheck();
    }

    protected leaveCheck(): void {
        this.session().leaveCheck();
    }

    /** @param room null for the hall */
    protected enterRoom(room: number | null): void {
        this.session().enterRoom(room);
    }

    protected closeRoom(): void {
        this.session().closeRoom();
    }

    /** The local player asks for the conversation of its closed room, the only one of its own open */
    protected showTalk(): void {
        const name: string = this.session().players()[this.me() as number];
        const mine: Readonly<PrivateConversation> | undefined = this.session().conversations()
            .find(({ open, members }: Readonly<PrivateConversation>) => open && members.includes(name));
        this.talk.emit((mine as Readonly<PrivateConversation>).id);
    }

    protected agree(agreed: boolean): void {
        this.toldAway = this.session().awayPlayers().join('|');
        this.session().agreeToEnd(agreed);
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

    /** The seconds left to a stay in the check room */
    private visitLeft({ enteredAt, readAt }: Readonly<CheckVisit>): number {
        const { checkTime, readingTime } = this.session().rules;
        const left: number = secondsLeft(enteredAt, checkTime, this.now());
        return readAt === null ? left : Math.min(left, secondsLeft(readAt, readingTime, this.now()));
    }

    /** The contact a player asks the local one for */
    private requestFrom(player: number): number | undefined {
        return this.requests().find(({ from, to }: ContactRequest) => from === player && to === this.me())?.id;
    }

    /** The isolated room of a player, null in the hall, or for no player */
    private placeOf(player: number | null): number | null {
        return player === null ? null : this.game()?.rooms.places()[player] ?? null;
    }

    /** A player is in the hall, its device known by every page: it left no closed room a moment ago */
    private isInHall(player: number): boolean {
        return this.placeOf(player) === null && !(this.game() as InfectionGameState).rooms.unsettled().has(player);
    }

    /** The local player may meet a player where it is: in its closed room, or both in the hall */
    private isMet(player: number): boolean {
        const room: ClosedRoom | null = this.session().myRoom();
        return room === null
            ? this.isInHall(player) && this.isInHall(this.me() as number)
            : room.readable() && room.stay.players.includes(player);
    }

    private roomView(rooms: IsolatedRooms, room: number): IsolatedRoomView {
        const { roomTime, roomPlaces } = this.session().rules;
        const players: ReadonlyArray<number> = rooms.playersIn(room);
        const stay: Stay | undefined = rooms.stayIn(room);
        const left: number = stay === undefined ? 0 : secondsLeft(stay.closedAt, roomTime, this.now());
        const mine: boolean = this.myPlace() === room;
        // Not in the check room, nor while it makes a contact of the hall
        const canMove: boolean = this.canMove() && this.visit()?.player !== this.me();
        return {
            names: players.map((player: number) => this.session().players()[player]),
            closed: stay !== undefined,
            left,
            timeLeft: left / roomTime,
            mine,
            canEnter: canMove && this.myContact() === null && stay === undefined && players.length < roomPlaces,
            canClose: canMove && mine && rooms.canClose(this.me() as number),
            canLeave: canMove,
        };
    }

    private slotOf(player: number, away: boolean): ContactSlot {
        const me: number | null = this.me();
        if (me === null || player === -1 || player === me || this.game()?.phase() !== InfectionPhase.PLAYING) {
            return ContactSlot.NONE;
        }
        if (!this.meeting()) {
            return ContactSlot.CLOSED;
        }
        const mine: ContactInProgress | null = this.myContact();
        if (mine !== null) {
            return mine.from === player || mine.to === player ? ContactSlot.MAKING : ContactSlot.CLOSED;
        }
        if (away || !this.isMet(player) || [me, player].includes(this.visit()?.player ?? -1)) {
            return ContactSlot.CLOSED;
        }
        if (this.requestFrom(player) !== undefined) {
            return ContactSlot.ASKING;
        }
        if (this.requests().some(({ from, to }: ContactRequest) => from === me && to === player)) {
            return ContactSlot.ASKED;
        }
        return (this.session().board() as ContactBoard).isRefused(me, player, this.now()) ? ContactSlot.REFUSED : ContactSlot.FREE;
    }

    private seatView(seat: number, name: string | null): SeatView {
        const session: InfectionSession = this.session();
        const game: InfectionGameState | null = this.game();
        const player: number = name === null || game === null ? -1 : session.players().indexOf(name);
        const away: boolean = name !== null && session.awayPlayers().includes(name);
        if (player === -1) {
            return {
                seat, name, player, away, checking: false, isolated: null, contact: ContactSlot.NONE, contacts: null, withMe: null, state: null, infected: false, first: false, winning: false,
            };
        }

        const me: number | null = this.me();
        const contacts: ReadonlyArray<InfectionEvent> = this.knownEvents().filter((event: InfectionEvent) =>
            event.kind === InfectionEventKind.CONTACT && playersOf(event).includes(player));
        // Open in turn once the match is over
        const result: InfectionResult | null = player < this.reveal.opened() ? (game as InfectionGameState).result() : null;
        const standing: Standing | undefined = result?.standings.find((other: Standing) => other.player === player);
        const unranked: TranslatableText | null = result === null ? null : this.unrankedText(result, player);

        return {
            seat,
            name,
            player,
            away,
            checking: this.visit()?.player === player,
            isolated: this.placeOf(player),
            contact: this.slotOf(player, away),
            contacts: contacts.length,
            withMe: me === null || me === player ? null : contacts.filter((event: InfectionEvent) => playersOf(event).includes(me)).length,
            state: standing === undefined ? unranked : stateText(standing.state),
            infected: standing?.state.infected ?? unranked !== null,
            first: this.reveal.firstTold() && (game as InfectionGameState).result()?.world?.includes(player) === true,
            winning: this.reveal.result()?.standings.some((other: Standing) => other.player === player && other.winner) === true,
        };
    }

    private startStatus(): TranslatableText {
        const session: InfectionSession = this.session();
        const seated: number = session.tableSeats.taken().length;

        return seated < session.rules.minPlayers
            ? { key: this.key(marker('table.status.seats', undefined, 'infection')), params: { count: seated, min: session.rules.minPlayers } }
            : startText(session.matchStart);
    }

    /** What the local player is at, while the players meet */
    private meetingStatus(): TranslatableText {
        const names: ReadonlyArray<string> = this.session().players();
        const me: number | null = this.me();
        const contact: ContactInProgress | null = this.myContact();
        // The seat of a player away offers no contact
        const isThere = (player: number): boolean => !this.session().awayPlayers().includes(names[player]);
        const asking: ReadonlyArray<number> = this.requests().filter(({ from, to }: ContactRequest) => to === me && isThere(from)).map(({ from }: ContactRequest) => from);
        const asked: ContactRequest | undefined = this.requests().find(({ from, to }: ContactRequest) => from === me && isThere(to));

        if (contact !== null) {
            return { key: this.key(marker('table.status.making', undefined, 'infection')), params: { name: names[contact.from === me ? contact.to : contact.from] } };
        }
        if (this.visit()?.player === me) {
            return this.isReading()
                ? { key: this.key(marker('table.status.reading', undefined, 'infection')) }
                : { key: this.key(marker('table.status.inRoom', undefined, 'infection')) };
        }
        if (this.isLost()) {
            return { key: this.key(marker('table.status.roomLost', undefined, 'infection')) };
        }
        if (asking.length > 0) {
            return { key: this.key(marker('table.status.asking', undefined, 'infection')), params: { count: asking.length, names: this.names(asking, names) } };
        }
        if (this.clockLow()) {
            return { key: this.key(marker('table.status.hurry', undefined, 'infection')) };
        }
        if (asked !== undefined) {
            return { key: this.key(marker('table.status.asked', undefined, 'infection')), params: { name: names[asked.to] } };
        }
        if (this.session().myRoom() !== null) {
            return { key: this.key(marker('table.status.roomClosed', undefined, 'infection')) };
        }
        if ((this.game() as InfectionGameState).rooms.unsettled().has(me as number)) {
            return { key: this.key(marker('table.status.roomLeft', undefined, 'infection')) };
        }
        if (this.myPlace() !== null) {
            return { key: this.key(marker('table.status.roomOpen', undefined, 'infection')) };
        }
        return this.checked()
            ? { key: this.key(marker('table.status.meet', undefined, 'infection')) }
            : { key: this.key(marker('table.status.meetOrCheck', undefined, 'infection')) };
    }

    private awayStatus(): TranslatableText {
        return { key: this.key(marker('table.status.away', undefined, 'infection')), params: { names: this.session().awaitedAway().join(', ') } };
    }

    /** Why a player is out of the ranking, null for the others */
    private unrankedText({ cheaters, unverified }: InfectionResult, player: number): TranslatableText | null {
        if (cheaters.includes(player)) {
            return { key: this.key(marker('table.result.cheater', undefined, 'infection')) };
        }
        return unverified.includes(player) ? { key: this.key(marker('table.result.unverified', undefined, 'infection')) } : null;
    }

    private names(players: ReadonlyArray<number>, names: ReadonlyArray<string>): string {
        return players.map((player: number) => names[player]).join(', ');
    }

    private key(key: string): string {
        return scopedKey(TranslationScope.INFECTION, key);
    }
}

/** The players of an event */
function playersOf(event: InfectionEvent): ReadonlyArray<number> {
    switch (event.kind) {
        case InfectionEventKind.CONTACT:
        case InfectionEventKind.ABANDONED:
            return [event.first, event.second];
        case InfectionEventKind.STAY:
            return event.players;
        case InfectionEventKind.ENDED:
            return [];
        default:
            return [event.player];
    }
}

function winnersOf({ standings }: InfectionResult): ReadonlyArray<number> {
    return standings.filter(({ winner }: Standing) => winner).map(({ player }: Standing) => player);
}
