import { Signal, signal } from '@angular/core';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { Room } from './room';

/**
 * How far the clock of this page runs from the time of the chain: the shortest delay from the time of a block to its
 * reception, which the network only makes longer. A time of the chain is over by this clock no sooner than on the chain, a
 * message sent then ordered after it.
 */
export class ChainClock {
    private readonly _offset = signal<number | null>(null);
    /** The milliseconds the clock of this page is ahead of the chain, null until a block received live tells it */
    public readonly offset: Signal<number | null> = this._offset.asReadonly();
    private sequencer: string | undefined;

    /** Another room, another chain */
    public reset(): void {
        this._offset.set(null);
    }

    /**
     * A message comes from the chain. The history, received long after its blocks, tells nothing; another sequencer, another
     * clock: the estimate starts again
     */
    public observe(room: Pick<Room<object>, 'isHistory' | 'sequencedBy' | 'sequencedAt'>, message: AppMessage): void {
        if (room.isHistory(message)) {
            return;
        }
        const sequencer: string | undefined = room.sequencedBy(message);
        const delay: number = Date.now() - (room.sequencedAt(message) ?? Date.now());
        const former: number | null = this._offset();
        this._offset.set(former !== null && this.sequencer === sequencer ? Math.min(former, delay) : delay);
        this.sequencer = sequencer;
    }

    /** The time of the chain now, by the clock of this page: its own time while no block told more */
    public now(): number {
        return Date.now() - (this._offset() ?? 0);
    }
}
