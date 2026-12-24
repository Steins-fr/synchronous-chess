import { computed, Signal, signal } from '@angular/core';
import { SeatedPlayer } from './table-seats';

/** A game played on the chain, its result once over */
export interface MatchGame<Result> {
    readonly result: Signal<Result | null>;
}

/** The result of a game */
export type ResultOf<Game> = Game extends MatchGame<infer Result> ? Result : never;

/**
 * A game of the room, from its start: its players and its setup, its opening, then the game itself. The opening is what
 * the players do together before the game: the draw of its seed, or of its keys. Its id holds the salt of each player,
 * drawn when it took its seat, the index of the game in the room and its attempt: no secret of a game in another room of
 * the same name, nor of a former game of the room, is one of this one.
 *
 * A game without a setup, the Bid Poker, opens with null.
 */
export abstract class PlayedMatch<Game extends MatchGame<Result>, Setup = null, Result = ResultOf<Game>> {
    private readonly _players = signal<ReadonlyArray<Readonly<SeatedPlayer>>>([]);
    /** The players of the game, in the order of their seats: none until it starts */
    public readonly players: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> =>
        this._players().map((player: Readonly<SeatedPlayer>) => player.name));
    public readonly id: Signal<string> = computed((): string =>
        [...this._players().map((player: Readonly<SeatedPlayer>) => player.salt), this.index, this.attempt].join(':'));
    private readonly _setup = signal<Readonly<Setup> | null>(null);
    /** The setup of the game, picked by the first player seated: none until it starts */
    public readonly setup: Signal<Readonly<Setup> | null> = this._setup.asReadonly();
    private readonly _game = signal<Game | null>(null);
    /** The game, once its opening is over */
    public readonly game: Signal<Game | null> = this._game.asReadonly();
    public readonly result: Signal<Result | null> = computed((): Result | null => this._game()?.result() ?? null);

    /** The players the opening waits for, none before the game starts */
    public abstract readonly openingWaitingFor: Signal<ReadonlyArray<string>>;
    /** The step of the opening, from 0 */
    public abstract readonly openingStep: Signal<number>;
    /** The steps of the opening: the ones of the game follow them */
    public abstract readonly openingSteps: number;

    /**
     * @param index the index of the game in the room
     * @param attempt the openings of the game: one timing out starts the game again
     */
    protected constructor(public readonly index: number, public readonly attempt: number) {}

    /** The game starts: its players and its setup are final, its opening begins */
    public open(players: ReadonlyArray<Readonly<SeatedPlayer>>, setup: Readonly<Setup>): void {
        this._players.set(players);
        this._setup.set(setup);
    }

    public start(game: Game): void {
        this._game.set(game);
    }
}
