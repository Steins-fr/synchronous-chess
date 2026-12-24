import { computed, Signal, signal } from '@angular/core';
import { MatchGame, PlayedMatch, ResultOf } from '@app/modules/game-table/classes/played-match';
import { SeatedPlayer } from '@app/modules/game-table/classes/table-seats';
import { DrawPhase, FairDraw } from './fair-draw';

/** The steps of the draw before the game: its commitments, then its reveals */
const DRAW_STEPS: number = 2;

/** A game of the room whose opening is the draw of its seed */
export class PlayedCommitRevealGame<Game extends MatchGame<Result>, Setup = null, Result = ResultOf<Game>> extends PlayedMatch<Game, Setup, Result> {
    private readonly _draw = signal<FairDraw | null>(null);
    // A draw is not reactive: it changes with each of its messages applied
    private readonly drawVersion = signal<number>(0);
    /** The phase of the draw of the seed, none before the game starts */
    public readonly drawPhase: Signal<DrawPhase | null> = computed((): DrawPhase | null => {
        this.drawVersion();
        return this._draw()?.phase ?? null;
    });
    public override readonly openingWaitingFor: Signal<ReadonlyArray<string>> = computed((): ReadonlyArray<string> => {
        this.drawVersion();
        return this._draw()?.waitingFor ?? [];
    });
    public override readonly openingStep: Signal<number> = computed((): number => Number(this.drawPhase() === DrawPhase.REVEALING));
    public override readonly openingSteps: number = DRAW_STEPS;

    public constructor(index: number, attempt: number) {
        super(index, attempt);
    }

    public get draw(): FairDraw | null {
        return this._draw();
    }

    /** The context of the draw of the seed */
    public get drawContext(): string {
        return `${ this.id() }:draw`;
    }

    /** The game starts: its players and its setup are final, they draw its seed */
    public override open(players: ReadonlyArray<Readonly<SeatedPlayer>>, setup: Readonly<Setup>): void {
        super.open(players, setup);
        this._draw.set(new FairDraw(this.drawContext, this.players()));
    }

    /** A message of the draw applied */
    public drew(): void {
        this.drawVersion.update((version: number) => version + 1);
    }
}
