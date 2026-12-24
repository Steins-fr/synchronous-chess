import { computed, Signal, signal } from '@angular/core';
import { PlayedMatch } from '@app/modules/game-table/classes/played-match';
import { InfectionMoves } from '../contacts/infection-moves';
import { MatchPlayer } from '../contacts/match-player';
import { DrawStep, InfectionDraw } from '../draw/infection-draw';
import { DrawPlayer } from '../draw/draw-player';
import { InfectionGameState } from '../rules/infection-game-state';
import { InfectionSetup } from '../rules/infection-rules';

/** The draw of a match, with the part of the local player in it: none for a spectator */
export interface MatchDraw {
    readonly draw: InfectionDraw;
    readonly player: DrawPlayer | null;
}

/** The moves of a match, with the part of the local player in it: none for a spectator */
export interface MatchMoves {
    readonly moves: InfectionMoves;
    readonly player: MatchPlayer | null;
}

/** The steps of the draw before the match: the keys, the deals, the verdicts, then a rotation for each player up to the 8 of a table */
const OPENING_STEPS: number = DrawStep.ROTATIONS + 8;

/** A match of the room, from its start: its players, its setup, the draw of the first infected, then the match */
export class PlayedInfectionGame extends PlayedMatch<InfectionGameState, InfectionSetup> {
    private readonly _draw = signal<Readonly<MatchDraw> | null>(null);
    /** The draw of the first infected, none before the match starts */
    public readonly draw: Signal<Readonly<MatchDraw> | null> = this._draw.asReadonly();
    // A draw is not reactive: it changes with each of its messages applied
    private readonly drawVersion = signal<number>(0);
    public override readonly openingWaitingFor: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => {
        this.drawVersion();
        return (this._draw()?.draw.waitingFor ?? []).map((player: number) => this.players()[player]);
    });
    public override readonly openingStep: Signal<number> = computed((): number => {
        this.drawVersion();
        return this._draw()?.draw.step ?? 0;
    });
    private readonly _moves = signal<Readonly<MatchMoves> | null>(null);
    /** The moves of the match, none before the first infected are drawn */
    public readonly moves: Signal<Readonly<MatchMoves> | null> = this._moves.asReadonly();
    public override readonly openingSteps: number = OPENING_STEPS;

    public constructor(index: number, attempt: number) {
        super(index, attempt);
    }

    /** The players of the match are known: they draw the first infected */
    public openDraw(draw: Readonly<MatchDraw>): void {
        this._draw.set(draw);
    }

    /** The first infected are drawn: the players meet */
    public meet(moves: Readonly<MatchMoves>): void {
        this._moves.set(moves);
        this.start(moves.moves.game);
    }

    /** A message of the draw applied */
    public drew(): void {
        this.drawVersion.update((version: number) => version + 1);
    }
}
