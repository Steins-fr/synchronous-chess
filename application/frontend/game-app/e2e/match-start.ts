import { expect, Locator } from '@playwright/test';
import { RoomParticipant } from './room-participant';

/** The button of a seated player telling it is ready, before a match */
export const readyButton = (player: RoomParticipant): Locator => player.page.locator('#ready');

/** A player gets ready, others still awaited */
export async function getReady(player: RoomParticipant): Promise<void> {
    await readyButton(player).click();
    await expect(readyButton(player)).toHaveAttribute('aria-pressed', 'true');
}

/** The seated players get ready one after the other: the match starts with the last one only, on every page */
export async function startMatch(players: ReadonlyArray<RoomParticipant>): Promise<void> {
    const last: RoomParticipant = players.at(-1) as RoomParticipant;
    for (const player of players.slice(0, -1)) {
        await getReady(player);
    }
    await expect(last.page.locator('#ready-count')).toHaveText(`Ready: ${ players.length - 1 }/${ players.length }`);
    await readyButton(last).click();
    for (const { page } of players) {
        await expect(page.locator('#setup')).toHaveCount(0);
    }
}

/**
 * The first player seated picks the settings of the match: the other ones read them live, without changing them, and a
 * ready given before is withdrawn
 */
export async function pickSettings(players: ReadonlyArray<RoomParticipant>, picks: ReadonlyArray<string>): Promise<void> {
    const [first, ...others] = players;
    const setting = (player: RoomParticipant, name: string): Locator => player.page.locator('#setup').getByRole('radio', { name, exact: true });

    for (const pick of picks) {
        await getReady(others[0]);
        await setting(first, pick).click();
        for (const player of others) {
            await expect(setting(player, pick)).toBeChecked();
            await expect(setting(player, pick)).toBeDisabled();
        }
        await expect(readyButton(others[0])).toHaveAttribute('aria-pressed', 'false');
    }
}
