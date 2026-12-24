import { Signal } from '@angular/core';
import { CryptoHelper } from '@app/helpers/crypto.helper';
import { DerivedSecrets } from '@app/modules/mental-poker/classes/derived-secrets';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { KeptSecrets } from '@app/modules/mental-poker/classes/kept-secrets';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { KeyDeal, maskShare, ThresholdKey } from '@app/modules/mental-poker/classes/threshold-key';
import { proveEqualLogs } from '@app/modules/mental-poker/classes/zk-proofs';
import {
    DealComplaint, IGGameSessionType, InfectionDealMessage, InfectionDrawPayloads, InfectionKeyMessage, InfectionRotateMessage, ProvenPairKey,
} from '../game-sessions/infection-messages';
import { DrawStep, InfectionDraw, pairKeyOf } from './infection-draw';
import { InfectionSecrets, SecretRotation } from './infection-secrets';

/** A message of the draw, its match left out: the session adds it */
export type DrawMove = {
    [Type in keyof InfectionDrawPayloads]: { readonly type: Type; readonly payload: Omit<InfectionDrawPayloads[Type], 'game' | 'attempt'> };
}[keyof InfectionDrawPayloads];

/** What the local player seals its messages to another one with, and opens the ones of the other one */
export interface SealingKeys {
    /** The secret of its own envelopes */
    readonly journal: string;
    /** The key both players share */
    readonly pairKey: bigint;
}

/**
 * The part of the local player in the draw: it makes its messages from its secrets, kept in the tab. Its page reloaded
 * makes the same ones again, the first in the chain counting
 */
export class DrawPlayer {
    /** The page lost the secrets of its player: it can not take part in the match anymore */
    public readonly lost: Signal<boolean>;

    private readonly cipher: ExponentialElGamal;
    private readonly kept: KeptSecrets<string, InfectionSecrets>;
    private readonly pairKeys = new Map<number, bigint>();
    private checked: boolean = false;
    private _keyShare?: bigint;

    /** @param player the index of the local player */
    public constructor(private readonly draw: InfectionDraw, private readonly player: number, private readonly store: SecretStore<string>) {
        this.cipher = draw.options.cipher;
        this.kept = new KeptSecrets<string, InfectionSecrets>({
            store,
            id: draw.options.id,
            parse: (seed: string) => new InfectionSecrets(this.cipher, seed),
            lostWarning: `The secrets of the match ${ draw.options.id } are lost, its player can not play it anymore`,
        });
        this.lost = this.kept.lost;
    }

    /** What the draw waits for from the local player, none when it is not its turn, or its secrets lost */
    public async move(): Promise<DrawMove | null> {
        if (!this.draw.waitingFor.includes(this.player)) {
            return null;
        }
        const step: number = this.draw.step;
        const secrets: InfectionSecrets | undefined = await this.secrets();
        // The draw went on meanwhile, as the page catches up: a rotation out of its turn would be taken for a false one
        if (secrets === undefined || this.draw.step !== step) {
            return null;
        }

        switch (step) {
            case DrawStep.KEYS:
                return { type: IGGameSessionType.KEY, payload: await this.giveKey(secrets) };
            case DrawStep.DEALS:
                return { type: IGGameSessionType.DEAL, payload: await this.deal(secrets) };
            case DrawStep.VERDICTS:
                return { type: IGGameSessionType.VERDICT, payload: { complaint: await this.complaint(secrets) } };
            default:
                return { type: IGGameSessionType.ROTATE, payload: await this.rotate(secrets) };
        }
    }

    /** The share of the local player of the key of the draw, once the draw is done: undefined when its secrets are lost */
    public async keyShare(): Promise<bigint | undefined> {
        const secrets: InfectionSecrets | undefined = await this.secrets();

        if (secrets !== undefined && this._keyShare === undefined) {
            await this.complaint(secrets);
        }
        return this._keyShare;
    }

    /** The keys of the envelopes between the local player and another one: undefined when its secrets are lost */
    public async sealingKeys(other: number): Promise<SealingKeys | undefined> {
        const secrets: InfectionSecrets | undefined = await this.secrets();
        return secrets && { journal: await secrets.journal(), pairKey: await this.pairKey(secrets, other) };
    }

    /** The key the local player shares with another one, for every page to judge what this one sealed: undefined when its secrets are lost */
    public async provenPairKey(other: number): Promise<ProvenPairKey | undefined> {
        const secrets: InfectionSecrets | undefined = await this.secrets();
        return secrets && this.provePairKey(secrets, other);
    }

    /** The secret of its own envelopes, disclosed once the meetings are over: undefined when it is lost */
    public async journal(): Promise<string | undefined> {
        return (await this.secrets())?.journal();
    }

    /** What the player blinds its veiled state with, to read it: undefined when its secrets are lost */
    public async blindingSecret(visit: number, veiled: ElGamalCipherText): Promise<bigint | undefined> {
        return (await this.secrets())?.blinding(visit, veiled);
    }

    /** The match is over, or its draw started again: its secrets serve no more */
    public forget(): void {
        this.store.remove(this.draw.options.id);
    }

    /**
     * The secrets of the player, drawn before its first message. The ones of the tab are not always the ones its messages
     * in the chain were made with, when the storage is blocked: they are lost then
     */
    private async secrets(): Promise<InfectionSecrets | undefined> {
        const key: bigint | undefined = this.draw.keys.get(this.player);
        const secrets: InfectionSecrets | undefined = this.kept.load(key === undefined ? (): string => DerivedSecrets.drawSeed() : undefined);

        if (secrets === undefined || key === undefined || this.checked) {
            return secrets;
        }
        if (this.cipher.power(await secrets.exchangeSecret()) !== key) {
            this.kept.drop();
            return undefined;
        }
        this.checked = true;
        return secrets;
    }

    private async giveKey(secrets: InfectionSecrets): Promise<Omit<InfectionKeyMessage, 'game' | 'attempt'>> {
        const secret: bigint = await secrets.exchangeSecret();
        const key: bigint = this.cipher.power(secret);
        return {
            key: key.toString(16),
            proof: await proveEqualLogs(this.cipher, this.draw.context('key', this.player), [this.cipher.generator], [key], secret),
            journal: await CryptoHelper.sha256(await secrets.journal()),
        };
    }

    private async deal(secrets: InfectionSecrets): Promise<Omit<InfectionDealMessage, 'game' | 'attempt'>> {
        const { players, pause } = this.draw.options;
        const deal: KeyDeal = await secrets.deal(players);
        const shares: Array<string | null> = [];
        for (let recipient = 0; recipient < players; recipient++) {
            shares.push(recipient === this.player ? null : (await maskShare(this.cipher, await this.pairKey(secrets, recipient),
                this.draw.context('share', this.player, recipient), deal.shareFor(recipient))).toString(16));
            await pause();
        }
        return {
            commitments: deal.commitments.map((commitment: bigint) => commitment.toString(16)),
            proof: await deal.prove(this.draw.context('deal', this.player)),
            shares,
        };
    }

    /** Checks the values dealt to the player, its share of the key being their sum: the first wrong one is told */
    private async complaint(secrets: InfectionSecrets): Promise<DealComplaint | null> {
        const { players, pause } = this.draw.options;
        const received: bigint[] = [(await secrets.deal(players)).shareFor(this.player)];
        for (let dealer = 0; dealer < players; dealer++) {
            if (dealer === this.player) {
                continue;
            }
            const pairKey: bigint = await this.pairKey(secrets, dealer);
            const share: bigint | undefined = await this.draw.dealtShare(dealer, this.player, pairKey);
            if (share === undefined) {
                return { dealer, ...await this.provePairKey(secrets, dealer) };
            }
            received.push(share);
            await pause();
        }
        this._keyShare = ThresholdKey.secretShare(this.cipher, received);
        return null;
    }

    private async provePairKey(secrets: InfectionSecrets, other: number): Promise<ProvenPairKey> {
        const [secret, pairKey] = [await secrets.exchangeSecret(), await this.pairKey(secrets, other)];
        const [key, otherKey] = [this.draw.keys.get(this.player) as bigint, this.draw.keys.get(other) as bigint];
        return {
            pairKey: pairKey.toString(16),
            proof: await proveEqualLogs(this.cipher, this.draw.context('verdict', this.player, other), [this.cipher.generator, otherKey], [key, pairKey], secret),
        };
    }

    private async rotate(secrets: InfectionSecrets): Promise<Omit<InfectionRotateMessage, 'game' | 'attempt'>> {
        const { rotation, list: input } = this.draw;
        const { offset, randomness }: SecretRotation = await secrets.rotation(input);
        const list = await rotation.rotate(input, offset, randomness);
        return {
            list: list.map((cipherText) => ExponentialElGamal.toHex(cipherText)),
            proof: await rotation.prove(this.draw.context('rotation', this.player), input, list, offset, randomness),
        };
    }

    /** The key the player shares with another one */
    private async pairKey(secrets: InfectionSecrets, other: number): Promise<bigint> {
        const known: bigint | undefined = this.pairKeys.get(other);
        if (known !== undefined) {
            return known;
        }
        const pairKey: bigint = pairKeyOf(this.cipher, await secrets.exchangeSecret(), this.draw.keys.get(other) as bigint);
        this.pairKeys.set(other, pairKey);
        return pairKey;
    }
}
