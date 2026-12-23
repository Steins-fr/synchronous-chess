import { expect, Locator } from '@playwright/test';
import { movedElements, watchSteadiness } from './page-steadiness';
import { RoomParticipant } from './room-participant';
import { SLOW, test as roomTest, TestRoom } from './test-room';

/** A room of the Bid Poker of its own for a test */
const test = roomTest.extend<{ bidPoker: TestRoom }>({
    bidPoker: async ({ browser }, use) => {
        const room: TestRoom = new TestRoom(browser, '/bid-poker');
        await use(room);
        await room.close();
    },
});

/** The table of the page of a participant */
const table = (participant: RoomParticipant): Locator => participant.page.locator('app-bid-table');
const status = (participant: RoomParticipant): Locator => table(participant).getByRole('status');

/** What stays in place on the page of the Bid Poker while the game is played, a spectator without actions nor cards of its own */
const STEADY: ReadonlyArray<string> = ['app-bid-table output', '#auction', '#bids', '#actions', '#my-hand', '#last-lot', '#catalogue'];
/** The seats of the players: they stay in place while the players bid */
const SEATS: ReadonlyArray<string> = ['#seat-0', '#seat-1', '#seat-2', '#seat-3'];

/** The cards of a lot, or of another player on its seat */
const tiles = (place: Locator): Locator => place.locator('app-card-tiles').getByRole('img');
/** The cards of the local player, on the cloth */
const myCards = (player: RoomParticipant): Locator => table(player).locator('#my-hand app-playing-card');

/** Every page asks for no motion: the bids and the lot sold show at once */
async function still(participants: ReadonlyArray<RoomParticipant>): Promise<void> {
    await Promise.all(participants.map((participant: RoomParticipant) => participant.page.emulateMedia({ reducedMotion: 'reduce' })));
}

/** Alice, Bob, Carol and Dave sit on the first seats, in that order, Eve watches */
async function seated(room: TestRoom): Promise<RoomParticipant[]> {
    const participants: RoomParticipant[] = await room.connect('alice', 'bob', 'carol', 'dave', 'eve');
    for (const [seat, player] of participants.slice(0, 4).entries()) {
        await table(player).locator(`#seat-${ seat }`).getByRole('button', { name: 'Sit here' }).click();
        await expect(table(participants[4]).locator(`#seat-${ seat }`)).toContainText(player.name);
    }
    return participants;
}

/** Alice starts the game: the players draw the deck, the catalogue shows */
async function started(room: TestRoom): Promise<RoomParticipant[]> {
    const participants: RoomParticipant[] = await seated(room);
    await table(participants[0]).getByRole('button', { name: 'Start the game' }).click();
    await expect(status(participants[4])).toHaveText('Lot A on auction: waiting for alice, bob, carol, dave.');
    await participants[4].openHistory();
    return participants;
}

/** A player bids, none for no bid, once the lot before was read */
async function bid(player: RoomParticipant, amount: number | null): Promise<void> {
    if (amount === null) {
        await table(player).getByRole('button', { name: 'No bid' }).click();
        return;
    }
    await table(player).getByRole('spinbutton', { name: 'Your bid' }).fill(`${ amount }`);
    await table(player).getByRole('button', { name: 'Bid', exact: true }).click();
}

/** The players bid on the lot of a letter, none for no bid: the history of the spectator, open, tells the lot sold or not */
async function auction(players: ReadonlyArray<RoomParticipant>, spectator: RoomParticipant, letter: string, amounts: ReadonlyArray<number | null>): Promise<void> {
    await expect(table(spectator).locator('#auction h2')).toContainText(`Lot ${ letter }`);
    const told: number = await spectator.historyLines().count();
    await Promise.all(players.map((player: RoomParticipant, index: number) => bid(player, amounts[index])));
    await expect(spectator.historyLines()).toHaveCount(told + 1);
    await expect(spectator.historyLines().first()).toHaveText(new RegExp(`^Lot ${ letter }: `));
}

/** The players of the change session keep their cards */
async function keep(players: ReadonlyArray<RoomParticipant>): Promise<void> {
    await Promise.all(players.map((player: RoomParticipant) => table(player).getByRole('button', { name: 'Keep my cards' }).click()));
}

test.describe('Bid poker', () => {
    test('plays a game to its end, watched by a spectator, then a new one', SLOW, async ({ bidPoker }) => {
        const [alice, bob, carol, dave, eve] = await started(bidPoker);
        const players: RoomParticipant[] = [alice, bob, carol, dave];
        await still([...players, eve]);
        const lots: number = await table(eve).locator('#catalogue app-bid-lot').count();
        expect([9, 10]).toContain(lots);

        // The dealing session: each player in turn buys a lot for 1 coin
        for (let lot = 0; lot < lots; lot++) {
            await auction(players, eve, String.fromCodePoint(65 + lot), players.map((_, index: number) => index === lot % 4 ? 1 : null));
        }

        // The first change session: Dave discards a card, Bob buys it
        await expect(status(dave)).toHaveText('Pick the cards to discard, in their order, or keep yours.');
        await table(dave).locator('#my-hand app-card-hand button').first().click();
        await table(dave).getByRole('button', { name: 'Discard 1 card' }).click();
        await keep([alice, bob, carol]);
        await auction([alice, bob, carol], eve, 'A', [null, 2, null]);
        await expect(eve.historyLines().first()).toHaveText(/^Lot A: bob wins for 2 coins/);

        // The other change sessions: everyone keeps its cards
        for (let session = 2; session <= 5; session++) {
            await expect(table(eve).locator('#session')).toHaveText(`Change session ${ session } of 5`);
            await keep(players);
        }

        // Then every page shows the standings
        await expect(status(eve)).toHaveText('The game is over.');
        await expect(table(eve).locator('#standings tbody tr')).toHaveCount(4);
        await expect(table(eve).locator('#standings')).toContainText('Pig');
        await alice.sendMessage('well played');
        await eve.expectMessage('alice', 'well played');

        // A new game, its seats open
        await table(alice).getByRole('button', { name: 'Play again' }).click();
        await expect(status(alice)).toHaveText('Start the game once every player is seated.');
        await expect(eve.pastLines()).toHaveCount(1);
        await expect(eve.pastLines().first()).toContainText(/Game 1: .* first, \d pigs?: /);
    });

    test('sells a lot to the first bid of the equal highest ones, the page keeping its place', async ({ bidPoker }) => {
        const [alice, bob, carol, dave, eve] = await started(bidPoker);
        // Dave plays on a phone
        await dave.narrow(360, 740);
        const everyone: ReadonlyArray<RoomParticipant> = [alice, bob, carol, dave, eve];
        await Promise.all(everyone.map((participant: RoomParticipant) => watchSteadiness(participant.page, [...STEADY, ...SEATS])));

        // The players bid one after the other, each bid sealed before the next: Bob bids as Alice did
        await bid(alice, 10);
        await expect(table(eve).locator('#seat-0')).toContainText('Sealed');
        await bid(bob, 10);
        await expect(table(eve).locator('#seat-1')).toContainText('Sealed');
        await bid(carol, null);
        await expect(table(eve).locator('#seat-2')).toContainText('Sealed');
        // A value sealed moves nothing; the cards bought by Alice then make her seat taller
        for (const participant of everyone) {
            expect(await movedElements(participant.page), participant.name).toEqual([]);
        }
        await Promise.all(everyone.map((participant: RoomParticipant) => watchSteadiness(participant.page, STEADY)));
        await bid(dave, null);

        await expect(table(eve).locator('#last-lot')).toHaveText('Lot A: alice wins for 10 coins, the first of 2 equal bids');
        await expect(table(eve).locator('#catalogue')).toContainText('To alice for 10 coins');
        await expect(eve.historyLines().first()).toHaveText('Lot A: alice wins for 10 coins, bid before bob (bids: alice 10, bob 10, carol 0, dave 0)');
        // The next lot, once this one was read
        await expect(status(dave)).toHaveText('Bid on lot B, sealed: 0 for no bid.');
        await expect(status(eve)).toHaveText('Lot B on auction: waiting for alice, bob, carol, dave.');
        for (const participant of everyone) {
            expect(await movedElements(participant.page), participant.name).toEqual([]);
        }
    });

    test('opens the envelopes one by one, then the hammer sells the lot, the next one waiting', async ({ bidPoker }) => {
        const [alice, bob, carol, dave, eve] = await started(bidPoker);
        const page: Locator = table(eve);
        const size: number = await tiles(page.locator('#catalogue app-bid-lot').first()).count();
        const envelope = (player: RoomParticipant): Locator => page.locator('app-bid-envelope').filter({ hasText: player.name });

        await Promise.all([[alice, 12], [bob, 3], [carol, 5], [dave, 7]].map(([player, amount]) => bid(player as RoomParticipant, amount as number | null)));

        // The lowest bid is open, the highest one sealed: nothing tells the lot sold
        await expect(status(eve)).toHaveText('The bids on lot A are revealed…');
        await expect(envelope(bob)).toContainText('Bid: 3 coins');
        await expect(envelope(alice)).toContainText('Sealed', { timeout: 100 });
        await expect(page.locator('#bank')).toHaveText('Bank: 0 coins', { timeout: 100 });
        await expect(eve.historyLines()).toHaveCount(0, { timeout: 100 });

        // The hammer falls: the coins go to the bank, the cards to Alice, the next lot waiting
        await expect(envelope(alice)).toContainText('Bid: 12 coins');
        await expect(page.locator('#auction')).toContainText('Sold');
        await expect(status(eve)).toHaveText('The bids on lot A are revealed…', { timeout: 100 });
        await expect(page.locator('#bank')).toHaveText('Bank: 12 coins');
        await expect(tiles(page.locator('#seat-0'))).toHaveCount(size);
        await expect(page.locator('#last-lot')).toHaveText('Lot A: alice wins for 12 coins');

        await expect(status(eve)).toHaveText('Lot B on auction: waiting for alice, bob, carol, dave.');
        await expect(myCards(alice)).toHaveCount(size);
        await expect(table(bob).locator('#with-lot')).toContainText('With this lot:');
    });

    test('takes a lot nobody bids on out of the game', async ({ bidPoker }) => {
        const [alice, bob, carol, dave, eve] = await started(bidPoker);

        await auction([alice, bob, carol, dave], eve, 'A', [null, null, null, null]);

        await expect(table(eve).locator('#catalogue app-bid-lot').first()).toContainText('Unsold: out of the game');
        await expect(status(eve)).toHaveText('Lot B on auction: waiting for alice, bob, carol, dave.');
    });

    test('tells the players without a card what they may still do, a single player holding every card', SLOW, async ({ bidPoker }) => {
        const [alice, bob, carol, dave, eve] = await started(bidPoker);
        await still([alice, bob, carol, dave, eve]);
        const lots: number = await table(eve).locator('#catalogue app-bid-lot').count();

        // The dealing session: Alice buys every lot, the others never bid
        for (let lot = 0; lot < lots; lot++) {
            await auction([alice, bob, carol, dave], eve, String.fromCodePoint(65 + lot), [1, null, null, null]);
        }

        // The first change session waits for Alice only: the others read what they may still do, their page keeping its place
        await expect(status(alice)).toHaveText('Pick the cards to discard, in their order, or keep yours.');
        await watchSteadiness(bob.page, STEADY);
        await expect(status(bob)).toHaveText('You hold no card, nothing to discard: waiting for the discards of alice.');
        await expect(table(bob).locator('#my-hand #hand-note')).toHaveText('You hold no card: buy 5 from the discards of the others to make a hand, else you end as a pig.');
        await expect(table(alice).locator('#hand-note')).toHaveCount(0);
        for (const seat of [1, 2, 3]) {
            await expect(table(eve).locator(`#seat-${ seat }`)).toContainText('No card');
        }

        // Alice discards 5 cards, Bob buys them: the next card covers the middle of each card of her fan, its left edge shows
        const cards: Locator = table(alice).locator('#my-hand app-card-hand button');
        for (let card = 0; card < 5; card++) {
            await cards.nth(card).click({ position: { x: 4, y: 40 } });
        }
        await table(alice).getByRole('button', { name: 'Discard 5 cards' }).click();
        await auction([bob, carol, dave], eve, 'A', [1, null, null]);

        // Bob holds a hand, Carol still none
        await expect(tiles(table(eve).locator('#seat-1'))).toHaveCount(5);
        await expect(table(eve).locator('#seat-1')).not.toContainText('No card');
        await expect(table(bob).locator('#hand-note')).toHaveCount(0);
        await expect(table(carol).locator('#hand-note')).toHaveText('You hold no card: buy 5 from the discards of the others to make a hand, else you end as a pig.');
        await expect(status(carol)).toHaveText('You hold no card, nothing to discard: waiting for the discards of alice, bob.');
        expect(await movedElements(bob.page)).toEqual([]);
    });

    test('keeps the bid sealed and the cards of a player reloading the page', async ({ bidPoker }) => {
        const [alice, bob, carol, dave, eve] = await started(bidPoker);
        // The lots hold 5 or 6 cards
        const sizes: number[] = await Promise.all([0, 1].map((lot: number) => tiles(table(eve).locator('#catalogue app-bid-lot').nth(lot)).count()));
        sizes.forEach((size: number) => expect([5, 6]).toContain(size));
        await auction([alice, bob, carol, dave], eve, 'A', [null, 7, null, null]);

        // Bob bids on lot B, then reloads the page
        await bid(bob, 3);
        await expect(table(eve).locator('#seat-1')).toContainText('Sealed');
        await bob.reload();
        bob.expectUnloadPrompts(1);

        await expect(table(bob).locator('#actions')).toHaveText('Your bid of 3 coins is sealed');
        await expect(myCards(bob)).toHaveCount(sizes[0]);
        await Promise.all([alice, carol, dave].map((player: RoomParticipant) => bid(player, null)));

        await expect(table(eve).locator('#catalogue')).toContainText('To bob for 3 coins');
        await expect(myCards(bob)).toHaveCount(sizes[0] + sizes[1]);
        await expect(table(eve).locator('#bank')).toHaveText('Bank: 10 coins');
    });
});
