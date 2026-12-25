import { expect, Locator } from '@playwright/test';
import { pickSettings, startMatch } from './match-start';
import { overflowing } from './page-overflow';
import { movedElements, watchSteadiness } from './page-steadiness';
import { RoomParticipant } from './room-participant';
import { SLOW, test as roomTest, TestRoom } from './test-room';

/** A room of The Three Taboos of its own for a test */
const test = roomTest.extend<{ threeTaboos: TestRoom }>({
    threeTaboos: async ({ browser }, use) => {
        const room: TestRoom = new TestRoom(browser, '/three-taboos');
        await use(room);
        await room.close();
    },
});

/** The table of the page of a participant */
const table = (participant: RoomParticipant): Locator => participant.page.locator('app-three-taboos-table');
const status = (participant: RoomParticipant): Locator => table(participant).getByRole('status');
/** The seat of a player, on the page of a participant */
const seatOf = (participant: RoomParticipant, player: RoomParticipant): Locator => table(participant).locator('app-taboo-seat', { hasText: player.name });
const moneyOf = (participant: RoomParticipant, player: RoomParticipant): Locator => seatOf(participant, player).locator('.money');
/** The taboos of the card on the table */
const cards = (participant: RoomParticipant): Locator => table(participant).locator('app-taboo-card');
/** What the trunks hold, the left one first */
const trunks = (participant: RoomParticipant): Locator => table(participant).locator('#trunks .holds');

/** What stays in place on the page of an attack and of its reveal */
const STEADY: ReadonlyArray<string> = ['app-three-taboos-table output', '#vault', '#card', '#trunks', '#actions', '#seat-bottom'];

/** The players of a match, in the order they sat, and the spectator hosting the room: it orders the chain */
interface Match {
    readonly players: readonly [RoomParticipant, RoomParticipant];
    readonly spectator: RoomParticipant;
}

/** The roles of an attack, drawn for the first one, then swapped */
interface Roles {
    readonly attacker: RoomParticipant;
    readonly defender: RoomParticipant;
}

/** A taboo as the defender picks it: its family, its kind, what it is about */
interface Pick {
    readonly family: string;
    readonly kind: string;
    readonly param?: string;
    readonly word?: string;
}

const CLOSE: Pick = { family: 'Manner', kind: 'Close' };
const TAKE_OVER: Pick = { family: 'Guard', kind: 'Take a lot at once', param: '20 million' };
const WORD: Pick = { family: 'Words', kind: 'A word', word: 'money' };
/** The card of the scenarios, as every page reads it */
const CARD: readonly [Pick, Pick, Pick] = [CLOSE, TAKE_OVER, WORD];
const CARD_TEXTS: ReadonlyArray<RegExp> = [/Close a trunk/, /Take more than 20 million at once/, /Write the word “money”/];

/** The spectator hosts the room, the players sit one after the other, then get ready: they draw the first attacker */
async function started(room: TestRoom, picks: ReadonlyArray<string> = []): Promise<Match> {
    const [spectator, first, second]: RoomParticipant[] = await room.connect('carol', 'alice', 'bob');
    for (const player of [first, second]) {
        await table(player).locator('#seat-bottom').getByRole('button', { name: 'Sit here' }).click();
        await expect(seatOf(spectator, player)).toBeVisible();
    }
    await expect(status(first)).toHaveText('Pick the settings, then click Ready.');
    await pickSettings([first, second], picks);
    await startMatch([first, second]);
    return { players: [first, second], spectator };
}

/** The roles of an attack, read from the page of the spectator while the defender composes its card */
async function rolesOf({ players: [first, second], spectator }: Match, attack: string): Promise<Roles> {
    await expect(table(spectator).locator('#turn')).toHaveText(attack);
    await expect(status(spectator)).toHaveText(/ composes a card…$/);
    const isFirst: boolean = (await status(spectator).textContent() as string).trim().startsWith(`${ first.name } `);
    return isFirst ? { attacker: second, defender: first } : { attacker: first, defender: second };
}

/** The defender composes its card: a taboo takes the place of a former one, the kinds going together at the end only */
async function composed({ page }: RoomParticipant, picks: readonly [Pick, Pick, Pick], truth: string): Promise<void> {
    const composer: Locator = page.locator('#composer');
    const group = (name: string): Locator => composer.getByRole('group', { name });
    // The card drawn may hold a taboo of the ones to pick, which the rules refuse twice: the ones about the words clear the way,
    // the taboo of the card about the words, if any, changed first
    const slots: Locator = group('Taboos of your card').getByRole('button');
    const written: number = (await slots.allTextContents()).findIndex((text: string) => text.includes('Write'));
    const order: ReadonlyArray<number> = [0, 1, 2].sort((one: number, other: number) => Number(other === written) - Number(one === written));
    const words: ReadonlyArray<Pick> = ['A word', 'A question mark', 'A digit'].map((kind: string) => ({ family: 'Words', kind }));
    for (const card of [order.map((slot: number, index: number): [number, Pick] => [slot, words[index]]), [...picks.entries()]]) {
        for (const [index, { family, kind, param, word }] of card) {
            await slots.nth(index).click();
            await group('Families of taboos').getByRole('button', { name: family, exact: true }).click();
            await group('Taboos of the family').getByRole('button', { name: kind, exact: true }).click();
            await expect(group('Taboos of the family').getByRole('button', { name: kind, exact: true })).toHaveAttribute('aria-pressed', 'true');
            if (param !== undefined) {
                await group('What the taboo is about').getByRole('button', { name: param, exact: true }).click();
            }
            if (word !== undefined) {
                await composer.getByRole('textbox', { name: 'Forbidden word' }).fill(word);
            }
        }
    }
    await group('Which one is true?').getByRole('button', { name: truth, exact: true }).click();
    await composer.getByRole('button', { name: 'Seal the card' }).click();
}

/** The card is on the table, then read: the attack opens */
async function attacked(attacker: RoomParticipant): Promise<void> {
    await expect(status(attacker)).toHaveText(/^\s*Read the card/);
    await expect(status(attacker)).toHaveText('Your attack: take what you can, and mind the taboos.', { timeout: 10_000 });
}

/** The attacker opens a trunk, once the page of the defender told the split */
async function opened(attacker: RoomParticipant, trunk: 'left' | 'right'): Promise<void> {
    await table(attacker).getByRole('button', { name: `Open the ${ trunk } trunk` }).click();
    await expect(table(attacker).getByRole('button', { name: `Close the ${ trunk } trunk` })).toBeEnabled();
}

async function taken(attacker: RoomParticipant, amount: number): Promise<void> {
    await table(attacker).getByRole('spinbutton', { name: 'Take (millions)' }).fill(String(amount));
    await table(attacker).getByRole('button', { name: 'Take', exact: true }).click();
}

async function finished(attacker: RoomParticipant): Promise<void> {
    await table(attacker).getByRole('button', { name: 'Finish', exact: true }).click();
    await table(attacker).getByRole('button', { name: 'End my attack' }).click();
}

/** The same check on the page of every participant */
async function onEveryPage({ players, spectator }: Match, check: (participant: RoomParticipant) => Promise<void>): Promise<void> {
    await Promise.all([...players, spectator].map((participant: RoomParticipant) => check(participant)));
}

test('a player robs the other one, its card and its secrets told in their time, the page steady', async ({ threeTaboos }) => {
    // Given
    const match: Match = await started(threeTaboos);
    const { attacker, defender }: Roles = await rolesOf(match, 'Attack 1 of 6');
    await expect(status(defender)).toHaveText('You defend: compose your card.');

    // When the defender seals its card, all of its money on the left
    await defender.page.locator('#composer').getByRole('button', { name: 'All left' }).click();
    await composed(defender, CARD, 'Taboo 1 is true');

    // Then every page reads its taboos, the page of the defender only the true one and the split
    await onEveryPage(match, async (participant: RoomParticipant) => expect(cards(participant)).toHaveText([...CARD_TEXTS]));
    await expect(cards(defender).first()).toContainText('True, only you see it');
    await expect(trunks(defender)).toHaveText(['100 million', '0 million']);
    for (const other of [attacker, match.spectator]) {
        await expect(table(other).getByText('only you see it')).toHaveCount(0);
        await expect(trunks(other)).toHaveText(['?', '?']);
    }
    await attacked(attacker);
    await watchSteadiness(attacker.page, STEADY);

    // When the attacker takes too much for a taboo, a dummy
    await opened(attacker, 'left');
    await taken(attacker, 25);

    // Then the money moves at once, and no page tells more than the taboo broken
    await onEveryPage(match, async (participant: RoomParticipant) => {
        await expect(trunks(participant)).toHaveText(['75 million', '0 million']);
        await expect(cards(participant).nth(1)).toContainText('Broken, no alarm');
        await expect(moneyOf(participant, attacker)).toHaveText('125 million');
    });
    await expect(status(attacker)).toHaveText('Your attack: take what you can, and mind the taboos.');

    // When it breaks the true one
    await table(attacker).getByRole('button', { name: 'Close the left trunk' }).click();

    // Then it is out: what it took before stays taken, then it pays 100 million
    await onEveryPage(match, async (participant: RoomParticipant) => {
        await expect(table(participant).locator('#last')).toHaveText(`Out! ${ attacker.name } breaks the true taboo and pays 100 million to ${ defender.name }`);
        await expect(cards(participant).first()).toContainText('True');
        await expect(moneyOf(participant, attacker)).toHaveText('25 million');
        await expect(moneyOf(participant, defender)).toHaveText('175 million');
    });
    expect(await movedElements(attacker.page)).toEqual([]);

    // Then the players swap their roles
    await expect(status(attacker)).toHaveText('You defend: compose your card.');
    await expect(table(match.spectator).locator('#turn')).toHaveText('Attack 2 of 6');
});

test('the defender reloads its page during the attack, then falls for its own word in the chat', async ({ threeTaboos }) => {
    // Given
    const match: Match = await started(threeTaboos);
    const { attacker, defender }: Roles = await rolesOf(match, 'Attack 1 of 6');
    await composed(defender, CARD, 'Taboo 3 is true');
    await attacked(attacker);

    // When
    await defender.reload();
    defender.expectUnloadPrompts(1);

    // Then its page kept its secrets, which no other one shows
    await expect(status(defender)).toHaveText(`${ attacker.name } is at your trunks: make them slip.`, { timeout: 15_000 });
    await expect(cards(defender).nth(2)).toContainText('True, only you see it');
    await expect(table(attacker).getByText('only you see it')).toHaveCount(0);

    // When a trunk opens, its page tells the split
    await opened(attacker, 'right');
    await onEveryPage(match, async (participant: RoomParticipant) => expect(trunks(participant)).toHaveText(['50 million', '50 million']));

    // When both players talk, the spectator breaking nothing
    await match.spectator.sendMessage('Where is the money?');
    await expect(cards(attacker).nth(2)).not.toContainText('Broken');
    await defender.sendMessage('Take my MONEY, coward');

    // Then the defender is out
    await onEveryPage(match, async (participant: RoomParticipant) => {
        await expect(table(participant).locator('#last')).toHaveText(`Out! ${ defender.name } breaks the true taboo and pays 100 million to ${ attacker.name }`);
        await expect(moneyOf(participant, defender)).toHaveText('0 million');
    });
    await expect(seatOf(attacker, defender).getByRole('img', { name: '1 out of 2' })).toBeVisible();
});

test('a player out twice loses all it has left, and the match with it', SLOW, async ({ threeTaboos }) => {
    // Given a thief out with 40 million in its pockets
    const match: Match = await started(threeTaboos);
    const { attacker: loser, defender: winner }: Roles = await rolesOf(match, 'Attack 1 of 6');
    await composed(winner, CARD, 'Taboo 1 is true');
    await attacked(loser);
    await opened(loser, 'left');
    await taken(loser, 20);
    await expect(moneyOf(loser, loser)).toHaveText('120 million');
    await taken(loser, 20);
    await expect(moneyOf(loser, loser)).toHaveText('140 million');
    await table(loser).getByRole('button', { name: 'Close the left trunk' }).click();
    await rolesOf(match, 'Attack 2 of 6');
    await expect(moneyOf(match.spectator, loser)).toHaveText('40 million');

    // When it writes the word of its own card
    await composed(loser, CARD, 'Taboo 3 is true');
    await attacked(winner);
    await loser.sendMessage('No money here');

    // Then the match is over at once
    await onEveryPage(match, async (participant: RoomParticipant) => {
        await expect(table(participant).locator('#last')).toHaveText(`Out! ${ loser.name } breaks the true taboo and pays 40 million to ${ winner.name }`);
        await expect(status(participant)).toHaveText('The match is over.');
        await expect(table(participant).locator('#result')).toHaveText(`${ winner.name } wins: ${ loser.name } is out twice`);
        await expect(moneyOf(participant, winner)).toHaveText('200 million');
    });
});

test('a robbery on a phone in German, nothing running out of the window', async ({ threeTaboos }) => {
    // Given
    const match: Match = await started(threeTaboos);
    const { attacker, defender }: Roles = await rolesOf(match, 'Attack 1 of 6');
    await onEveryPage(match, async (participant: RoomParticipant) => {
        await participant.page.locator('#language-button').click();
        await participant.page.getByRole('menuitemradio', { name: 'Deutsch' }).click();
        await expect(participant.page.locator('html')).toHaveAttribute('lang', 'de');
        await participant.narrow(360, 740);
    });
    // The doors and the light of the vault lie out of it, cut by its walls
    const expectInWindow = (): Promise<void> => onEveryPage(match, async (participant: RoomParticipant) =>
        // A stamp falls from above the page, larger
        expect.poll(() => overflowing(participant, 'app-three-taboos-table', 'app-vault-doors, app-vault-alarm'), { message: participant.name }).toEqual([]));

    // When the defender goes through its catalogue
    await expect(status(defender)).toHaveText('Du verteidigst: Stell deine Karte zusammen.');
    for (const family of ['Schutz', 'Pflicht', 'Vorgehen', 'Ende', 'Worte']) {
        await defender.page.getByRole('group', { name: 'Tabu-Familien' }).getByRole('button', { name: family, exact: true }).click();
        await expectInWindow();
    }
    await defender.page.getByRole('button', { name: 'Keines, ein Bluff' }).click();
    await defender.page.getByRole('button', { name: 'Alles links' }).click();
    await defender.page.getByRole('button', { name: 'Karte versiegeln' }).click();

    // Then the robbery holds in the window
    await expect(status(attacker)).toHaveText('Du greifst an: Nimm, was du kannst, und hüte dich vor den Tabus.', { timeout: 10_000 });
    await expectInWindow();
    await table(attacker).getByRole('button', { name: 'Den linken Koffer öffnen' }).click();
    await expect(table(attacker).getByRole('button', { name: 'Den linken Koffer schließen' })).toBeEnabled();
    await table(attacker).getByRole('spinbutton', { name: 'Nehmen (Millionen)' }).fill('500');
    await table(attacker).getByRole('button', { name: 'Nehmen', exact: true }).click();
    await expect(table(attacker).locator('#take-form')).toContainText('Höchstens 100 Millionen');
    await expectInWindow();
    await table(attacker).getByRole('spinbutton', { name: 'Nehmen (Millionen)' }).fill('90');
    await table(attacker).getByRole('button', { name: 'Nehmen', exact: true }).click();
    await expect(moneyOf(attacker, attacker)).toHaveText('190 Millionen');
    // The money flying over the table is gone
    await onEveryPage(match, async (participant: RoomParticipant) => expect(table(participant).locator('.chip-flight')).toHaveCount(0));

    // And the reveal of its bluff
    await table(attacker).getByRole('button', { name: 'Beenden', exact: true }).click();
    await expectInWindow();
    await table(attacker).getByRole('button', { name: 'Angriff beenden' }).click();
    await expect(table(match.spectator).locator('#last')).toHaveText(`${ attacker.name } bricht kein echtes Tabu und entkommt mit 90 Millionen`);
    await expectInWindow();
});

test('an attack out of time costs a taboo to the next card of its player', SLOW, async ({ threeTaboos }) => {
    test.setTimeout(150_000);
    // Given
    const match: Match = await started(threeTaboos, ['1 min']);
    const { attacker, defender }: Roles = await rolesOf(match, 'Attack 1 of 6');
    await composed(defender, CARD, 'None, a bluff');
    await attacked(attacker);

    // When the attacker does nothing
    await expect(status(attacker)).toHaveText('You defend: compose your card.', { timeout: 75_000 });

    // Then its own card holds 2 taboos
    await expect(attacker.page.locator('#reduced')).toHaveText('Your last attack ran out of time: this card holds 2 taboos only.');
    await attacker.page.locator('#composer').getByRole('button', { name: 'None, a bluff' }).click();
    await attacker.page.locator('#composer').getByRole('button', { name: 'Seal the card' }).click();
    await onEveryPage(match, async (participant: RoomParticipant) => expect(cards(participant)).toHaveCount(2));
});

test('a defender gone is out, its trunks never unlocked', SLOW, async ({ threeTaboos }) => {
    test.setTimeout(120_000);
    // Given a card on the table
    const match: Match = await started(threeTaboos, ['1 min']);
    const { attacker, defender }: Roles = await rolesOf(match, 'Attack 1 of 6');
    await composed(defender, CARD, 'Taboo 2 is true');
    await attacked(attacker);

    // When its player goes, then the attacker opens a trunk
    await defender.close();
    await table(attacker).getByRole('button', { name: 'Open the left trunk' }).click();

    // Then nobody unlocks it: the time of the split, then the one of a player away
    await expect(status(attacker)).toHaveText(`Waiting for ${ defender.name } to come back…`, { timeout: 30_000 });
    for (const participant of [attacker, match.spectator]) {
        await expect(table(participant).locator('#last')).toHaveText(
            `Out! ${ defender.name } does not reveal the split of the trunks and pays 100 million to ${ attacker.name }`, { timeout: 45_000 });
        await expect(trunks(participant)).toHaveText(['?', '?']);
        await expect(moneyOf(participant, defender)).toHaveText('0 million');
    }
});

test('a match of two attacks each, then another one', SLOW, async ({ threeTaboos }) => {
    test.setTimeout(150_000);
    // Given
    const match: Match = await started(threeTaboos, ['2 attacks', '1 min']);
    await onEveryPage(match, async (participant: RoomParticipant) => {
        await expect(table(participant).locator('#terms')).toHaveText('2 attacks each · 1 min per attack');
    });
    const { attacker: winner, defender: loser }: Roles = await rolesOf(match, 'Attack 1 of 4');

    // When the first attacker only takes some money, each card a bluff
    for (const attack of [1, 2, 3, 4]) {
        const { attacker, defender }: Roles = await rolesOf(match, `Attack ${ attack } of 4`);
        expect(attacker.name).toEqual((attack % 2 === 1 ? winner : loser).name);
        await composed(defender, CARD, 'None, a bluff');
        await attacked(attacker);
        await opened(attacker, 'left');
        await taken(attacker, attack % 2 === 1 ? 10 : 5);
        await finished(attacker);
    }

    // Then
    await onEveryPage(match, async (participant: RoomParticipant) => {
        await expect(status(participant)).toHaveText('The match is over.', { timeout: 15_000 });
        await expect(table(participant).locator('#result')).toBeVisible();
        await expect(table(participant).locator('#result')).toHaveText(`${ winner.name } wins, 110 million to 90 million`);
    });
    await match.spectator.openHistory();
    await expect(match.spectator.historyLines().first()).toHaveText(`${ loser.name } breaks no true taboo and leaves with 5 million`);

    // When
    await table(loser).getByRole('button', { name: 'Play again' }).click();
    await startMatch(match.players);

    // Then
    await rolesOf(match, 'Attack 1 of 4');
    await expect(match.spectator.pastLines()).toHaveText([`Match 1: ${ winner.name } wins, 110 million to 90 million`]);
});
