import { expect, Locator, Page } from '@playwright/test';
import { getReady, readyButton, startMatch } from './match-start';
import { movedElements, watchSteadiness } from './page-steadiness';
import { RoomParticipant } from './room-participant';
import { SLOW, test as roomTest, TestRoom } from './test-room';

/** A room of the chess of its own for a test */
const test = roomTest.extend<{ chess: TestRoom }>({
    chess: async ({ browser }, use) => {
        const room: TestRoom = new TestRoom(browser, '/synchronous-chess');
        await use(room);
        await room.close();
    },
});

/** The game of the page of a participant */
const game = (participant: RoomParticipant): Locator => participant.page.locator('app-sync-chess-game');

/** What stays in place on the page of the chess while the game is played: the seats, the board, the page below it */
const STEADY: ReadonlyArray<string> = ['#seat-top', '#board-grid', '#seat-bottom', '#game-status', 'app-sync-chess-game .spectators'];

/** Alice plays white and Bob black, Carol watching: the game starts once both are ready */
async function started([alice, bob, carol]: ReadonlyArray<RoomParticipant>): Promise<void> {
    await game(alice).locator('#seat-bottom').getByRole('button', { name: 'Play white' }).click();
    await expect(game(bob).locator('#seat-top')).toHaveText('White player: alice');
    await game(bob).locator('#seat-bottom').getByRole('button', { name: 'Play black' }).click();
    await expect(game(carol).locator('#seat-top')).toHaveText('Black player: bob');
    await startMatch([alice, bob]);
}

/**
 * A player drags a piece from a cell to another one, by their index in the board as it shows it: rank 8 first, rank 1
 * first for the board seen from black
 */
async function drag(page: Page, from: number, to: number): Promise<void> {
    const cells: Locator = page.locator('#board-grid mat-grid-tile');
    const origin = await cells.nth(from).boundingBox();
    const target = await cells.nth(to).boundingBox();
    if (origin === null || target === null) {
        throw new Error('A cell is not shown');
    }
    await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
    await page.mouse.down();
    // A first small move starts the drag
    await page.mouse.move(origin.x + origin.width / 2 + 5, origin.y + origin.height / 2 + 5);
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
    await page.mouse.up();
}

test.describe('Synchronous chess', () => {
    test('seats each player at the bottom of its board, the page keeping its place until the end of the game', async ({ chess }) => {
        const participants: RoomParticipant[] = await chess.connect('alice', 'bob', 'carol');
        const [alice, bob, carol] = participants;
        // The whole board in the window, to drag its pieces
        await Promise.all(participants.map((participant: RoomParticipant) => participant.narrow(700, 1100)));
        await Promise.all(participants.map(({ page }) => watchSteadiness(page, STEADY)));

        // A single seat to take, at the bottom: white, then black once white is taken
        await game(alice).locator('#seat-bottom').getByRole('button', { name: 'Play white' }).click();
        await expect(game(bob).locator('#seat-top')).toHaveText('White player: alice');
        await expect(game(bob).locator('.row-labels').first()).toHaveText(/1\s*2\s*3\s*4\s*5\s*6\s*7\s*8/);
        await game(bob).locator('#seat-bottom').getByRole('button', { name: 'Play black' }).click();
        await expect(game(carol).locator('#seat-top')).toHaveText('Black player: bob');
        await expect(game(carol).locator('#seat-bottom')).toHaveText('White player: alice');

        // No piece moves before both players are ready
        await drag(alice.page, 53, 45);
        await expect(game(alice).locator('#game-status')).toHaveText('Click Ready when you want to start.');
        await getReady(alice);
        await expect(game(carol).locator('#seat-bottom')).toHaveText(/^White player: alice\s*Ready$/);
        await expect(game(alice).locator('#game-status')).toHaveText('Waiting for bob to be ready.');
        await readyButton(bob).click();
        await expect(game(carol).locator('#setup')).toHaveCount(0);

        // The fool's mate, black seeing its board from its side: f3 and e5, then g4 and Qh4
        await drag(alice.page, 53, 45);
        await drag(bob.page, 51, 35);
        await expect(game(carol).locator('.player-information.top-player')).toContainText('E7 -> E5');
        await drag(alice.page, 54, 38);
        await drag(bob.page, 60, 24);

        await expect(game(carol).locator('.game-result')).toHaveText('Checkmate: Black wins');
        for (const participant of participants) {
            expect(await movedElements(participant.page), participant.name).toEqual([]);
        }

        // The history of the spectator, over the game: the latest turn first, white first in a turn
        await carol.openHistory();
        await expect(carol.historyLines()).toHaveText([
            'Turn 2 · White: G2 → G4',
            'Turn 2 · Black: D8 → H4',
            'Turn 1 · White: F2 → F3',
            'Turn 1 · Black: E7 → E5',
        ]);
    });

    test('gives back its seat and its move to a player reloading the page, and asks the players to confirm leaving the game', async ({ chess }) => {
        const participants: RoomParticipant[] = await chess.connect('alice', 'bob', 'carol');
        const [alice, bob, carol] = participants;
        await Promise.all(participants.map((participant: RoomParticipant) => participant.narrow(700, 1100)));
        await started(participants);

        // White plays f3 and Black reloads its page, the game started: the browser asks to confirm
        await drag(alice.page, 53, 45);
        // The seats fixed once the game started: no player leaves its seat anymore
        await expect(game(bob).getByRole('button', { name: 'Leave the seat' })).toHaveCount(0);
        await bob.reload();
        bob.expectUnloadPrompts(1);
        await expect(game(bob).locator('#seat-bottom')).toHaveText('Black player: bob', { timeout: 60_000 });
        // Black may play once the page caught up with the game, connected to everyone again: its pawn shows its moves
        await bob.expectConnected(['alice', 'bob', 'carol']);
        await expect(async () => {
            await bob.page.locator('#board-grid mat-grid-tile').nth(51).click();
            await expect(bob.page.locator('.valid-move')).toHaveCount(2, { timeout: 1000 });
        }).toPass();
        await drag(bob.page, 51, 35);
        await expect(game(carol).locator('.player-information.top-player')).toContainText('E7 -> E5');
        // The history of Black holds the turn its page played again once reloaded, then closes: over the game, it covers
        // the bar of the room
        await bob.openHistory();
        await expect(bob.historyLines()).toHaveText(['Turn 1 · White: F2 → F3', 'Turn 1 · Black: E7 → E5']);
        await bob.page.locator('#history-close').click();
        await expect(bob.page.locator('#room-panel')).toBeHidden();

        // The spectator leaves through the app at once
        await carol.page.getByRole('link', { name: 'Home' }).click();
        await expect(carol.page).toHaveURL(/\/$/);

        // A player leaving the room from its bar is asked, keeping its seat once it cancels, the open rooms shown once it
        // confirms. The dialogs of the app lie in an overlay of their own
        await bob.leaveRoom();
        const bobDialog: Locator = bob.page.locator('.dialog-overlay');
        await expect(bobDialog).toContainText('Leave the game?');
        await bobDialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(game(bob).locator('#seat-bottom')).toHaveText('Black player: bob');
        await bob.leaveRoom();
        await bobDialog.getByRole('button', { name: 'Confirm' }).click();
        await bob.expectSetupForm();
        await bob.expectNoRoomUrl();

        // A player is asked, staying on the page once it cancels
        await alice.page.getByRole('link', { name: 'Home' }).click();
        const dialog: Locator = alice.page.locator('.dialog-overlay');
        await expect(dialog).toContainText('Leave the game?');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(alice.page).toHaveURL(/\/synchronous-chess\?room=/);
        await alice.page.getByRole('link', { name: 'Home' }).click();
        await dialog.getByRole('button', { name: 'Confirm' }).click();
        await expect(alice.page).toHaveURL(/\/$/);
    });

    test('the host frees the seat of a player away before the game starts', async ({ chess }) => {
        const [alice, bob, carol] = await chess.connect('alice', 'bob', 'carol');
        await game(bob).locator('#seat-bottom').getByRole('button', { name: 'Play white' }).click();
        await expect(game(carol).locator('#seat-top')).toHaveText('White player: bob');
        await game(carol).locator('#seat-bottom').getByRole('button', { name: 'Play black' }).click();
        await expect(game(alice).locator('#seat-top')).toHaveText('Black player: carol');
        await watchSteadiness(alice.page, STEADY);

        // White leaves before the start: the host, a spectator, frees his seat
        await bob.close();
        await game(alice).locator('#seat-bottom').getByRole('button', { name: 'Free the seat' }).click();

        // Free on every page: the host takes it, and the game may start
        await expect(game(carol).locator('#seat-top')).toHaveText('White player: Waiting');
        await game(alice).locator('#seat-bottom').getByRole('button', { name: 'Play white' }).click();
        await expect(game(carol).locator('#seat-top')).toHaveText('White player: alice');
        expect(await movedElements(alice.page)).toEqual([]);
    });

    test('plays a new game once the first one is over, the players swapping their colors, a page reloaded during it', async ({ chess }) => {
        const participants: RoomParticipant[] = await chess.connect('alice', 'bob', 'carol');
        const [alice, bob, carol] = participants;
        await Promise.all(participants.map((participant: RoomParticipant) => participant.narrow(700, 1100)));
        await started(participants);
        await drag(alice.page, 53, 45);
        await drag(bob.page, 51, 35);
        await expect(game(carol).locator('.player-information.top-player')).toContainText('E7 -> E5');
        await drag(alice.page, 54, 38);
        await drag(bob.page, 60, 24);
        await expect(game(carol).locator('.game-result')).toHaveText('Checkmate: Black wins');

        // The seats open again: the players swap them, then clear the board
        await game(alice).getByRole('button', { name: 'Leave the seat' }).click();
        await game(bob).getByRole('button', { name: 'Leave the seat' }).click();
        await expect(game(carol).locator('#seat-top')).toHaveText(/^Black player: Waiting/);
        await expect(game(bob).locator('#seat-bottom')).toHaveText(/^White player: Waiting/);
        await game(bob).locator('#seat-bottom').getByRole('button', { name: 'Play white' }).click();
        await expect(game(alice).locator('#seat-top')).toHaveText('White player: bob');
        await game(alice).locator('#seat-bottom').getByRole('button', { name: 'Play black' }).click();
        await game(bob).getByRole('button', { name: 'Play again' }).click();
        await expect(game(carol).locator('.game-result')).toHaveCount(0);
        await startMatch([bob, alice]);

        // White, now Bob, plays e4 and reloads its page, which plays it again without committing twice
        await drag(bob.page, 52, 36);
        await expect(game(bob).locator('.player-information.bottom-player')).toContainText('played');
        await bob.reload();
        bob.expectUnloadPrompts(1);
        await bob.expectConnected(['alice', 'bob', 'carol']);
        await expect(game(bob).locator('.player-information.bottom-player')).toContainText('played');
        await drag(alice.page, 51, 35);
        for (const participant of participants) {
            await participant.openHistory();
            await expect(participant.historyLines()).toHaveText(['Turn 1 · White: E2 → E4', 'Turn 1 · Black: E7 → E5']);
            await expect(participant.pastLines()).toHaveText(['Game 1, alice (White) and bob (Black): Checkmate: Black wins']);
        }
    });

    test('ends the game of a player away 30 seconds after the other one played', SLOW, async ({ chess }) => {
        const participants: RoomParticipant[] = await chess.connect('alice', 'bob', 'carol');
        const [alice, bob, carol] = participants;
        await Promise.all(participants.map((participant: RoomParticipant) => participant.narrow(700, 1100)));
        await started(participants);
        await Promise.all([alice, carol].map(({ page }) => watchSteadiness(page, STEADY)));

        // White plays f3, Black leaves: every page waits for him, White's clock runs
        await drag(alice.page, 53, 45);
        await bob.close();
        await expect(game(carol).locator('#game-status')).toHaveText('Waiting for bob to come back…');
        await expect(game(alice).locator('#game-status')).toHaveText('Waiting for bob to come back…');
        await expect(game(alice).locator('#away-clock')).toHaveText(/^\d+ s$/);

        // White claims the game once the 30 seconds are over
        await expect(game(carol).locator('.game-result')).toHaveText('Black was away when the time ran out: White wins', { timeout: 60_000 });
        await expect(game(alice).locator('.game-result')).toHaveText('Black was away when the time ran out: White wins');
        await expect(game(carol).locator('#game-status')).toHaveText('');
        await expect(game(alice).locator('#away-clock')).toHaveCount(0);
        for (const participant of [alice, carol]) {
            expect(await movedElements(participant.page), participant.name).toEqual([]);
        }
        await carol.openHistory();
        await expect(carol.historyLines().first()).toHaveText('Black was away when the time ran out');
    });
});
