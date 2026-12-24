import { InfectionDrawMessage } from '@app/modules/infection-game/classes/game-sessions/infection-messages';
import { DrawPlayer } from '@app/modules/infection-game/classes/draw/draw-player';
import { InfectionDraw } from '@app/modules/infection-game/classes/draw/infection-draw';
import { ElGamalCipherText, ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { TestHelper } from '@testing/test.helper';

/** A draw of the first infected made to its end, with the part of each player in it */
export interface MadeDraw {
    readonly draw: InfectionDraw;
    readonly players: ReadonlyArray<DrawPlayer>;
    /** What a cipher text hides, every player giving its share: undefined above 15, the greatest state of a device */
    decrypt(cipherText: ElGamalCipherText): Promise<number | undefined>;
}

/** The players draw the first infected, their secrets in the session storage */
export async function makeDraw(cipher: ExponentialElGamal, players: number, worlds: number): Promise<MadeDraw> {
    const draw = new InfectionDraw({ id: 'match', players, worlds, cipher, pause: () => Promise.resolve() });
    const drawPlayers: ReadonlyArray<DrawPlayer> = Array.from({ length: players }, (_, player: number) =>
        new DrawPlayer(draw, player, new SecretStore<string>('infection', 'room', `player-${ player }`)));
    while (!draw.done) {
        const player: number = draw.waitingFor[0];
        await draw.apply(player, TestHelper.cast<InfectionDrawMessage>({ from: `player-${ player }`, ...await drawPlayers[player].move() }));
    }
    return {
        draw,
        players: drawPlayers,
        decrypt: async (cipherText: ElGamalCipherText): Promise<number | undefined> => {
            const shares = new Map<number, bigint>();
            for (const [index, player] of drawPlayers.entries()) {
                shares.set(index, cipher.share(cipherText, await player.keyShare() as bigint));
            }
            return draw.thresholdKey.decrypt(cipherText, shares, 15);
        },
    };
}
