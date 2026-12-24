import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { Publication } from '../contacts/contact-ledger';
import { Letter } from '../contacts/player-envelopes';
import { SealedEnvelope } from '../contacts/sealed-envelope';
import { InfectionDraw } from '../draw/infection-draw';
import { Stay } from '../rules/isolated-rooms';
import { ClosedRoom } from './closed-room';

/** An envelope of a closed room, on the chain */
export interface SealedMove {
    readonly author: number;
    readonly seal: SealedEnvelope;
    readonly message: AppMessage;
    readonly at: number;
}

/** What every page holds of a stay in a closed room: its envelopes. A page opening them plays the room again */
export class StayRecord {
    /** The envelopes, in the order of the chain */
    public readonly sealed: SealedMove[] = [];
    /** The room as this page follows it, null when the local player is not in it */
    public room: ClosedRoom | null = null;

    /** @param close makes the room as it closed */
    public constructor(public readonly stay: Stay, private readonly draw: InfectionDraw, public readonly close: () => ClosedRoom) {}

    /** The players an envelope of the room is for */
    public othersThan(player: number): ReadonlyArray<number> {
        return this.stay.players.filter((other: number) => other !== player);
    }

    public get moveContext(): string {
        return this.draw.context('stay', this.stay.id, 'move');
    }

    public get publicationContext(): string {
        return this.draw.context('stay', this.stay.id, 'publication');
    }

    public moveLetter({ author, seal }: SealedMove): Letter {
        return { context: this.moveContext, author, recipients: this.othersThan(author), envelope: seal };
    }

    public publicationLetter({ player, seal }: Pick<Publication, 'player' | 'seal'>): Letter {
        return { context: this.publicationContext, author: player, recipients: this.othersThan(player), envelope: seal };
    }

    /** The letters of the room, for its players to give their keys */
    public letters(): ReadonlyArray<Letter> {
        return this.sealed.map((move: SealedMove) => this.moveLetter(move));
    }

    /**
     * Plays the room again
     *
     * @param open the text of an envelope, undefined when nobody opens it
     * @param end the rank of the envelope to stop before, none to play them all
     */
    public async play(open: (letter: Letter, message: AppMessage) => Promise<string | undefined>, end?: number): Promise<ClosedRoom> {
        const room: ClosedRoom = this.close();
        for (const move of this.sealed.slice(0, end)) {
            room.play(move.author, await open(this.moveLetter(move), move.message), move.message, move.at);
        }
        return room;
    }
}
