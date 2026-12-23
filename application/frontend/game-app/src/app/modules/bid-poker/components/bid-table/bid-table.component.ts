import { Component, computed, effect, ElementRef, inject, InjectionToken, input, linkedSignal, OnDestroy, Signal, untracked, viewChild, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FieldState, form, max, min, required, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { canRematchOf, pastResultsOf, watchMatch } from '@app/modules/commit-reveal/helpers/commit-reveal-table.helper';
import { phaseClock, PhaseClock } from '@app/modules/commit-reveal/helpers/phase-clock.helper';
import { touchedError } from '@app/modules/form/field-error';
import { StakeFieldComponent } from '@app/modules/form/stake-field/stake-field.component';
import { ChipFlightsComponent } from '@app/modules/game-table/components/chip-flights/chip-flights.component';
import { middle, TablePoint } from '@app/modules/game-table/helpers/table-point.helper';
import { CardHandComponent } from '@app/modules/playing-cards/components/card-hand/card-hand.component';
import { CardTilesComponent, TileCard } from '@app/modules/playing-cards/components/card-tiles/card-tiles.component';
import { compareCards, compareHands, HAND_SIZE } from '@app/modules/playing-cards/helpers/hand-evaluator.helper';
import { SuitedCard } from '@app/modules/playing-cards/types/playing-card';
import { PastResult } from '@app/modules/room-layout/room-history/past-result';
import { SteadyHeightDirective } from '@app/modules/room-layout/steady-height.directive';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { Room } from '@app/services/room-manager/classes/room/room';
import { SoundEffect } from '@app/services/sound/enums/sound-effect.enum';
import { SoundService } from '@app/services/sound/sound.service';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { map, switchMap } from 'rxjs';
import { BidPokerPayloads } from '../../classes/game-sessions/bid-poker-messages';
import { BidPokerSession, BidPokerSessionOptions } from '../../classes/game-sessions/bid-poker-session';
import { Bid, BidEvent, BidEventKind, BidPokerGame, BidPokerPhase, BidPokerView, ClosedLot, Lot, LotEvent } from '../../classes/rules/bid-poker-game';
import { lotLetter } from '../../classes/rules/catalogue';
import { BidPokerResult, Standing } from '../../classes/rules/standings';
import { AuctionReveal, auctionReveal } from '../../helpers/auction-reveal';
import { eventText, lastLotText } from '../../helpers/bid-texts.helper';
import { HandHelp, handHelp } from '../../helpers/hand-help';
import { DelayedSound, HeardBidTable, tableSounds } from '../../helpers/table-sound.helper';
import { BidEnvelopeComponent, EnvelopeState } from '../bid-envelope/bid-envelope.component';
import { BidLotComponent, LotSale } from '../bid-lot/bid-lot.component';
import { BidSeatComponent, EndTone } from '../bid-seat/bid-seat.component';
import { CoinStackComponent } from '../coin-stack/coin-stack.component';

/** The options of the session of the table: the rules of the game, lighter ones for the specs */
export const BID_POKER_SESSION_OPTIONS = new InjectionToken<BidPokerSessionOptions>('BID_POKER_SESSION_OPTIONS', { factory: (): BidPokerSessionOptions => ({}) });

const CARD_ID: string = 'card-';

/** The places of a hand, drawn while the local player holds no card */
const EMPTY_HAND: ReadonlyArray<number> = Array.from({ length: HAND_SIZE }, (_, slot: number) => slot);

/** What a click adds to the bid typed */
const QUICK_AMOUNTS: ReadonlyArray<number> = [1, 5, 10];

/** A seat of the table, as it shows */
interface SeatView {
    readonly seat: number;
    readonly name: string | null;
    /** The index of its player in the game, none for a free seat or before the game */
    readonly player: number | null;
    readonly coins: number | null;
    /** Its cards and their best hand, but for the local player, who reads them on the cloth */
    readonly cards: ReadonlyArray<Readonly<TileCard>>;
    readonly hand: TranslatableText | null;
    readonly highlighted: ReadonlyArray<string>;
    /** Its player holds no card once the dealing session is over */
    readonly noCard: boolean;
    readonly awaited: boolean;
    readonly sealed: boolean;
    readonly absent: boolean;
    readonly standing: TranslatableText | null;
    readonly tone: EndTone;
}

/** A lot of the session, as it shows */
interface LotView {
    readonly index: number;
    readonly letter: string;
    readonly name: TranslatableText;
    readonly cards: ReadonlyArray<Readonly<TileCard>>;
    readonly seller: TranslatableText;
    readonly outcome: TranslatableText | null;
    readonly sale: Readonly<LotSale> | null;
    readonly current: boolean;
}

/** The envelope of a player, as it shows */
interface EnvelopeView {
    readonly player: number;
    readonly name: string;
    readonly state: EnvelopeState;
    readonly amount: number;
    readonly winning: boolean;
}

/** The cards of the local player, on the cloth */
interface MyHandView {
    readonly cards: ReadonlyArray<Readonly<TileCard>>;
    readonly text: TranslatableText;
    readonly highlighted: ReadonlyArray<string>;
}

/** The end of the game, for the local player */
interface ResultView {
    readonly text: TranslatableText;
    /** Its coins at the end, none for a spectator */
    readonly balance: TranslatableText | null;
    readonly tone: EndTone;
}

/** A line of the standings, once the game is over */
interface StandingView {
    readonly name: string;
    readonly place: TranslatableText;
    readonly hand: TranslatableText;
    /** The 5 cards of its hand */
    readonly cards: ReadonlyArray<Readonly<TileCard>>;
    readonly balance: TranslatableText;
}

/**
 * The table of the Bid Poker: on the cloth, the lot auctioned, the envelopes of the bids, the actions and the cards of the
 * local player, over the catalogue of the lots and the seats with the cards of every player; the standings at the end.
 * A lot closed holds the table: its envelopes open one by one, then the hammer falls. The game is on its next lot
 * meanwhile: the table shows the one before it
 */
@Component({
    selector: 'app-bid-table',
    templateUrl: './bid-table.component.html',
    styleUrl: './bid-table.component.scss',
    imports: [
        BidEnvelopeComponent, BidLotComponent, BidSeatComponent, CardHandComponent, CardTilesComponent, ChipFlightsComponent, CoinStackComponent, MatButtonModule,
        StakeFieldComponent, SteadyHeightDirective, TranslocoDirective, TranslocoPipe,
    ],
    // The panel of the room narrows the table, not the window: the table lays itself out by its own width
    host: { class: '@container block max-w-[1100px] mx-auto px-4' },
})
export class BidTableComponent implements OnDestroy {
    public readonly room = input.required<Room<BidPokerPayloads>>();
    private readonly options: BidPokerSessionOptions = inject(BID_POKER_SESSION_OPTIONS);
    private readonly soundService: SoundService = inject(SoundService);

    protected readonly session: Signal<BidPokerSession> = computed((): BidPokerSession => {
        const room: Room<BidPokerPayloads> = this.room();

        // The session state is made of signals, it must not become a dependency: only a new room recreates the session
        return untracked(() => new BidPokerSession(room, this.options));
    });
    /** The local player plays the game: leaving the page asks to confirm */
    private readonly inMatch: Signal<boolean> = watchMatch(this.session);

    protected readonly game: Signal<BidPokerGame | null> = computed((): BidPokerGame | null => this.session().game());
    private readonly tableView: Signal<ElementRef<HTMLElement>> = viewChild.required<ElementRef<HTMLElement>>('tableSection');
    private readonly coinFlights: Signal<ChipFlightsComponent> = viewChild.required(ChipFlightsComponent);
    /** The game as the table shows it: every part of it reads it there, the lot revealed holding it back */
    protected readonly auction: AuctionReveal = auctionReveal(this.session, (closed: Readonly<ClosedLot>) => this.launch(closed));
    protected readonly busy: Signal<boolean> = this.auction.busy;
    protected readonly view: Signal<Readonly<BidPokerView> | null> = this.auction.view;
    /** The game is over, and its last lot was read */
    private readonly over: Signal<boolean> = computed((): boolean => this.session().over() && !this.busy());
    private readonly result: Signal<Readonly<BidPokerResult> | null> = computed((): Readonly<BidPokerResult> | null => this.busy() ? null : this.session().played().result());
    /** The local player plays the game: the cloth keeps the place of its actions and of its cards */
    protected readonly me: Signal<number | null> = computed((): number | null => this.session().myIndex());

    /** The lot auctioned, or revealed */
    private readonly lot: Signal<Readonly<Lot> | null> = computed((): Readonly<Lot> | null => {
        const view: Readonly<BidPokerView> | null = this.view();
        return this.busy() && view !== null ? view.lots[view.lotIndex] : this.game()?.lot() ?? null;
    });
    /** Where the cards of the lot revealed go, from its place: the seat of its winner, or the cards of the local player */
    protected readonly prize: WritableSignal<TablePoint | null> = linkedSignal<Readonly<ClosedLot> | null, TablePoint | null>({ source: this.auction.closed, computation: nowhere });

    /** The seats, from the bottom one of the local player, a spectator seeing the table from the first free seat */
    protected readonly seats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => {
        const { seats, seatOrder, mySeat }: BidPokerSession['tableSeats'] = this.session().tableSeats;
        // The seats open as the last lot is closed, which turns the table of a spectator: once it was read
        const order: ReadonlyArray<number> = this.busy() && mySeat() === null ? seats().map((_, seat: number) => seat) : seatOrder();
        return order.map((seat: number) => this.seatView(seat, seats()[seat]));
    });
    /** The other seats, then the one of the local player, below them */
    protected readonly otherSeats: Signal<ReadonlyArray<Readonly<SeatView>>> = computed((): ReadonlyArray<Readonly<SeatView>> => this.seats().slice(1));
    protected readonly bottomSeat: Signal<Readonly<SeatView>> = computed((): Readonly<SeatView> => this.seats()[0]);

    /** The cards the local player picked to discard, in the order of its clicks: none at each change session */
    protected readonly picked: WritableSignal<ReadonlyArray<string>> = linkedSignal({ source: () => this.game()?.session(), computation: () => [] });

    /** The bid the local player types, 0 for each lot: null while the field is empty */
    private readonly bidModel: WritableSignal<Readonly<{ amount: number | null }>> = linkedSignal({ source: () => this.clock.roundKey(), computation: () => ({ amount: 0 }) });
    protected readonly bidForm = form(this.bidModel, (path) => {
        required(path.amount, { message: this.key(marker('table.bid.required', undefined, 'bid')) });
        min(path.amount, 0, { message: this.key(marker('table.bid.min', undefined, 'bid')) });
        max(path.amount, () => this.myCoins(), { message: this.key(marker('table.bid.max', undefined, 'bid')) });
        validate(path.amount, ({ value }) => Number.isInteger(value())
            ? undefined
            : { kind: 'integer', message: this.key(marker('table.bid.integer', undefined, 'bid')) });
    }, { name: 'bid' });

    protected readonly quickAmounts: ReadonlyArray<number> = QUICK_AMOUNTS;

    /** The coins of the local player, none for a spectator */
    protected readonly myCoins: Signal<number> = computed((): number => {
        const me: number | null = this.session().myIndex();
        return me === null ? 0 : this.game()?.coins()[me] ?? 0;
    });

    /**
     * What a player lacking cards for a hand may still do during the change sessions: buy the discards of the others,
     * else end as a pig. The game goes on for it, even when another player holds every card. Told under its cards. A player
     * who withheld a sealed value is a pig whatever its cards
     */
    protected readonly handNote: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const view: Readonly<BidPokerView> | null = this.view();
        const me: number | null = this.me();

        if (view === null || me === null || view.session === 0 || this.over() || view.withheld.includes(me)) {
            return null;
        }

        const missing: number = HAND_SIZE - view.holdings[me].length;
        if (missing === HAND_SIZE) {
            return { key: this.key(marker('table.hand.none', undefined, 'bid')) };
        }
        return missing > 0 ? { key: this.key(marker('table.hand.short', undefined, 'bid')), params: { count: missing } } : null;
    });

    /** The cards of the local player and the best hand they make */
    private readonly myHelp: Signal<Readonly<HandHelp> | null> = computed((): Readonly<HandHelp> | null => {
        const me: number | null = this.me();
        const view: Readonly<BidPokerView> | null = this.view();
        return view === null || me === null ? null : handHelp(this.suitedCards(view.holdings[me]));
    });
    protected readonly myHand: Signal<Readonly<MyHandView> | null> = computed((): Readonly<MyHandView> | null => {
        const help: Readonly<HandHelp> | null = this.myHelp();
        return help === null ? null : {
            cards: this.tiles((this.view() as BidPokerView).holdings[this.me() as number]),
            text: help.text,
            highlighted: this.cardIds(help.picked),
        };
    });
    protected readonly emptyHand: ReadonlyArray<number> = EMPTY_HAND;
    /** What the cards of a bidder would make with the lot, until it is sold: it then holds them */
    protected readonly withLot: Signal<Readonly<{ text: TranslatableText; better: boolean }> | null> = computed(() => {
        const help: Readonly<HandHelp> | null = this.myHelp();
        const lot: Readonly<Lot> | null = this.lot();

        if (help === null || lot === null || lot.seller === this.me() || this.auction.hammered()) {
            return null;
        }
        const { best, text }: HandHelp = handHelp(this.suitedCards([...(this.view() as BidPokerView).holdings[this.me() as number], ...lot.cards]));
        return { text, better: best !== null && (help.best === null || compareHands(best.value, help.best.value) > 0) };
    });

    /** A seated player starts a new game once the former one is over */
    private readonly mayRematch: Signal<boolean> = canRematchOf(this.session);
    protected readonly canRematch: Signal<boolean> = computed((): boolean => this.mayRematch() && !this.busy());
    protected readonly canBid: Signal<boolean> = computed((): boolean => this.session().canBid() && !this.busy());
    protected readonly canDiscard: Signal<boolean> = computed((): boolean => this.session().canDiscard() && !this.busy());

    /** The local player is a player the game waits for */
    protected readonly myTurn: Signal<boolean> = computed((): boolean => this.canBid() || this.canDiscard());
    /** The clock of the phase, for the players it waits for: the page claims its time once over */
    protected readonly clock: PhaseClock = phaseClock(this.session);
    /** The part of the time of the phase left, from 1 to 0, read with the clock shown only */
    protected readonly timeLeft: Signal<number> = computed((): number => Math.min(1, (this.clock.left() as number) / this.session().phaseTime()));

    /** What the table waits for */
    protected readonly status: Signal<TranslatableText> = computed((): TranslatableText => {
        const session: BidPokerSession = this.session();
        const game: BidPokerGame | null = this.game();
        const names: string = session.awaited().join(', ');

        if (!session.started()) {
            return this.startStatus();
        }
        if (game === null) {
            return { key: this.key(marker('table.status.drawing', undefined, 'bid')), params: { names } };
        }
        const revealed: Readonly<ClosedLot> | null = this.auction.closed();
        if (revealed !== null) {
            return { key: this.key(marker('table.status.revealing', undefined, 'bid')), params: { letter: lotLetter(revealed.event.lot) } };
        }
        if (session.over()) {
            return { key: this.key(marker('table.status.over', undefined, 'bid')) };
        }
        if (this.myTurn() && this.clock.low()) {
            return { key: this.key(marker('table.status.hurry', undefined, 'bid')) };
        }
        // The local player to act reads its own prompt
        if (this.clock.waitingAway() && !this.myTurn()) {
            return { key: this.key(marker('table.status.away', undefined, 'bid')), params: { names: session.awaitedAway().join(', ') } };
        }
        return this.phaseStatus(game, names);
    });

    /** The lots of the session, with what became of each */
    protected readonly lots: Signal<ReadonlyArray<Readonly<LotView>>> = computed((): ReadonlyArray<Readonly<LotView>> => {
        // Shown once the game started only
        const view: Readonly<BidPokerView> = this.view() as BidPokerView;
        const current: Readonly<Lot> | null = this.lot();
        const closed: ReadonlyMap<number, Readonly<LotEvent>> = new Map(this.auction.events()
            .filter((event: Readonly<BidEvent>): event is LotEvent => event.session === view.session && (event.kind === BidEventKind.SOLD || event.kind === BidEventKind.UNSOLD))
            .map((event: Readonly<LotEvent>) => [event.lot, event]));
        return view.lots.map(({ index, cards, seller }: Readonly<Lot>): LotView => {
            const letter: string = lotLetter(index);
            const event: Readonly<LotEvent> | undefined = closed.get(index);
            return {
                index,
                letter,
                name: { key: this.key(marker('table.lot.name', undefined, 'bid')), params: { letter } },
                cards: this.tiles(cards),
                seller: seller === null
                    ? { key: this.key(marker('table.lot.bank', undefined, 'bid')) }
                    : { key: this.key(marker('table.lot.seller', undefined, 'bid')), params: { name: this.session().players()[seller] } },
                outcome: event === undefined ? null : this.outcomeText(event),
                sale: event?.kind === BidEventKind.SOLD ? { buyer: this.session().players()[event.winner], price: event.price } : null,
                current: index === current?.index,
            };
        });
    });
    /** The lot on the cloth, by its session and its index: the next one is another lot, even of the same letter */
    protected readonly auctioned: Signal<ReadonlyArray<Readonly<{ id: string; lot: LotView }>>> = computed(() => {
        const session: number | undefined = this.view()?.session;
        return this.lots().filter(({ current }: Readonly<LotView>) => current).map((lot: Readonly<LotView>) => ({ id: `${ session }:${ lot.index }`, lot }));
    });

    /** The envelopes of the players who may bid on the lot, or discard */
    protected readonly envelopes: Signal<ReadonlyArray<Readonly<EnvelopeView>>> = computed((): ReadonlyArray<Readonly<EnvelopeView>> => {
        const game: BidPokerGame | null = this.game();

        if (game === null || this.over()) {
            return [];
        }
        const { committed, holdings }: Readonly<BidPokerView> = this.view() as BidPokerView;
        const lot: Readonly<Lot> | null = this.lot();
        const opened: ReadonlyArray<number> = this.auction.opened();
        const revealed: Readonly<ClosedLot> | null = this.auction.closed();
        const players: ReadonlyArray<number> = lot === null
            ? holdings.map((_, player: number) => player).filter((player: number) => holdings[player].length > 0)
            : game.bidders(lot);

        return players.map((player: number): EnvelopeView => {
            const amount: number | undefined = opened.includes(player) ? revealed?.bids.find((bid: Readonly<Bid>) => bid.player === player)?.amount : undefined;
            return {
                player,
                name: this.session().players()[player],
                state: this.envelopeState(committed.includes(player), opened.includes(player), amount),
                amount: amount ?? 0,
                winning: this.auction.hammered() && revealed?.event.kind === BidEventKind.SOLD && revealed.event.winner === player,
            };
        });
    });
    /** The lot revealed is sold, or unsold, stamped on it */
    protected readonly stamp: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        if (!this.auction.hammered()) {
            return null;
        }
        return this.auction.closed()?.event.kind === BidEventKind.SOLD
            ? { key: this.key(marker('table.stamp.sold', undefined, 'bid')) }
            : { key: this.key(marker('table.stamp.unsold', undefined, 'bid')) };
    });
    /** What became of the lot closed last, kept while the next one is auctioned */
    protected readonly lastLot: Signal<TranslatableText | null> = computed((): TranslatableText | null => {
        const closed: ReadonlyArray<Readonly<LotEvent>> = this.auction.events()
            .filter((event: Readonly<BidEvent>): event is LotEvent => event.kind === BidEventKind.SOLD || event.kind === BidEventKind.UNSOLD);
        const last: Readonly<LotEvent> | undefined = closed.at(-1);
        return last === undefined ? null : lastLotText(last, this.session().players());
    });

    /** The standings, once the game is over, by place: the pigs last, the players of a place in the order of the seats */
    protected readonly standings: Signal<ReadonlyArray<Readonly<StandingView>>> = computed((): ReadonlyArray<Readonly<StandingView>> => {
        const result: Readonly<BidPokerResult> | null = this.result();
        const names: ReadonlyArray<string> = this.session().players();
        const rank = (standing: Readonly<Standing>): number => standing.place ?? names.length;
        return result === null ? [] : [...result.standings].sort((one: Readonly<Standing>, other: Readonly<Standing>) => rank(one) - rank(other)).map((standing: Readonly<Standing>): StandingView => ({
            name: names[standing.player],
            place: this.placeText(standing),
            hand: standing.best === null
                ? { key: this.key(marker('table.result.noHand', undefined, 'bid')) }
                : { key: scopedKey(TranslationScope.CARDS, marker('category', undefined, 'cards')), params: { category: standing.best.value.category } },
            cards: (standing.best?.cards ?? []).map((card: Readonly<SuitedCard>): TileCard => ({ id: this.cardId(card), card })),
            balance: this.balanceText(standing),
        }));
    });
    /** The end of the game for the local player, a spectator reading who won it */
    protected readonly ending: Signal<Readonly<ResultView> | null> = computed((): Readonly<ResultView> | null => {
        const result: Readonly<BidPokerResult> | null = this.result();
        const me: number | null = this.me();

        if (result === null) {
            return null;
        }
        return me === null
            ? { text: this.pastText(result, this.session().players()), balance: null, tone: 'draw' }
            : { text: this.placeText(result.standings[me]), balance: this.balanceText(result.standings[me]), tone: toneOf(result.standings[me]) };
    });

    /** The moves of the game, the latest first */
    public readonly history: Signal<ReadonlyArray<TranslatableText>> = computed((): ReadonlyArray<TranslatableText> => {
        const names: ReadonlyArray<string> = this.session().players();
        return [...this.auction.events()].reverse().map((event: Readonly<BidEvent>) => eventText(event, names));
    });

    /** The result of each game over before the one in progress, by its number in the room, the latest first */
    public readonly pastResults: Signal<ReadonlyArray<Readonly<PastResult>>> = pastResultsOf(this.session, this.key(marker('table.game', undefined, 'bid')),
        (result: BidPokerResult, players: ReadonlyArray<string>): TranslatableText => this.pastText(result, players));

    /** The session caught up with the history of the room: the table hears the changes from there */
    private liveSession: BidPokerSession | null = null;
    private heard: Readonly<{ session: BidPokerSession; game: BidPokerGame | null; table: Readonly<HeardBidTable> }> | null = null;
    private readonly heardTable: Signal<Readonly<HeardBidTable>> = computed((): Readonly<HeardBidTable> => {
        const session: BidPokerSession = this.session();
        return {
            seatsTaken: session.tableSeats.seatsTaken(),
            catalogues: session.catalogues(),
            closed: this.auction.closed(),
            opened: this.auction.opened().length,
            events: this.auction.events().map((event: Readonly<BidEvent>) => event.kind),
            result: this.result(),
        };
    });

    // A session catches up with the history of the room before its first live message: the table hears the changes from there
    private readonly catchingUp = toObservable(this.session).pipe(
        switchMap((session: BidPokerSession) => session.caughtUp.pipe(map(() => session))),
        takeUntilDestroyed(),
    ).subscribe((session: BidPokerSession) => {
        this.liveSession = session;
        this.heard = { session, game: session.game(), table: this.heardTable() };
    });

    // A change of the table plays its sounds on every page, a hidden one included: a new game starts from an empty one
    private readonly sounds = effect(() => {
        const session: BidPokerSession = this.session();
        const game: BidPokerGame | null = this.game();
        const table: Readonly<HeardBidTable> = this.heardTable();
        const previous: typeof this.heard = this.heard;
        this.heard = { session, game, table };
        if (previous?.session !== session) {
            this.soundService.preload([SoundEffect.SEAT_TAKEN, SoundEffect.POKER_SHUFFLE, SoundEffect.POKER_CARD_TURN, SoundEffect.CHIPS, SoundEffect.POKER_DEAL]);
        }
        if (this.liveSession !== session || previous?.session !== session) {
            return;
        }
        const before: Readonly<HeardBidTable> = previous.game === game ? previous.table : { ...previous.table, events: [], result: null };
        untracked(() => tableSounds(before, table, session.myIndex()).forEach(({ effect: sound, delay }: DelayedSound) => this.soundService.play(sound, delay)));
    });

    public ngOnDestroy(): void {
        this.session().destroy();
    }

    protected start(): void {
        this.session().start();
    }

    protected bid(): void {
        // Required: the amount of a valid form is a number
        void submit(this.bidForm, { action: () => this.session().bid(this.bidModel().amount as number).then(() => undefined) });
    }

    protected noBid(): void {
        void this.session().bid(0);
    }

    /** The bid grows by an amount, up to the coins of the local player */
    protected raise(amount: number): void {
        const bid: FieldState<number | null> = this.bidForm.amount();
        bid.value.set(Math.min(this.myCoins(), (bid.value() ?? 0) + amount));
        bid.markAsTouched();
    }

    /** Why the bid is refused, on the line of the form */
    protected bidError(): TranslatableText | undefined {
        return touchedError(this.bidForm);
    }

    protected discard(): void {
        void this.session().discard(this.picked().map((id: string) => Number(id.slice(CARD_ID.length))));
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

    private seatView(seat: number, name: string | null): SeatView {
        const session: BidPokerSession = this.session();
        const view: Readonly<BidPokerView> | null = this.view();
        const player: number = name === null || view === null ? -1 : session.players().indexOf(name);
        const awaited: boolean = name !== null && !this.busy() && session.awaited().includes(name);

        if (player === -1) {
            return { seat, name, player: null, coins: null, cards: [], hand: null, highlighted: [], noCard: false, awaited, sealed: false, absent: false, standing: null, tone: 'draw' };
        }
        const { session: round, coins, holdings, committed, absent } = view as BidPokerView;
        const standing: Readonly<Standing> | undefined = this.result()?.standings[player];
        const held: ReadonlyArray<number> = player === this.me() ? [] : holdings[player];
        const help: Readonly<HandHelp> = handHelp(this.suitedCards(held));

        return {
            seat,
            name,
            player,
            coins: coins[player],
            cards: this.tiles(held),
            hand: held.length === 0 ? null : help.text,
            highlighted: this.cardIds(help.picked),
            // The local player reads what it may still do under its cards
            noCard: round > 0 && holdings[player].length === 0 && (player !== this.me() || this.handNote() === null),
            awaited,
            sealed: !this.busy() && committed.includes(player) && session.awaited().length > 0,
            absent: absent.includes(player),
            standing: standing === undefined ? null : this.placeText(standing),
            tone: standing === undefined ? 'draw' : toneOf(standing),
        };
    }

    private envelopeState(committed: boolean, opened: boolean, amount: number | undefined): EnvelopeState {
        if (!committed) {
            return EnvelopeState.MISSING;
        }
        if (!opened) {
            return EnvelopeState.SEALED;
        }
        if (amount === undefined) {
            return EnvelopeState.VOID;
        }
        return amount === 0 ? EnvelopeState.NONE : EnvelopeState.BID;
    }

    /**
     * The hammer falls: the coins of the winner fly to the bank or to the player who discarded the lot, the cards of the
     * lot slide to the winner. The table still shows the lot unsold
     */
    private launch({ event, before }: Readonly<ClosedLot>): void {
        const { winner, price } = event as Extract<LotEvent, { kind: BidEventKind.SOLD }>;
        const { seller }: Readonly<Lot> = before.lots[before.lotIndex];
        const table: HTMLElement = this.tableView().nativeElement;
        const origin: DOMRect = table.getBoundingClientRect();
        // The seats open with the end of the game: a player may have left its seat before the last lot is read
        const place = (id: string | number): TablePoint => middle((table.querySelector(`[data-place="${ id }"]`) ?? table).getBoundingClientRect(), origin);
        const lot: TablePoint = place('lot');
        const to: TablePoint = place(winner);

        this.coinFlights().launch([{ amount: price, from: to, to: place(seller ?? 'bank') }]);
        this.prize.set({ x: to.x - lot.x, y: to.y - lot.y });
    }

    private suitedCards(cards: ReadonlyArray<number>): ReadonlyArray<Readonly<SuitedCard>> {
        return cards.map((id: number) => this.session().rules.deck[id]);
    }

    /** Cards as the table shows them, the highest first */
    private tiles(cards: ReadonlyArray<number>): ReadonlyArray<Readonly<TileCard>> {
        return cards.map((id: number): TileCard => ({ id: `${ CARD_ID }${ id }`, card: this.session().rules.deck[id] }))
            .sort((one: Readonly<TileCard>, other: Readonly<TileCard>) => compareCards(one.card, other.card));
    }

    private cardId(card: Readonly<SuitedCard>): string {
        return `${ CARD_ID }${ this.session().rules.deck.indexOf(card) }`;
    }

    private cardIds(cards: ReadonlyArray<Readonly<SuitedCard>>): ReadonlyArray<string> {
        return cards.map((card: Readonly<SuitedCard>) => this.cardId(card));
    }

    private startStatus(): TranslatableText {
        const session: BidPokerSession = this.session();
        const seated: number = session.tableSeats.taken().length;

        if (seated < session.rules.minPlayers) {
            return { key: this.key(marker('table.status.seats', undefined, 'bid')), params: { count: seated, min: session.rules.minPlayers } };
        }
        return session.canStart()
            ? { key: this.key(marker('table.status.start', undefined, 'bid')) }
            : { key: this.key(marker('table.status.waitingStart', undefined, 'bid')), params: { count: seated } };
    }

    private phaseStatus(game: BidPokerGame, names: string): TranslatableText {
        const session: BidPokerSession = this.session();
        const letter: string = lotLetter(game.lotIndex());
        const me: number | null = session.myIndex();

        switch (game.phase()) {
            case BidPokerPhase.BIDDING:
                if (session.canBid()) {
                    return { key: this.key(marker('table.status.bid', undefined, 'bid')), params: { letter } };
                }
                return session.myBid() === null
                    ? { key: this.key(marker('table.status.bidding', undefined, 'bid')), params: { letter, names } }
                    : { key: this.key(marker('table.status.sealed', undefined, 'bid')), params: { names } };
            case BidPokerPhase.REVEALING:
                return { key: this.key(marker('table.status.revealing', undefined, 'bid')), params: { letter } };
            case BidPokerPhase.DISCARDING:
                if (session.canDiscard()) {
                    return { key: this.key(marker('table.status.discard', undefined, 'bid')) };
                }
                // A player without a card discards nothing: it waits for the lots of the others
                if (me !== null && game.holdings()[me].length === 0) {
                    return { key: this.key(marker('table.status.noCard', undefined, 'bid')), params: { names } };
                }
                return session.myDiscards() === null
                    ? { key: this.key(marker('table.status.discarding', undefined, 'bid')), params: { names } }
                    : { key: this.key(marker('table.status.sealed', undefined, 'bid')), params: { names } };
            default:
                return { key: this.key(marker('table.status.disclosing', undefined, 'bid')) };
        }
    }

    private outcomeText(event: Readonly<LotEvent>): TranslatableText {
        if (event.kind === BidEventKind.SOLD) {
            return { key: this.key(marker('table.lot.sold', undefined, 'bid')), params: { name: this.session().players()[event.winner], price: event.price } };
        }
        return event.seller === null
            ? { key: this.key(marker('table.lot.out', undefined, 'bid')) }
            : { key: this.key(marker('table.lot.back', undefined, 'bid')) };
    }

    private balanceText({ balance }: Readonly<Standing>): TranslatableText {
        return { key: this.key(marker('table.result.balance', undefined, 'bid')), params: { balance } };
    }

    /** The first players of a game and its pigs: every player a pig, nobody is first */
    private pastText(result: Readonly<BidPokerResult>, players: ReadonlyArray<string>): TranslatableText {
        const names = (standings: ReadonlyArray<Readonly<Standing>>): string => standings.map((standing: Readonly<Standing>) => players[standing.player]).join(', ');
        const first: string = names(result.standings.filter((standing: Readonly<Standing>) => standing.place === 1));
        const pigs: string = names(result.standings.filter((standing: Readonly<Standing>) => standing.pig));
        return first === ''
            ? { key: this.key(marker('table.pastAllPigs', undefined, 'bid')), params: { count: result.pigs, pigs } }
            : { key: this.key(marker('table.past', undefined, 'bid')), params: { first, count: result.pigs, pigs } };
    }

    private placeText(standing: Readonly<Standing>): TranslatableText {
        return standing.pig
            ? { key: this.key(marker('table.result.pig', undefined, 'bid')) }
            : { key: this.key(marker('table.result.place', undefined, 'bid')), params: { place: standing.place } };
    }

    private key(key: string): string {
        return scopedKey(TranslationScope.BID, key);
    }
}

/** The cards of a lot stay in place until the hammer falls */
const nowhere = (): null => null;

/** A pig loses, a prize wins */
function toneOf(standing: Readonly<Standing>): EndTone {
    if (standing.pig) {
        return 'loss';
    }
    return standing.prize > 0 ? 'win' : 'draw';
}
