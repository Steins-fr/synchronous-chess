# The Three Taboos session

**The Three Taboos** is a duel of thieves, from the Taboo Game of the drama *Liar Game* (the duel of Fukunaga and Yokoya).
By turns, one player, the **attacker**, empties the two trunks of the other one, the **defender**, whose card forbids three
acts: the **taboos**. One of them at most is true, and nobody but the defender knows which one: breaking it is an **out**,
which costs 100 million. The defender has no other weapon than its card and the chat. It is played in a room, peer to peer,
without any game server.

In the drama, a referee reads taboos written freely, and calls the outs. Here every page has to reach the same verdict from
the chain alone: the taboos come from a **catalogue** of acts a page can check, and the act breaking the true taboo is the
first one in the order of the chain.

A **session** is the state of the matches of the room for one participant. Every participant runs its own, and the
sessions stay the same because they apply the same messages, in the same order, delivered by the `taboo` block chain of the
room (see [Block chains and anti-cheat](blockchain-and-anti-cheat.md)). The chat of the room travels on this chain too: what
the players write is an act as the others (see [The words of the players](#the-words-of-the-players)).

In the code, an attack is a `turn`, apart from the `game` of a message, the index of the match in the room: the table says
`Attack 3 of 6`, the history of the room `Match 1: …`.

The code lives in `application/frontend/game-app/src/app/modules/three-taboos`.

- [Classes](#classes)
- [Rules](#rules)
- [The catalogue](#the-catalogue)
- [The setup and the first attacker](#the-setup-and-the-first-attacker)
- [An attack](#an-attack)
- [The attack in real time](#the-attack-in-real-time)
- [The verdict](#the-verdict)
- [The words of the players](#the-words-of-the-players)
- [Sealed secrets](#sealed-secrets)
- [Outs](#outs)
- [Life cycle](#life-cycle)
- [Seats](#seats)
- [End of the match](#end-of-the-match)
- [The clock of a phase](#the-clock-of-a-phase)
- [Reloading the page](#reloading-the-page)
- [Messages](#messages)
- [Interface](#interface)
- [Animations and sounds](#animations-and-sounds)
- [Limits](#limits)
- [Testing](#testing)

## Classes

| Class | File | Role |
|---|---|---|
| `THREE_TABOOS_RULES` | `classes/rules/three-taboos-rules.ts` | The rules: the seats, the times, the settings offered, the money, the fine, the outs, the taboos of a card; the checks of a setup, an amount and a card received, the attacker of the first turn |
| `TABOOS`, `firstBreak`, `tabooRefusal` | `classes/rules/taboo.ts` | The catalogue: the family of each kind, what it may be about, the act breaking it; the first act breaking a taboo; why a taboo can not join a card, the one check of the composer and of every page |
| `Act`, `progressOf` | `classes/rules/attack.ts` | The acts of an attack, and what they did: the trunks open, the money taken |
| `settle` | `classes/rules/settlement.ts` | What an attack leaves: the loot kept, the money given back, what an out costs |
| `placeOfWord`, `isTabooWord` | `classes/rules/words.ts` | The words of a message, compared alike by every browser: whole, whatever their case and their accents |
| `ThreeTaboosGameState` | `classes/rules/three-taboos-game-state.ts` | The match in signals: the phases, the attacker and the defender, the attack, the money and the outs of each player, the events, the result |
| `ThreeTaboosSession` | `classes/game-sessions/three-taboos-session.ts` | The matches of the room, built on `CommitRevealSession`: the setup, the first attacker, the card and its two commitments, the acts, the reveals, the messages of the chat |
| `ChatJudge` | `classes/game-sessions/chat-judge.ts` | Which messages of the chat count: the ones every page shows |
| `CommitRevealSession`, `MatchSession` | `modules/commit-reveal/classes`, `modules/game-table/classes` | The bases shared with the other games: the seats, the settings, the players ready, the draw, the seals and their reveals, the claims of a timeout |
| `ChainClock`, `realTimeClock` | `services/room-manager/classes/room/chain-clock.ts`, `modules/game-table/helpers` | The time of the chain by the clock of the page, on which the attack runs, shared with the Infection Game |
| `liveTurn`, `settledTurn` | `helpers/turn-view.ts` | An attack as the table shows it: going on, then settled, at each stage of its reveal |
| `drawDraft`, `draftRefusal` | `helpers/card-draft.ts` | The card the composer starts from, and why a choice is refused |
| `moneyTransfers`, `tableSounds` | `helpers/money-transfers.ts`, `helpers/table-sound.helper.ts` | The money moved between two views of the table, and their sounds |
| `ThreeTaboosTableComponent` | `components/three-taboos-table` | Shows the session, turns the clicks into seats, a setup, cards and acts, runs the clocks, holds the match back while an attack is told, flies the money |
| `TabooComposerComponent` | `components/taboo-composer` | The composer of the card: its taboos, the true one, the split of the money |
| `TabooCardComponent`, `TabooEnvelopeComponent` | `components/taboo-card`, `components/taboo-envelope` | A taboo on the table, and the sealed envelope telling which one is true |
| `VaultTrunkComponent`, `TakeBarComponent`, `FinishButtonComponent` | `components/…` | A trunk and its lock, the money to take, the end of the attack in two clicks |
| `VaultDoorsComponent`, `VaultAlarmComponent` | `components/…` | The doors of the vault between two attacks, and its alarm |
| `TabooNoticeComponent` | `components/taboo-notice` | The taboos and the time left above the chat, lying over the table on a phone |

## Rules

- 2 seats: the other participants are spectators. A room holds 6 participants.
- The first player seated picks the **attacks** of each player, 2, 3 or 4 (3 by default), and the **time of an attack**, 1,
  2, 3 or 5 minutes (2 by default).
- **The match.** Each player starts with **100 million**. The attacker of the first turn is drawn, then the players swap
  their roles each turn.
- **The card.** The defender picks 3 taboos of the catalogue, public. In secret, it makes one of them true, or none: a
  bluff. In secret too, it splits all its money between its left trunk and its right one, the total being public.
- **The attack.** The attacker opens and closes the trunks, takes any whole number of millions of an open one, as often as
  it wants, and finishes. What it takes is its own at once. Both players talk in the chat, and may lie.
- **An out.** The first act breaking the true taboo puts its player out: the attack is over, and it pays 100 million to the
  other player, or all it has when it has less. What the attacker took before this act stays its own.
- **The second out** of a player costs all its money, and ends the match at once.
- **The time running out** is no out, unless it was the true taboo: the attacker keeps its loot, but its own next card holds 2
  taboos only.
- **A family gives one true taboo** to a player until the next out of any player: its other taboos may only be false
  meanwhile. Nothing on the card tells it: the players remember the ones revealed.
- **The end.** After the attacks of both players, the more money wins. A tie opens a **sudden death**: one more attack each,
  until their money differs.

## The catalogue

14 kinds, in 5 families. The taboos on **words** bind both players, the other ones the attacker only.

| Family | Kind | Broken by | About |
|---|---|---|---|
| Guard | `open` | opening the trunk | the left one, the right one, either |
| Guard | `takeOver` | taking more at once | 5, 10, 20, 50 million |
| Guard | `totalOver` | taking more in all | 10, 20, 50 million |
| Guard | `takes` | taking more often | 1, 2, 3, 5 times |
| Duty | `skip` | the end of the attack without having opened the trunk | the left one, the right one, any |
| Duty | `emptyHanded` | the end of the attack with less taken | 1, 10, 30 million |
| Manner | `close` | closing a trunk | |
| Manner | `leaveOpen` | the end of the attack with a trunk open | |
| End | `finish` | clicking Finish | |
| End | `timeOut` | letting the time run out | |
| End | `early` | finishing sooner | 30, 60, 120 seconds |
| Words | `word` | writing the word | a word of the defender |
| Words | `question` | writing a question mark | |
| Words | `number` | writing a digit | |

The end of an attack is Finish, or its time running out. `tabooRefusal()` refuses, on the same card:

- two taboos which are one, or where one includes the other (`twice`): 10 million at once and 20 at once, either trunk and the
  left one, Finish and to finish early;
- Finish and the time running out (`bothEnds`): the attack would have no safe end;
- a taboo the money of the defender or the time of the attack makes impossible to break (`unbreakable`: more than 50 million at
  once out of 40) or to avoid (`unavoidable`: less than 30 million taken out of 20);
- on a card of 2 taboos, a guard with a duty (`reduced`): to act and not to act would be as strong as a whole card.

These limits come from a simulation of the game: without them, one card won against every attack, and most matches ended
with a second out. The model knows neither the words nor the lies.

**The word** of a defender has 3 to 20 letters, of the scripts the languages of the app write, without anything attached to
them: a letter looking like another one, or an invisible character, would make a word nobody can read. Every page checks it, the
composer refuses one the chat masks (`Hide offensive words`), and the cards mask it as the chat does.

## The setup and the first attacker

1. The first player seated picks the settings with `TT_setup`, and the match starts once both players are ready
   (`TT_ready`): see [Settings and start](minority-game-session.md#settings-and-start), shared by every game.
2. The players draw a seed (`FairDraw`), as every game built on `CommitRevealSession` (`TT_draw`).
3. The attacker of the first turn is drawn from the seed (`drawAttacker`, `SeededRandom` labelled `seed:attacker`), alike on
   every page; the attacker of the turn `t` is then the player `(first + t) % 2`.

## An attack

| Phase | Waits for | Its time | Then |
|---|---|---|---|
| `COMPOSING` | the defender: its card (`TT_card`) | 120 seconds | the attack; no card in time is an out |
| `ATTACK` | nobody: the attacker acts, both players talk | the time picked | the first trunk opened, `SPLITTING`; Finish or the time over, `REVEALING`; the true taboo broken and revealed, the turn settled |
| `SPLITTING` | the page of the defender: the split (`TT_split`) | 15 seconds | the attack goes on; a split withheld is an out |
| `REVEALING` | the page of the defender: the true taboo (`TT_reveal`) | 15 seconds | the turn settled; a truth withheld is an out |

The split stays secret until a trunk opens: the first opening waits for it, the clock of the attack standing still, then the
pages know what both trunks hold. The page of the defender sends both reveals by itself, without any click.

## The attack in real time

The attack runs on the time of the chain, the one of its blocks: every page reads the same one, live or from the history.

- **The time to read the card**: the attack starts 5 seconds after the card (`readTime`), and nothing counts before, neither
  an act nor a message on its way.
- **The end**: the time of each block applies before what it holds (`elapse()`): the first message of the chain after the
  end closes the attack, `ActKind.TIME_UP`. Without any message, a player claims it (`TT_timeout`).
- **The grace**: the attack goes on for 2 seconds over its time (`graceTime`), told by no page: a Finish clicked in the last
  second is on its way to the chain. It counts as done at the last second. A message of the chat does not count there: every page
  shows the time over, and a message only harms its author.
- **The wait of the split** is given back: the attack started later by as much.
- **The order**: the attacker sends an act once the one before is back from the chain.

`MatchSession` opens a phase when `elapse()` changes it, not when the message carrying the time applies: a claim naming
the next phase, sent with the first message after the end, would else close it at once.

## The verdict

The pages see which taboos are broken, since they are public, not which one is true: a taboo broken shows `Broken, no alarm`
while the attack goes on, never `false`. The page of the defender, which alone knows the truth, reveals it (`TT_reveal`) as soon
as it is broken, else once the attack is over.

At the reveal, every page looks for the **first act breaking the true taboo** in the order of the chain (`firstBreak`):

- none, and the attack was over: the attacker leaves with its loot;
- one: its player is out, **this act and the ones after it are void**, and the money they took goes back to the trunks.

So a reveal withheld, or sent late to let the attacker take more, never pays. A page revealing during the attack a taboo nobody
broke would stop the attack: it is an illegal move, and the defender is out.

## The words of the players

The players talk in the chat of the room, in front of everyone: the last sentence of each one shows over its seat. On this
page the messages of the chat and the decisions of its moderation travel on the `taboo` chain, not on the `chat` one
(`threeTaboosBlockChains`): the pages order a sentence among the acts, and the first act breaking a taboo is the same
everywhere. It is the exception to a chain per feature: a busy chat may delay the moves here.

A message counts when every page shows it (`ChatJudge`, the rules of the chat read on the chain): a text of the form the
composer sends, of a player of the match, during the attack or the wait of its split. A message of a spectator, of a muted
player, of one writing too much (see [the flood of the chat](blockchain-and-anti-cheat.md#messages)), or sent twice, never
counts.

- **A word** is compared whole (`gold` is not in `golden`), its case, its accents and its ligatures folded, without the
  invisible characters. The letters are ranges written in the code, not the classes of Unicode: two browsers of
  different versions would judge differently, and their pages would part.
- **A question mark** and **a digit** hold their other forms too: `¿`, `？`, `²`, `½`, `①`.
- No page warns a player writing a taboo: the slip is the game. Its page only shows the taboos above the chat, on a phone.

## Sealed secrets

The card (`TT_card`) carries two commitments, each one with its own salt, as they are revealed apart: with a single salt, the
split revealed would give the four values of the truth to try.

| Secret | Commitment |
|---|---|
| The true taboo | `SHA-256(id:truth:defender:turn:index:salt)`, `none` for a bluff |
| The split | `SHA-256(id:split:defender:turn:left:salt)`, the money of the left trunk |

The values and the salts are kept in the tab (`SealedStore`, kind `taboos`) before the card is sent. No participant, the
sequencer and the attacker included, reads them before their reveal: the page of the defender shows them to its player only
(`True, only you see it`), and no other page holds them in its DOM, its sounds or its animations.

## Outs

| Cause | Who | Costs |
|---|---|---|
| `broke`: the true taboo broken | the author of the act, either player for a word | 100 million, or all it has |
| `missed`: no card in time | the defender | 100 million, or all it has |
| `withheld`: the true taboo not revealed once the attack is over | the defender | 100 million, or all it has |
| `split`: the split not revealed | the defender | all it has |
| `cheated`: a reveal not matching its commitment, or against the rules | the defender | all it has |

The last two cost everything as no rule lets a player do them: a rich defender would buy the end of an attack going
wrong with 100 million. Any out clears the families spent by both players.

## Life cycle

```mermaid
flowchart LR
    Seats -->|both players ready| Draw["Draw of the seed, the first attacker"] --> Composing["Composing: the defender seals its card"]
    Composing --> Attack
    Attack -->|first trunk opened| Splitting["Split revealed"] --> Attack
    Attack -->|"Finish, time over"| Revealing["True taboo revealed"]
    Attack -->|"true taboo broken"| Settled{"Next attack?"}
    Revealing --> Settled
    Composing & Splitting -->|"defender late: out"| Settled
    Settled -->|"attacks left, or a tie"| Composing
    Settled -->|"attacks played, a second out"| Over["End: the winner"]
    Over -->|Play again| Seats
    Draw -->|time over| Seats
```

## Seats

The table has 2 seats (`TableSeats`), `#seat-top` and `#seat-bottom`, as the [Fixed Roulette](fixed-roulette-session.md#seats):
the local player at the bottom, `Sit here`, `Leave` and `Free the seat` while the seats are open. Each seat of a player of the
match shows its part (`Attacks`, `Defends`), its money, its outs, what the last out moved and its last sentence. The first
seat is red with a diamond, the second one blue with a disk, and the vault takes the color of its defender.

## End of the match

The match ends once its attacks are played, the money of the players different (`ATTACKS`), or at once with the second out of a
player (`OUTS`). The result tells it (`alice wins, 110 million to 90 million`, `alice wins: bob is out twice`). A seated player
clicks `Play again`: the match joins the former ones of the room, and the settings and `Ready` come back. The new match has its
own commitments, its own seals and its own first attacker.

## The clock of a phase

The phases waiting for the defender have the clock of the other games (`phaseClock`): 20 seconds for each step of the draw,
120 for the card, 15 for a reveal, 15 more once for a player away; then a player claims its timeout (`TT_timeout`, with the step
of its clock), void before the time of the phase on the chain. The reveals wait longer than the 10 seconds of the watch of the
censorship: a sequencer holding one is caught first.

The composer never misses its time: 3 seconds before the end, it seals the card as it is, a word not written replaced by
another taboo. Only a page gone gives no card.

The attack has the time of the chain (`ChainClock`), as read by the page, on `#clock` too: it stands still while the split is
awaited, and turns red in its last 10 seconds.

## Reloading the page

The chain replays the whole match to a reloaded page, its attack going on with the time left. The secrets of the card come
back from the session storage of the tab (key `synchronous-chess:sealed-taboos:<room>:<player>`, by commitment), and the page
reveals them when they are due. Without session storage, they are lost: the status tells it (`This page lost the secrets of your
card: it can not reveal them.`), and the defender is out. A match reloaded plays neither sound nor flight, and a victory of the
history of the room is not celebrated again. A player leaving the page of a match in progress is asked to confirm.

## Messages

| Type | Payload | Sent by | When |
|---|---|---|---|
| `TT_seat` | `{ seat, salt }` / `{ seat: null }` | a participant | the seats open |
| `TT_unseat` | `{ seat, name }` | another seated player, the host | a player away, the seats open |
| `TT_setup` | `{ attacks, attackTime }` | the first player seated | the settings picked, before the match |
| `TT_ready` | `{ ready, revision }` | a seated player | ready, or withdrawing, before the match |
| `TT_draw` | `{ game, attempt, commitment }`, then `{ game, attempt, part }` | each player, by its page | the draw |
| `TT_card` | `{ game, attempt, turn, taboos, truth, split }`, the last two its commitments | the defender | its card composed |
| `TT_open`, `TT_close` | `{ game, attempt, turn, trunk }` | the attacker | the attack |
| `TT_take` | `{ game, attempt, turn, trunk, amount }` | the attacker | the attack, a trunk open |
| `TT_finish` | `{ game, attempt, turn }` | the attacker | the attack |
| `TT_split` | `{ game, attempt, turn, left, salt }` | the defender, by its page | a first trunk opened |
| `TT_reveal` | `{ game, attempt, turn, truth, salt }` | the defender, by its page | the true taboo broken, or the attack over |
| `TT_timeout` | `{ game, attempt, step }` | a player, by its page | the time of the phase over |
| `TT_rematch` | `{ game }` | a seated player | the match over |

A taboo is `{ kind, param }`; the chat sends its `chatMessage` and its moderation through the same chain.

| Message | Ignored | `invalidMessage` | `illegalMove` | `invalidReveal` |
|---|---|---|---|---|
| `TT_setup` | another participant than the first player seated, a match started | settings out of the options | | |
| `TT_ready` | a spectator, a match started, another revision of the seats and the settings | | | |
| `TT_draw` | another match, before the start, a spectator, the attacker drawn | a commitment malformed | | a part not matching its commitment |
| `TT_card` | a spectator, another turn or match, out of the composing | a commitment malformed | the attacker, a card the rules refuse (the defender still awaited) | |
| `TT_open`, `TT_close`, `TT_take`, `TT_finish` | a spectator, another turn or match, out of the attack, the card not read yet; a trunk open or closed already, more than a trunk holds | a trunk or an amount which is none | the defender | |
| `TT_split` | not awaited, another player | | more than the defender has, matching its commitment (out) | not matching its commitment (out) |
| `TT_reveal` | not awaited, another player | | a taboo off the card or of a family spent, or unbroken during the attack (out) | not matching its commitment (out) |
| `TT_timeout` | a spectator, a step past; before the time of the phase on the time of the chain: void | | | |

## Interface

- What the match is at (`#turn`, `Attack 3 of 6`, then `Sudden death`; `#terms`, `3 attacks each · 2 min per attack`), and the
  spectators; the status line (`<output>`, the `status` role) and the clock (`#clock`); the seat of the other player; the
  **vault** (`#vault`, `Vault of bob`): the card (`#card`), its envelope, the trunks (`#trunks`), the actions of the local player
  (`#actions`), what happened last (`#last`); its own seat; the settings of the next match (`#setup`).
- **The composer** (`#composer`) takes the place of the card on the page of the defender. It starts with a card drawn, ready to
  be sealed: a click on a taboo, then on a family, a kind and what it is about changes it. A choice refused stays readable,
  disabled, its reason in `#hint` once clicked. `Which one is true?` (`#truth`) offers each taboo, or `None, a bluff`, and the
  cursor `Money of the left trunk` (`#split`) splits the money, `All left` and `All right` aside.
- **The attack**: the trunks are their own buttons (`Open the left trunk`), the amount is typed or adds up from the quick ones
  (`#take-form`), `Finish` asks to confirm (`End my attack`). The defender has a single button, `Make them talk`, which opens the
  chat.
- **On a phone**, the card lies in strips, the two trunks side by side, and the chat covers the table: the taboos and the time
  left show above it (`TabooNoticeComponent`).
- The parts of the table keep their tallest height (`SteadyHeightDirective`), and the places of the cards and of the actions
  are kept while they wait: the page does not jump during a match.
- For a screen reader: the taboos broken (`#broken`) and the last seconds of the attack (`#hurry`) are told as they come, not
  the clock.

## Animations and sounds

An attack settled holds the table, on every page (`heldReveal`, `TABOO_REVEAL`): **0.9 second** of suspense, the table as it was,
then **1.5 second** for the envelope open and its stamps, then **2.6 seconds** to read what the attack leaves, the out and its
fine: 5 seconds in all. The next card shows after it: wait on the status. A card missed has no envelope, and holds 2.6 seconds.

| Moment | On the table | Sound |
|---|---|---|
| A new attack | the doors of the vault shut on the one told, then part on the other vault; a band for a sudden death, a card cut for a card of 2 taboos | `VAULT_DOOR` |
| The card | the three cards dealt, the wax pressed on the envelope | `POKER_DEAL`, `TABOO_SEALED` |
| A first trunk opened | it strains, its lock forced, until its split comes; it stays shut if the split never comes | |
| A trunk open, or shut | its lid; a cloud of dust out of an empty one | `TRUNK_OPENED`, `TRUNK_SHUT` |
| Some money taken | the bundles fly to the seat, 20 million each | `BANKNOTES` |
| A taboo broken without alarm | its card cracks, the beacons hesitate, alike for the three cards | `TABOO_DOUBT` |
| The envelope opened | the wax breaks, the slip comes out, the stamps fall, the true one last | `TABOO_UNSEALED`, `AUCTION_HAMMER` |
| An out | one flash, the beams of the beacons, `OUT` and the name stamped, the fine flying from a seat to the other | `TABOO_ALARM`, `BANKNOTES` |
| The match won | the doors part on a golden light and a rain of bundles, for its winner and the spectators | `GAME_WON`, `GAME_LOST` |

- The secrets hold there too: before the envelope opens, a true taboo broken looks and sounds as a false one.
- A page asking for no motion shows the attack settled at once, for 2.6 seconds, without flash, flight nor doors. A hidden page
  flies nothing, and hears the sounds.
- The layers over the vault let the clicks through, and stay inside it, under the bar of the room.

## Limits

- **The host may be a player.** It orders the chain: it may hold a Finish or a sentence of its opponent for less than the 10 seconds
  of the watch of the censorship, late in an attack, and it moderates the chat: it may mute its opponent, whose words then
  break nothing, or remove it from the room. The other games have the same limits; a spectator hosting the room settles them.
- **The time of the chain** is the clock of the sequencer, watched by the others (`clockAhead`).
- **A taboo is what the catalogue checks**: a word written with a space or a digit inside (`g old`) is another one, and what the
  players say out of the room is not heard.
- **A defender gone** is out, twice when it does not come back, which ends the match. An **attacker gone** lets its time run out.
- **The first attacker can be foreseen** by the last player to reveal its part of the draw, which may only time the draw out: its
  seat is freed.
- **A player never ready** blocks the start (see the [limits of the start](minority-game-session.md#limits)).
- **The balance** of the catalogue comes from a simulation, without words nor lies.

## Testing

- The rules: `classes/rules/*.spec.ts`: each kind of the catalogue broken and not broken, every refusal of a card
  (`taboo.spec.ts`), the words in every script (`words.spec.ts`), the match (`three-taboos-game-state.spec.ts`: the phases, the
  acts void after the true taboo, both players breaking it, each out, the families spent, the card of 2 taboos, the sudden death).
- The session: `three-taboos-session.spec.ts`, a `RoomHub` of two players and a spectator: the same verdict live and from the history,
  the secrets never delivered before their reveal, the words before and after a mute, over the rate, of a spectator, in the last
  second, every cheat, a reload in each phase; `chat-judge.spec.ts`.
- The table: `three-taboos-table.component.spec.ts`, with a short `TABOO_REVEAL`: the statuses, the clocks, the composer, the acts, the
  reveal of each stage, the flights, the sounds; its components, its helpers and the page have their own specs.
- End to end: `e2e/three-taboos.e2e.ts`, a spectator hosting the room: a robbery ending with an out, the page keeping its place; a
  defender reloading during the attack, then writing its own word; a robbery on a phone in German, nothing running out of the
  window. `SLOW`: a player out twice (about 30 seconds), a match of two attacks each, then another one (about 75), an attack out
  of time and the card of 2 taboos following it (about 85), a defender gone (about 50).
