import { blind, Blinding, readBlinded, verifyBlinding } from '@app/modules/mental-poker/classes/blinded-reading';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { modPow } from '@app/modules/mental-poker/classes/sra-cipher';
import { ProvenShare } from '@app/modules/mental-poker/classes/threshold-key';
import { InfectionDraw } from '../draw/infection-draw';
import { DrawPlayer } from '../draw/draw-player';
import { DeviceState } from '../rules/device';
import { decodeState, healInWorlds, maxStateOf } from '../rules/worlds';

/** The reading of a device, during a stay in the check room, as the chain holds it */
interface CheckReading {
    readonly player: number;
    /** The veiled state of the player, as it entered */
    readonly veiled: ElGamalCipherText;
    /** What the other pages answer: the state blinded by its player, none before it asked */
    readonly blinded: bigint | null;
    /** The answers, by player */
    readonly shares: ReadonlyMap<number, bigint>;
}

/** The device of the local player, as it read it */
export interface DeviceReading {
    /** The stay in the check room */
    readonly visit: number;
    /** None when no rule gives what it reads: a player it touched forged its state */
    readonly state: DeviceState | null;
}

/**
 * The readings of the check room, alike on every page: a player blinds its veiled state, a majority of the players
 * decrypts it, itself included, and it alone removes the blinding.
 */
export class CheckRoom {
    private readonly readings = new Map<number, CheckReading>();

    public constructor(private readonly draw: InfectionDraw) {}

    /** A player entered: it reads its state as it is then */
    public enter(visit: number, player: number, veiled: ElGamalCipherText): void {
        this.readings.set(visit, { player, veiled, blinded: null, shares: new Map() });
    }

    public reading(visit: number): CheckReading | undefined {
        return this.readings.get(visit);
    }

    /** Enough players answered: with its own share, the player of the stay reads its device */
    public isAnswered(visit: number): boolean {
        return (this.readings.get(visit)?.shares.size ?? 0) >= this.draw.thresholdKey.threshold - 1;
    }

    /** Whether the page of a player is to answer a stay, of another player who asked for it */
    public awaits(visit: number, player: number): boolean {
        const reading: CheckReading | undefined = this.readings.get(visit);
        return reading !== undefined && reading.blinded !== null && reading.player !== player && !reading.shares.has(player) && !this.isAnswered(visit);
    }

    /**
     * The player of a stay asks the other pages for their answers
     *
     * @returns whether the value is its own state blinded, checked before any page answers
     */
    public async ask(visit: number, value: unknown, proof: unknown): Promise<boolean> {
        const reading: CheckReading = this.readings.get(visit) as CheckReading;
        const blinded: bigint | undefined = this.cipher.parseValue(value);
        if (blinded === undefined || !await verifyBlinding(this.cipher, this.askContext(visit, reading.player), reading.veiled, blinded, proof)) {
            return false;
        }
        this.readings.set(visit, { ...reading, blinded });
        return true;
    }

    /**
     * A player answers a stay awaiting it
     *
     * @returns whether the share is made with its share of the key
     */
    public async answer(visit: number, player: number, value: unknown, proof: unknown): Promise<boolean> {
        const reading: CheckReading = this.readings.get(visit) as CheckReading;
        const share: bigint | undefined = this.cipher.parseValue(value);
        if (share === undefined
            || !await this.draw.thresholdKey.verifyShare(this.answerContext(visit, player), reading.blinded as bigint, player, share, proof)) {
            return false;
        }
        this.readings.set(visit, { ...reading, shares: new Map([...reading.shares, [player, share]]) });
        return true;
    }

    /** What the local player asks the other pages, undefined when its secrets are lost */
    public async blindingOf(visit: number, drawPlayer: DrawPlayer): Promise<Blinding | undefined> {
        const { player, veiled }: CheckReading = this.readings.get(visit) as CheckReading;
        const secret: bigint | undefined = await drawPlayer.blindingSecret(visit, veiled);
        return secret === undefined ? undefined : blind(this.cipher, this.askContext(visit, player), veiled, secret);
    }

    /** The answer of the local player, undefined when its secrets are lost */
    public async answerOf(visit: number, player: number, drawPlayer: DrawPlayer): Promise<ProvenShare | undefined> {
        const { blinded }: CheckReading = this.readings.get(visit) as CheckReading;
        const keyShare: bigint | undefined = await drawPlayer.keyShare();
        return keyShare === undefined ? undefined : this.draw.thresholdKey.proveShare(this.answerContext(visit, player), blinded as bigint, player, keyShare);
    }

    /**
     * The device of the local player, the player of the stay, once answered: undefined when its secrets are lost
     *
     * @param healings the vaccines it used since its last contact, as it entered
     */
    public async read(visit: number, drawPlayer: DrawPlayer, healings: number): Promise<DeviceReading | undefined> {
        const { player, veiled, blinded, shares }: CheckReading = this.readings.get(visit) as CheckReading;
        const [secret, keyShare] = [await drawPlayer.blindingSecret(visit, veiled), await drawPlayer.keyShare()];
        if (secret === undefined || keyShare === undefined) {
            return undefined;
        }
        const own: bigint = modPow(blinded as bigint, keyShare, this.cipher.group.prime);
        const encoded: number | undefined = readBlinded(this.cipher, this.draw.thresholdKey, veiled, secret,
            new Map([[player, own], ...shares]), maxStateOf(this.draw.options.players));
        return { visit, state: encoded === undefined ? null : decodeState(healInWorlds([encoded], healings)[0]) };
    }

    /** The stays of a player whose reading is answered, the latest last */
    public answeredVisits(player: number): ReadonlyArray<number> {
        return [...this.readings.entries()].filter(([visit, reading]: [number, CheckReading]) => reading.player === player && this.isAnswered(visit))
            .map(([visit]: [number, CheckReading]) => visit);
    }

    private get cipher(): ExponentialElGamal {
        return this.draw.options.cipher;
    }

    private askContext(visit: number, player: number): string {
        return this.draw.context('check', visit, 'ask', player);
    }

    private answerContext(visit: number, player: number): string {
        return this.draw.context('check', visit, 'answer', player);
    }
}
