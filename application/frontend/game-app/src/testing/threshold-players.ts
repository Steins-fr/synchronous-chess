import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { KeyDeal, ThresholdKey, thresholdOf } from '@app/modules/mental-poker/classes/threshold-key';

/** The players of a game who dealt the shares of its key */
export interface ThresholdPlayers {
    readonly deals: ReadonlyArray<KeyDeal>;
    readonly key: ThresholdKey;
    /** The share of the key of each player */
    readonly shares: ReadonlyArray<bigint>;
}

export function dealThresholdKey(cipher: ExponentialElGamal, players: number): ThresholdPlayers {
    const deals: ReadonlyArray<KeyDeal> = Array.from({ length: players }, () =>
        new KeyDeal(cipher, Array.from({ length: thresholdOf(players) }, () => cipher.randomScalar())));

    return {
        deals,
        key: new ThresholdKey(cipher, deals.map(({ commitments }: KeyDeal) => commitments)),
        shares: deals.map((_, player: number) => ThresholdKey.secretShare(cipher, deals.map((deal: KeyDeal) => deal.shareFor(player)))),
    };
}
