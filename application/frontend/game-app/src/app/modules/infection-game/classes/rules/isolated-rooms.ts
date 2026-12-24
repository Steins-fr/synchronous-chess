import { computed, Signal, signal } from '@angular/core';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { isOver } from './contact-board';
import { InfectionRules, roomCountOf } from './infection-rules';

/** A room closed by one of its players: they stay alone in it, the same ones, until it opens. The times are the ones of the chain */
export interface Stay {
    /** The rank of the stay in the match */
    readonly id: number;
    readonly room: number;
    readonly players: ReadonlyArray<number>;
    readonly closedAt: number;
    /** None while the room is closed */
    readonly endedAt: number | null;
}

/** A player out of a closed room, whose device the other pages do not know yet: it touches nobody meanwhile */
export interface Unsettled {
    readonly stay: number;
    /** Its page gave its device, veiled again: another player of the stay is to vouch for it */
    readonly publishedAt: number | null;
}

interface RoomsState {
    /** The room of each player, none in the hall */
    readonly places: ReadonlyArray<number | null>;
    readonly stays: ReadonlyArray<Stay>;
    readonly unsettled: ReadonlyMap<number, Unsettled>;
}

/**
 * The isolated rooms of a match, as every page knows them: who is in, and which ones are closed. A room is entered while it
 * is open. Closed, only its players know what they do and say in it; it opens again as soon as one of them leaves, or once
 * its time is over, everyone back in the hall then
 */
export class IsolatedRooms {
    public readonly count: number = roomCountOf(this.rules, this.players);
    private readonly _state = signal<Readonly<RoomsState>>({
        places: Array.from({ length: this.players }, () => null), stays: [], unsettled: new Map(),
    });
    public readonly places: Signal<ReadonlyArray<number | null>> = computed(() => this._state().places);
    /** The rooms closed since the match started, open again or not */
    public readonly stays: Signal<ReadonlyArray<Stay>> = computed(() => this._state().stays);
    public readonly unsettled: Signal<ReadonlyMap<number, Unsettled>> = computed(() => this._state().unsettled);

    public constructor(private readonly rules: InfectionRules, private readonly players: number) {}

    public playersIn(room: number): ReadonlyArray<number> {
        return this.places().flatMap((place: number | null, player: number) => place === room ? [player] : []);
    }

    /** The stay in progress in a room, none while it is open */
    public stayIn(room: number): Stay | undefined {
        return this.stays().find((stay: Stay) => stay.room === room && stay.endedAt === null);
    }

    /** The stay in progress of a player, none out of a closed room */
    public stayOf(player: number): Stay | undefined {
        return this.stays().find(({ players, endedAt }: Stay) => endedAt === null && players.includes(player));
    }

    /**
     * A player enters a room open with a free place, or goes back to the hall: a closed room it leaves opens again
     *
     * @param room null for the hall
     */
    public move(player: number, room: number | null, at: number): Applied {
        if (room === this.places()[player] || (room !== null && !this.isFree(room))) {
            return Applied.IGNORED;
        }

        this.end(this.stays().filter((stay: Stay) => stay === this.stayOf(player)), at);
        this.place([player], room);
        return Applied.APPLIED;
    }

    /** Whether a player may close its room: enough players in it, their devices known, and none of them closed in too often already */
    public canClose(player: number): boolean {
        const room: number | null = this.places()[player];
        const players: ReadonlyArray<number> = room === null || this.stayIn(room) !== undefined ? [] : this.settledIn(room);
        return players.includes(player) && players.length >= this.rules.minRoomPlayers
            && players.every((other: number) => this.stays().filter((stay: Stay) => stay.players.includes(other)).length < this.rules.maxStays);
    }

    /**
     * A player closes its room, with the other ones in it. One whose device is not known yet can not stay: it is back in the hall
     *
     * @param seen the players its page sees in the room: another one entering or leaving meanwhile, it stays open
     * @returns the stay, none when the room stays open
     */
    public close(player: number, seen: unknown, at: number): Stay | undefined {
        const room: number | null = this.places()[player];
        const inside: ReadonlyArray<number> = room === null ? [] : this.playersIn(room);

        if (room === null || !this.canClose(player) || !Array.isArray(seen) || seen.length !== inside.length || !inside.every((other: number) => seen.includes(other))) {
            return undefined;
        }
        const players: ReadonlyArray<number> = this.settledIn(room);
        const stay: Stay = { id: this.stays().length, room, players, closedAt: at, endedAt: null };
        this.place(inside.filter((other: number) => !players.includes(other)), null);
        this.patch({ stays: [...this.stays(), stay] });
        return stay;
    }

    /** The time goes on: the rooms closed for too long open again, their players back in the hall */
    public elapse(at: number): void {
        this.stays().filter(({ closedAt, endedAt }: Stay) => endedAt === null && isOver(closedAt, this.rules.roomTime, at)).forEach((stay: Stay) => {
            this.end([stay], stay.closedAt + this.rules.roomTime * 1000);
            this.place(stay.players, null);
        });
    }

    /** The meetings are over: nobody stays in a room, and no device is to be known anymore */
    public clear(at: number): void {
        this.end(this.stays().filter(({ endedAt }: Stay) => endedAt === null), at);
        this.patch({ places: this.places().map(() => null), unsettled: new Map() });
    }

    /** The page of a player out of a closed room gives its device, once */
    public publish(player: number, stay: number, at: number): Applied {
        const unsettled: Unsettled | undefined = this.unsettled().get(player);
        if (unsettled?.stay !== stay || unsettled.publishedAt !== null) {
            return Applied.IGNORED;
        }
        this.patch({ unsettled: new Map(this.unsettled()).set(player, { stay, publishedAt: at }) });
        return Applied.APPLIED;
    }

    /** Whether the device a player gave out of a stay waits for another one to vouch for it */
    public awaitsVouch(player: number, stay: number): boolean {
        const unsettled: Unsettled | undefined = this.unsettled().get(player);
        return unsettled?.stay === stay && unsettled.publishedAt !== null;
    }

    /** Every page knows the device of a player: it meets the other ones again */
    public settle(player: number): void {
        const unsettled = new Map(this.unsettled());
        unsettled.delete(player);
        this.patch({ unsettled });
    }

    /** The players in a room whose device every page knows */
    private settledIn(room: number): ReadonlyArray<number> {
        return this.playersIn(room).filter((player: number) => !this.unsettled().has(player));
    }

    private isFree(room: number): boolean {
        return Number.isInteger(room) && room >= 0 && room < this.count && this.stayIn(room) === undefined && this.playersIn(room).length < this.rules.roomPlaces;
    }

    private end(stays: ReadonlyArray<Stay>, at: number): void {
        this.patch({
            stays: this.stays().map((stay: Stay) => stays.includes(stay) ? { ...stay, endedAt: at } : stay),
            unsettled: new Map([...this.unsettled(), ...stays.flatMap(({ id, players }: Stay) =>
                players.map((player: number) => [player, { stay: id, publishedAt: null }] as const))]),
        });
    }

    private place(players: ReadonlyArray<number>, room: number | null): void {
        this.patch({ places: this.places().map((former: number | null, player: number) => players.includes(player) ? room : former) });
    }

    private patch(changes: Partial<RoomsState>): void {
        this._state.update((state: Readonly<RoomsState>) => ({ ...state, ...changes }));
    }
}
