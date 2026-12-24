import { expect, Locator } from '@playwright/test';
import { pickSettings, startMatch } from './match-start';
import { movedElements, watchSteadiness } from './page-steadiness';
import { RoomParticipant } from './room-participant';
import { SLOW, test as roomTest, TestRoom } from './test-room';

/** A room of the Infection Game of its own for a test */
const test = roomTest.extend<{ infectionGame: TestRoom }>({
    infectionGame: async ({ browser }, use) => {
        const room: TestRoom = new TestRoom(browser, '/infection-game');
        await use(room);
        await room.close();
    },
});

/** The table of the page of a participant */
const table = (participant: RoomParticipant): Locator => participant.page.locator('app-infection-table');
const status = (participant: RoomParticipant): Locator => table(participant).getByRole('status');
const button = (participant: RoomParticipant, name: string): Locator => table(participant).getByRole('button', { name, exact: true });

/** The isolated room of a table of 5 players */
const isolatedRoom = (participant: RoomParticipant): Locator => table(participant).locator('app-infection-room');

/** What stays in place while the players meet: the requests, the contacts and the check room move none of it */
const STEADY: ReadonlyArray<string> = ['#first-infected', '#hall', '#check-room', '#last-event', '#seat-0', '#seat-1', '#seat-2', '#seat-3', '#seat-4'];

/** The players sit on the first seats, in their order, the spectator watches: they get ready, then draw the first infected */
async function started(room: TestRoom, players: ReadonlyArray<string>, spectator: string, picks: ReadonlyArray<string> = []): Promise<RoomParticipant[]> {
    const participants: RoomParticipant[] = await room.connect(players[0], ...players.slice(1), spectator);
    const watching: RoomParticipant = participants.at(-1) as RoomParticipant;
    for (const [seat, player] of participants.slice(0, players.length).entries()) {
        await table(player).locator(`#seat-${ seat }`).getByRole('button', { name: 'Sit here' }).click();
        await expect(table(watching).locator(`#seat-${ seat }`)).toContainText(player.name);
    }
    await pickSettings(participants.slice(0, -1), picks);
    await startMatch(participants.slice(0, -1));
    await expect(status(watching)).toHaveText('The players meet in the hall.');
    return participants;
}

/** A player asks for a contact, the other one accepts it: every page tells it made */
async function touch(player: RoomParticipant, partner: RoomParticipant, spectator: RoomParticipant): Promise<void> {
    await button(player, `Ask ${ partner.name } for a contact`).click();
    await button(partner, `Accept the contact of ${ player.name }`).click();
    await expect(table(spectator).locator('#last-event')).toContainText(`${ player.name } and ${ partner.name }: contact`);
    for (const other of [player, partner]) {
        await expect(table(other).locator('#notebook li').first()).toContainText('Contact with');
    }
}

/** A player reads its device in the check room, then leaves it: the state it read */
async function check(player: RoomParticipant): Promise<string> {
    await button(player, 'Check').click();
    await expect(status(player)).toHaveText('Read your device: nobody else sees it.');
    const state: string = await table(player).locator('#reading .badge').innerText();
    await table(player).locator('#check-room').getByRole('button', { name: 'Leave' }).click();
    await expect(button(player, 'Check used')).toBeDisabled();
    return state;
}

test.describe('Infection Game', () => {
    test('plays a match to its end, the devices opened, watched by a spectator', SLOW, async ({ infectionGame }) => {
        const [alice, bob, carol, dave, eve, frank] = await started(infectionGame, ['alice', 'bob', 'carol', 'dave', 'eve'], 'frank', ['Ranking']);
        const players: RoomParticipant[] = [alice, bob, carol, dave, eve];
        // Eve plays on a phone
        await eve.narrow(360, 740);
        for (const participant of [...players, frank]) {
            await watchSteadiness(participant.page, STEADY);
        }

        await touch(alice, bob, frank);
        // Two requests at once, one of them refused
        await button(alice, 'Ask eve for a contact').click();
        await button(carol, 'Ask eve for a contact').click();
        await expect(status(eve)).toHaveText('alice, carol ask you for a contact.');
        await button(eve, 'Refuse the contact of alice').click();
        await expect(table(alice).locator('#seat-4').getByRole('button', { name: 'Refused' })).toBeDisabled();
        await button(eve, 'Accept the contact of carol').click();
        await expect(table(frank).locator('#last-event')).toContainText('carol and eve: contact');

        await expect(button(dave, 'Check')).toBeEnabled();
        const read: string = await check(dave);
        await expect(table(dave).locator('#notebook li').first()).toContainText(`Checked: ${ read.toLowerCase() }`);

        await button(bob, 'Use a vaccine').click();
        await button(bob, 'Use it').click();
        await expect(table(frank).locator('#last-event')).toContainText('bob uses a vaccine');
        await expect(table(bob).locator('#notebook li')).toHaveCount(2);
        for (const participant of [...players, frank]) {
            expect(await movedElements(participant.page), participant.name).toEqual([]);
        }

        for (const [index, player] of players.entries()) {
            await button(player, `End the match (${ index }/5)`).click();
        }
        await expect(status(frank)).toHaveText('The match is over.');
        await expect(table(frank).locator('#first')).toHaveText(/^\s*First infected: /);
        await expect(table(frank).locator('#winners')).toHaveText(/^Winners?: /);
        // Dave met nobody: its device still tells what it read
        await expect(table(frank).locator('#seat-3 .known')).toContainText(read);
        await expect(table(frank).locator('#standings tbody tr')).toHaveCount(5);

        await button(alice, 'Play again').click();
        await expect(status(alice)).toHaveText('Pick the settings, then click Ready.');
    });

    test('meets in an isolated room, unseen from out of it, then touches the other players again', SLOW, async ({ infectionGame }) => {
        const [alice, bob, carol, dave, eve, frank] = await started(infectionGame, ['alice', 'bob', 'carol', 'dave', 'eve'], 'frank');
        const participants: RoomParticipant[] = [alice, bob, carol, dave, eve, frank];
        const talk: string = 'Isolated room 1: alice, bob, dave';
        // One in the room, the other one out of it
        for (const player of [dave, eve]) {
            await player.narrow(360, 740);
        }
        for (const participant of participants) {
            await watchSteadiness(participant.page, [...STEADY, 'app-infection-room']);
        }

        for (const player of [alice, bob, dave]) {
            await button(player, 'Enter isolated room 1').click();
            await expect(isolatedRoom(frank)).toContainText(player.name);
        }
        await expect(button(carol, 'Ask alice for a contact')).toBeVisible();
        await button(alice, 'Close the door').click();
        await expect(isolatedRoom(frank)).toContainText('Isolated room 1, closed');
        await expect(status(bob)).toHaveText('Door closed: only this room knows what you do and say.');
        await expect(button(carol, 'Enter isolated room 1')).toBeDisabled();

        // What they do and say there
        await button(alice, 'Ask bob for a contact').click();
        await button(bob, 'Accept the contact of alice').click();
        await expect(table(alice).locator('#notebook li').first()).toContainText('Contact with bob');
        await expect(table(bob).locator('#notebook li').first()).toContainText('Contact with alice');
        await alice.openPrivate();
        await alice.sendPrivate(talk, 'I am infected');
        await bob.openPrivate();
        await expect(bob.privateLines()).toHaveText(['alice: I am infected']);
        await expect(table(frank).locator('#last-event')).toContainText('Isolated room 1 closed: alice, bob, dave');
        for (const other of [carol, frank]) {
            await expect(other.page.locator('#room-private-toggle')).toHaveCount(0);
        }

        // Bob reloads his page in the room, then leaves it: the door opens, and their devices are confirmed
        await bob.reload();
        await expect(table(bob).locator('#notebook li').first()).toContainText('Contact with alice');
        await isolatedRoom(bob).getByRole('button', { name: 'Leave' }).click();
        await expect(isolatedRoom(frank)).not.toContainText('closed');
        await expect(button(carol, 'Ask bob for a contact')).toBeEnabled();
        await touch(carol, bob, frank);
        for (const participant of participants.filter((other: RoomParticipant) => other !== bob)) {
            expect(await movedElements(participant.page), participant.name).toEqual([]);
        }

        for (const [index, player] of [alice, bob, carol, dave, eve].entries()) {
            await button(player, `End the match (${ index }/5)`).click();
        }
        await expect(status(frank)).toHaveText('The match is over.');
        await expect(table(frank).locator('#standings tbody tr')).toHaveCount(5);
        await frank.openHistory();
        // What it did, by the infected drawn
        await expect(frank.historyLines().filter({ hasText: /alice and bob:|(alice|bob) infects (alice|bob)/ })).toHaveCount(1);
    });

    test('goes on with a page reloaded, then without a player gone', SLOW, async ({ infectionGame }) => {
        const [alice, bob, carol, dave, eve, frank] = await started(infectionGame, ['alice', 'bob', 'carol', 'dave', 'eve'], 'frank');

        await touch(alice, bob, frank);
        const read: string = await check(bob);
        await bob.reload();
        await expect(status(bob)).toHaveText('Touch the device of a player.');
        // Its page kept what it read, and its secrets: it makes other contacts
        await expect(table(bob).locator('#reading .badge')).toHaveText(read);
        await expect(table(bob).locator('#notebook li')).toHaveCount(2);
        await touch(bob, carol, frank);

        await eve.leaveRoom();
        await eve.page.locator('.dialog-overlay').getByRole('button', { name: 'Confirm' }).click();
        await expect(table(alice).locator('#seat-4')).toContainText('Away');
        for (const [index, player] of [alice, bob, carol, dave].entries()) {
            await button(player, `End the match (${ index }/5)`).click();
        }
        // 15 seconds for the contacts it did not disclose, 15 more as it is away
        await expect(status(frank)).toHaveText('The match is over.', { timeout: 45_000 });
        await expect(table(frank).locator('#standings tbody tr')).toHaveCount(5);
        await expect(table(frank).locator('#winners')).toHaveText(/^Winners?: /);
    });
});
