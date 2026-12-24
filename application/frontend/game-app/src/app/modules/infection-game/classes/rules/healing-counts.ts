import { Signal, signal } from '@angular/core';

/**
 * The vaccines each player used since its last contact, as a place knows them: they apply to its device at the next one. A
 * closed room hides the ones used in it, its player telling them itself then, and every page checks them in the end
 */
export class HealingCounts {
    private readonly _counts: ReturnType<typeof signal<ReadonlyArray<number>>>;
    public readonly counts: Signal<ReadonlyArray<number>>;

    /**
     * @param counts by player
     * @param hidden the players who may have used more, in a closed room
     */
    public constructor(counts: ReadonlyArray<number>, private readonly hidden: Set<number> = new Set()) {
        this._counts = signal<ReadonlyArray<number>>(counts);
        this.counts = this._counts.asReadonly();
    }

    /** What another place knows from now on */
    public copy(): HealingCounts {
        return new HealingCounts(this.counts(), new Set(this.hidden));
    }

    /** A player never has more vaccines than the other players: healings beyond them do nothing */
    public canHeal(player: number): boolean {
        return this.counts()[player] < this.counts().length - 1;
    }

    public heal(player: number): void {
        this.set(player, this.counts()[player] + 1);
    }

    /** A contact applied the healings of a player */
    public apply(player: number): void {
        this.hidden.delete(player);
        this.set(player, 0);
    }

    /** A player enters a closed room: what it does is not known anymore */
    public hide(player: number): void {
        this.hidden.add(player);
        this.set(player, 0);
    }

    /** Whether a player may have used so many vaccines, as it tells it */
    public mayBe(player: number, healings: number): boolean {
        const count: number = this.counts()[player];
        return this.hidden.has(player) ? healings >= count : healings === count;
    }

    private set(player: number, count: number): void {
        this._counts.update((counts: ReadonlyArray<number>) => counts.map((former: number, other: number) => other === player ? count : former));
    }
}
