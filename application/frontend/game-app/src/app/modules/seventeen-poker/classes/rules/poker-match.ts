import { computed, Signal, signal } from '@angular/core';
import { PlayingCard } from '@app/modules/playing-cards/types/playing-card';
import { BetAction, BetLimits, BettingRound, RoundEnd } from './betting-round';
import { compareHands, evaluateHand, HAND_SIZE, HandValue } from '@app/modules/playing-cards/helpers/hand-evaluator.helper';
import { otherSeat, PokerSeat, SeatPair, withSeat } from './poker-seat';
import { SEVENTEEN_DECK } from './seventeen-deck';

export interface PokerMatchRules {
    /** The hands of the match */
    readonly hands: number;
    /** The chips of each player at the start */
    readonly stack: number;
    readonly ante: number;
    /** The most a player bets in the second round, in antes */
    readonly secondRoundAntes: number;
    /**
     * The seconds a player has for each move: then its page checks, folds against a bet, or keeps the hand. The dealer
     * has as many to deal the next hand, from the second one of the match: then its page deals
     */
    readonly turnTime: number;
    /**
     * The seconds a move or a deal gains, once, while a seated player is away: the player to act, or a player away between
     * two hands, still away once its time is over loses the match. The steps the pages of the players make by themselves
     * for the deck (its shuffle, its keys) have as long: a player loses the match once the time of its page is over, away
     * or not
     */
    readonly awayTime: number;
}

/**
 * The rules of the manga: 10 hands, 150 chips each, an ante of 5 chips, at most 6 antes in the second round, and 45
 * seconds for each move, 30 more once while a player is away
 */
export const SEVENTEEN_POKER_RULES: PokerMatchRules = { hands: 10, stack: 150, ante: 5, secondRoundAntes: 6, turnTime: 45, awayTime: 30 };

/** The cards left once both hands are dealt, the cards the players draw from in the exchange */
export const DRAW_PILE: number = SEVENTEEN_DECK.length - 2 * HAND_SIZE;

export enum HandPhase {
    FIRST_ROUND = 'firstRound',
    /** Each player discards cards and draws as many, the player speaking first first */
    EXCHANGE = 'exchange',
    SECOND_ROUND = 'secondRound',
    /** The hands to show, to settle the pot */
    SHOWDOWN = 'showdown',
    OVER = 'over',
}

export enum HandEnd {
    /** Both players checked in the first round, though they could bet: the antes go to the bank */
    NO_CONTEST = 'noContest',
    /** A player folded: the other takes the pot */
    FOLD = 'fold',
    /** The best hand takes the pot, equal hands split it */
    SHOWDOWN = 'showdown',
}

export interface HandOutcome {
    readonly end: HandEnd;
    /** The player taking the pot: none on a no contest or a split pot */
    readonly winner: PokerSeat | null;
    readonly pot: number;
    /** The chips each player gets from the pot */
    readonly gains: SeatPair<number>;
    /** The hands shown at the showdown */
    readonly hands: SeatPair<HandValue> | null;
}

export interface PokerHand {
    /** The index of the hand in the match, from 0 */
    readonly index: number;
    /** The player speaking first in each round, and exchanging first */
    readonly first: PokerSeat;
    readonly phase: HandPhase;
    /** The antes and the bets of the hand */
    readonly pot: number;
    /** The most chips a player bets in the hand: the stack of the poorer one once the antes are paid */
    readonly cap: number;
    /** The betting round in progress, else the latest */
    readonly round: BettingRound;
    /** The chips each player put in the first round */
    readonly firstRoundBet: number;
    /** The cards each player discarded, null until it exchanged */
    readonly exchanges: SeatPair<number | null>;
    /** The actions played in the hand: the move awaited is the next one */
    readonly moves: number;
    readonly outcome: HandOutcome | null;
}

export interface MatchResult {
    /** The player with the most chips, none when they have as many */
    readonly winner: PokerSeat | null;
    readonly stacks: SeatPair<number>;
}

/**
 * The Seventeen Poker between two players, without the cards: the session deals them, and shows them to the match at
 * the showdown. Each action returns whether it was legal: an illegal one changes nothing.
 */
export class PokerMatch {
    private readonly _stacks = signal<SeatPair<number>>([this.rules.stack, this.rules.stack]);
    public readonly stacks = this._stacks.asReadonly();
    private readonly _hand = signal<PokerHand | null>(null);
    /** The hand in progress, else the latest */
    public readonly hand = this._hand.asReadonly();
    private readonly _outcomes = signal<ReadonlyArray<Readonly<HandOutcome>>>([]);
    /** The outcome of each hand played */
    public readonly outcomes = this._outcomes.asReadonly();
    private readonly _forfeited = signal<PokerSeat | null>(null);
    /** The player who lost the match on time: away from the table, or its page not making its step for the deck */
    public readonly forfeited = this._forfeited.asReadonly();

    public readonly result: Signal<MatchResult | null> = computed((): MatchResult | null => {
        const hand: PokerHand | null = this._hand();
        const stacks: SeatPair<number> = this._stacks();
        const forfeited: PokerSeat | null = this._forfeited();

        if (forfeited !== null) {
            return { winner: otherSeat(forfeited), stacks };
        }

        // A hand in progress, or another one to play: a player who can not pay the ante plays none
        if ((hand !== null && hand.phase !== HandPhase.OVER) || (this._outcomes().length < this.rules.hands && Math.min(...stacks) >= this.rules.ante)) {
            return null;
        }

        return { winner: PokerMatch.leader(stacks), stacks };
    });

    /** The index of the next hand */
    public readonly nextHand: Signal<number> = computed((): number => (this._hand()?.index ?? -1) + 1);
    /** The player dealing the next hand: the other one speaks first in it */
    public readonly dealer: Signal<PokerSeat> = computed((): PokerSeat => otherSeat(PokerMatch.firstOf(this.nextHand())));

    /** The player to exchange, null out of the exchange */
    public readonly exchanging: Signal<PokerSeat | null> = computed((): PokerSeat | null => {
        const hand: PokerHand | null = this._hand();

        if (hand?.phase !== HandPhase.EXCHANGE) {
            return null;
        }

        return hand.exchanges[hand.first] === null ? hand.first : otherSeat(hand.first);
    });

    /** The player the hand waits for, null between two hands and at the showdown */
    public readonly toAct: Signal<PokerSeat | null> = computed((): PokerSeat | null => {
        const hand: PokerHand | null = this._hand();

        if (hand?.phase === HandPhase.EXCHANGE) {
            return this.exchanging();
        }

        return hand?.phase === HandPhase.FIRST_ROUND || hand?.phase === HandPhase.SECOND_ROUND ? hand.round.toAct : null;
    });

    /** The cards left to draw from in the exchange */
    public readonly drawPile: Signal<number> = computed((): number => {
        const exchanges: SeatPair<number | null> | undefined = this._hand()?.exchanges;

        return DRAW_PILE - (exchanges ?? []).reduce((drawn: number, count: number | null) => drawn + (count ?? 0), 0);
    });

    public constructor(public readonly rules: PokerMatchRules = SEVENTEEN_POKER_RULES) {
    }

    /** The player speaking first in a hand, by turns */
    private static firstOf(index: number): PokerSeat {
        return index % 2 === 0 ? PokerSeat.ONE : PokerSeat.TWO;
    }

    private static leader(stacks: SeatPair<number>): PokerSeat | null {
        if (stacks[0] === stacks[1]) {
            return null;
        }

        return stacks[0] > stacks[1] ? PokerSeat.ONE : PokerSeat.TWO;
    }

    /** Starts the next hand, both players paying the ante */
    public startHand(): boolean {
        const previous: PokerHand | null = this._hand();

        if ((previous !== null && previous.phase !== HandPhase.OVER) || this.result() !== null) {
            return false;
        }

        const index: number = this.nextHand();
        const first: PokerSeat = PokerMatch.firstOf(index);
        const stacks: SeatPair<number> = [this._stacks()[0] - this.rules.ante, this._stacks()[1] - this.rules.ante];
        const cap: number = Math.min(...stacks);

        this._stacks.set(stacks);
        this._hand.set({
            index,
            first,
            phase: HandPhase.FIRST_ROUND,
            pot: 2 * this.rules.ante,
            cap,
            round: BettingRound.open(first, { min: 1, max: cap }),
            firstRoundBet: 0,
            exchanges: [null, null],
            moves: 0,
            outcome: null,
        });

        return true;
    }

    /** An action of a player in the betting round in progress */
    public bet(seat: PokerSeat, action: BetAction, amount?: number): boolean {
        const hand: PokerHand | null = this._hand();

        if (hand?.phase !== HandPhase.FIRST_ROUND && hand?.phase !== HandPhase.SECOND_ROUND) {
            return false;
        }

        const round: BettingRound | null = hand.round.act(seat, action, amount);

        if (round === null) {
            return false;
        }

        const added: number = round.bets[seat] - hand.round.bets[seat];
        this._stacks.update((stacks: SeatPair<number>) => withSeat(stacks, seat, stacks[seat] - added));
        this.endRound({ ...hand, pot: hand.pot + added, round, moves: hand.moves + 1 });

        return true;
    }

    /** A player discards cards, and draws as many from the draw pile */
    public exchange(seat: PokerSeat, count: number): boolean {
        const hand: PokerHand | null = this._hand();

        if (hand === null || seat !== this.exchanging() || !Number.isInteger(count) || count < 0 || count > Math.min(HAND_SIZE, this.drawPile())) {
            return false;
        }

        const exchanges: SeatPair<number | null> = withSeat(hand.exchanges, seat, count);
        const exchanged: boolean = exchanges.every((exchange: number | null) => exchange !== null);

        this._hand.set({
            ...hand,
            exchanges,
            moves: hand.moves + 1,
            ...exchanged ? { phase: HandPhase.SECOND_ROUND, round: BettingRound.open(hand.first, this.secondRoundLimits(hand)) } : {},
        });

        return true;
    }

    /**
     * A player ran out of time, away from the table: the player to act loses the hand, as on a fold, and the match,
     * whatever the chips. Between two hands, either player away keeps the next one from being dealt: it loses the match,
     * without a hand to settle
     */
    public forfeit(seat: PokerSeat): boolean {
        const hand: PokerHand | null = this._hand();

        if (hand?.phase === HandPhase.OVER && this.result() === null) {
            this._forfeited.set(seat);
            return true;
        }

        if (hand === null || this.toAct() !== seat) {
            return false;
        }

        this.loseOnTime(hand, seat);
        return true;
    }

    /**
     * The deck of the hand in progress waited for a player until its time was over, whoever is to act: the player loses
     * the hand and the match, as on a move
     */
    public forfeitDeck(seat: PokerSeat): void {
        // The deck of a hand waits for a player while the hand is played only
        this.loseOnTime(this._hand() as PokerHand, seat);
    }

    /** Settles the pot with the cards of each player */
    public showdown(cards: SeatPair<ReadonlyArray<PlayingCard>>): boolean {
        const hand: PokerHand | null = this._hand();

        if (hand?.phase !== HandPhase.SHOWDOWN) {
            return false;
        }

        const hands: SeatPair<HandValue> = [evaluateHand(cards[0]), evaluateHand(cards[1])];
        const comparison: number = compareHands(hands[0], hands[1]);

        if (comparison === 0) {
            this.settle(hand, { end: HandEnd.SHOWDOWN, winner: null, pot: hand.pot, gains: [hand.pot / 2, hand.pot / 2], hands });
        } else {
            const winner: PokerSeat = comparison > 0 ? PokerSeat.ONE : PokerSeat.TWO;
            this.settle(hand, { end: HandEnd.SHOWDOWN, winner, pot: hand.pot, gains: withSeat([0, 0], winner, hand.pot), hands });
        }

        return true;
    }

    private loseOnTime(hand: PokerHand, seat: PokerSeat): void {
        const winner: PokerSeat = otherSeat(seat);
        this._forfeited.set(seat);
        this.settle(hand, { end: HandEnd.FOLD, winner, pot: hand.pot, gains: withSeat([0, 0], winner, hand.pot), hands: null });
    }

    /**
     * The second round bets at least what the first one did, at most the most of the rules, or the first bet when it is
     * above it, all within the cap of the hand
     */
    private secondRoundLimits(hand: PokerHand): BetLimits {
        const max: number = Math.min(Math.max(this.rules.secondRoundAntes * this.rules.ante, hand.firstRoundBet), hand.cap - hand.firstRoundBet);

        return { min: Math.max(1, Math.min(hand.firstRoundBet, max)), max };
    }

    private endRound(hand: PokerHand): void {
        const { round } = hand;

        if (round.end === null) {
            this._hand.set(hand);
        } else if (round.folder !== null) {
            const winner: PokerSeat = otherSeat(round.folder);
            this.settle(hand, { end: HandEnd.FOLD, winner, pot: hand.pot, gains: withSeat([0, 0], winner, hand.pot), hands: null });
        } else if (hand.phase === HandPhase.SECOND_ROUND) {
            this._hand.set({ ...hand, phase: HandPhase.SHOWDOWN });
        } else if (round.end === RoundEnd.CHECKED && hand.cap > 0) {
            // A player who paid the ante with its last chips plays the hand to the showdown, without a bet
            this.settle(hand, { end: HandEnd.NO_CONTEST, winner: null, pot: hand.pot, gains: [0, 0], hands: null });
        } else {
            this._hand.set({ ...hand, phase: HandPhase.EXCHANGE, firstRoundBet: round.bets[hand.first] });
        }
    }

    private settle(hand: PokerHand, outcome: HandOutcome): void {
        this._stacks.update((stacks: SeatPair<number>) => [stacks[0] + outcome.gains[0], stacks[1] + outcome.gains[1]]);
        this._outcomes.update((outcomes: ReadonlyArray<Readonly<HandOutcome>>) => [...outcomes, outcome]);
        this._hand.set({ ...hand, phase: HandPhase.OVER, outcome });
    }
}
