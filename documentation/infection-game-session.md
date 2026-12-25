# Infection Game session

The **Infection Game** is a game of the manga *Liar Game*: 5 to 8 players hold a device each, one or two of them infected
in secret. Each contact of two devices makes a vaccine, or spreads the infection, and nobody knows its own state: the
device tells it in the check room only, once in a match. In the end, the healthy players with enough vaccines win. It is
played in a room, peer to peer, without any game server: in the manga, the devices are trusted; here, no page reads the
state of a device, not even the one of its player.

A **session** is the state of the matches of the room for one participant. Every participant runs its own, and the
sessions stay the same because they apply the same messages, in the same order, delivered by the `infection` block chain of
the room (see [Block chains and anti-cheat](blockchain-and-anti-cheat.md)).

The code lives in `application/frontend/game-app/src/app/modules/infection-game`, its cryptography in
`modules/mental-poker` (see [A draw nobody knows](mental-poker.md#a-draw-nobody-knows)).

- [Classes](#classes)
- [Rules](#rules)
- [Life cycle](#life-cycle)
- [The draw of the first infected](#the-draw-of-the-first-infected)
- [The veiled devices](#the-veiled-devices)
- [A contact](#a-contact)
- [A healing](#a-healing)
- [The isolated rooms](#the-isolated-rooms)
- [The check room](#the-check-room)
- [The end of the match](#the-end-of-the-match)
- [The audit](#the-audit)
- [The clocks](#the-clocks)
- [A player away](#a-player-away)
- [Reloading the page](#reloading-the-page)
- [Messages](#messages)
- [Interface](#interface)
- [Limits](#limits)
- [Testing](#testing)

## Classes

| Class | File | Role |
|---|---|---|
| `INFECTION_RULES` | `classes/rules/infection-rules.ts` | The rules: the seats, the times, the settings offered; the number of isolated rooms, the check of a setup received |
| `contactOf`, `healingOf` | `classes/rules/device.ts` | What a contact does to two devices, what a vaccine used does to one |
| `worldsOf`, `contactInWorlds` | `classes/rules/worlds.ts` | The **worlds**, the possible draws of the first infected; the state of a device in each of them |
| `ContactBoard` | `classes/rules/contact-board.ts` | The contacts asked, refused, accepted and made in a place, the hall or a closed room |
| `IsolatedRooms` | `classes/rules/isolated-rooms.ts` | The isolated rooms as every page knows them: who is in, the **stays** (a room closed until it opens), the devices to be confirmed |
| `HealingCounts` | `classes/rules/healing-counts.ts` | The vaccines used by each player since its last contact |
| `InfectionGameState` | `classes/rules/infection-game-state.ts` | What every page knows of a match, in signals: the phases, the hall, the rooms, the check room, the agreements to end, the events, the result |
| `replay`, `standingsOf` | `classes/rules/replay.ts`, `standings.ts` | The match played again in the real world, once it is known; the ranking and the winners |
| `InfectionDraw`, `DrawPlayer` | `classes/draw` | The draw as every page follows it, checking each proof; the part of the local player |
| `InfectionSecrets` | `classes/draw/infection-secrets.ts` | The secrets of the local player, all derived from one seed of the match |
| `Veils` | `classes/contacts/veils.ts` | The veiled state of a device, made from the draw, and its **opening** |
| `ContactLedger` | `classes/contacts/contact-ledger.ts` | The veiled states and the steps of a place, for the audit to play them again |
| `ContactMoves` | `classes/contacts/contact-moves.ts` | The moves of a place, the same for the hall and a closed room |
| `ContactPlayer`, `MatchPlayer` | `classes/contacts` | The part of the local player: the contacts it accepts, concludes and checks; every step its page makes by itself |
| `SealedEnvelope`, `PlayerEnvelopes` | `classes/contacts` | A message sealed for some players, before everyone; the envelopes of the local player |
| `InfectionMoves` | `classes/contacts/infection-moves.ts` | Applies the moves of a match, alike on every page |
| `ClosedRoom`, `StayRecord` | `classes/rooms` | A closed room, played by the pages opening its envelopes; what every page holds of it, the envelopes |
| `CheckRoom` | `classes/checks/check-room.ts` | The readings of the check room |
| `MatchEnding`, `KeyRing`, `MatchAudit` | `classes/ending` | The journals disclosed and the draw opened; the keys disclosed; the check of the whole match |
| `InfectionSession` | `classes/game-sessions/infection-session.ts` | The matches of the room, built on `MatchSession`: the seats, the settings, the draw, the moves, the private conversations |
| `MatchSession` | `modules/game-table/classes/match-session.ts` | The matches of a room, shared with the games built on `CommitRevealSession`: the messages applied in the order of the chain, the seats, the settings and the players ready, the claims of a timeout, a new match |
| `hallClock` | `helpers/hall-clock.ts` | The time of the chain, read each second (`realTimeClock` of `modules/game-table/helpers`); claims the end of the match, or of a closed room |
| `stateReveal`, `STATE_REVEAL` | `helpers/state-reveal.ts` | The devices opened one by one at the end, through `heldReveal`; its times |
| `InfectionTableComponent` | `components/infection-table` | Shows the session, turns the clicks into moves |
| `InfectionSeatComponent`, `InfectionCheckRoomComponent`, `InfectionRoomComponent`, `InfectionDeviceComponent`, `InfectionNotebookComponent` | `components` | A seat and its contact, the check room, an isolated room, the device of the local player, its notebook |

## Rules

- 5 to 8 players take the seats. The first one seated picks the **time** of the match (5, 10 or 15 minutes, 10 by default),
  **who wins** and the **vaccines to have** (2, 3 or 4, 2 by default). The match starts once every seated player is ready.
- **The first infected** are drawn in secret: 1 or 2 with 5 or 6 players, nobody knows how many, 2 with 7 or 8 players.
- **A contact** needs both players: one asks, the other one accepts, or refuses. What it does:

  | The two players | Effect |
  |---|---|
  | Both healthy | A vaccine each, only once for the same two players |
  | One infected, the other one healthy without vaccine | Both are infected |
  | One infected, the other one healthy with a vaccine | The vaccine heals the infected one, and the other one is infected in its place |
  | Both infected | Nothing |

- **A vaccine used** heals its player when infected. It is lost all the same when the player was healthy; without any
  vaccine, nothing happens. No page tells what it did.
- **The hall.** Every player starts there. The contacts are public, not what they did.
- **The isolated rooms**: one with 5 players, two from 6, of 3 places. A player enters an open room with a free place. With 2
  players at least in it, any of them closes the door: what they do and say then is known by them only. The door opens again
  as soon as one of them leaves, or after 2 minutes, everyone back in the hall then.
- **The check room**: one player at a time, once in a match. It reads its state and its vaccines there. The stay lasts 30
  seconds at most, 15 once the device is read. Nobody touches the player meanwhile.
- **The end**: the time is over, or every player agreed to end the match. The ranking puts the healthy players first, then the
  ones with the most vaccines; players alike share a place, and win together. The setting tells who wins:
  - *Enough vaccines* (the default): the healthy players with enough vaccines; nobody having them, the first of the ranking;
  - *Ranking*: the first of the ranking alone;
  - *Half the players*: the healthy players with enough vaccines, completed by the first ones of the ranking up to half of
    the table.
- **A player gone** does not stop the match, as long as a majority of the players stays: `T = ⌊N/2⌋ + 1` pages open the devices.

## Life cycle

```mermaid
flowchart LR
    Seats -->|every player ready| Draw["Draw of the first infected"] --> Playing["The players meet"]
    Playing -->|time over, or every player agrees| Disclosing["The journals disclosed"]
    Disclosing --> Opening["The draw opened"] -->|T shares| Audit["The audit, the standings"] --> Over
    Opening -->|time over, too few shares| Over["Over"] -->|Play again| Seats
    Draw -->|a fault, or time over| Seats
```

The phases of the match are the ones of `InfectionPhase`: `PLAYING`, `DISCLOSING`, `OPENING`, `OVER`. A contact, a move or a
check changes no phase: the step a claim of a timeout names is the phase only.

A move out of its phase, or crossing another one on its way (a player asked twice at once, a room closed as another player
enters), is **ignored**, never reported: an honest page can send it.

## The draw of the first infected

The only secret of a match is its **world**: who was infected first. The worlds are listed in an order every page knows
(`worldsOf`): every pair of players, and up to 6 players each player alone, listed twice for 1 and 2 infected to come about
nearly as often. That is 20 worlds with 5 players, 27 with 6, 21 with 7 and 28 with 8.

The players draw it before they meet, each step checked by every page before the next one applies:

1. **`IG_key`**: each player gives a key `g^e` with its proof, to exchange secrets with the others, and the SHA-256 of its
   **journal**, the secret its envelopes derive from.
2. **`IG_deal`**: each player deals its part of the **threshold key** of the match: the commitments of its polynomial, their
   proof, and a value for each other player, masked with the key both share.
3. **`IG_verdict`**: each player accepts the values it was dealt, or complains about one: it gives the key it shares with the
   dealer, with its proof, so every page judges who is wrong.
4. **`IG_rotate`**: the first T players, one after the other, rotate the list of cipher texts, a single one of them hiding 1, by
   a secret offset, and veil it again, with a proof checked at once. Without it, the last one could choose the world.

The result, `E`, holds a cipher text for each world, 1 in the real one and 0 in the others. Nobody knows which one: it takes the
offsets of T players, or their T shares of the key, to know it. The cryptography, its proofs and its costs are in
[A draw nobody knows](mental-poker.md#a-draw-nobody-knows).

A player against the protocol is reported and loses its seat; a player late, 45 seconds for each step, loses it too, without a
report. The seats open again: once the players left, 5 at least, are ready again, another draw starts, with other keys.

## The veiled devices

The state of a player is a function of the world: `f(w)`, encoded as 1 when infected, plus 2 for each vaccine. Every page holds
it as a cipher text (`Veils`):

`S = ∏ E_w^f(w) × Enc(0; r)`

As `E` hides 1 for the real world only, `S` hides `f` of the real world: the state. The page of the player knows the
**opening** `(f, r)`, the state in every world, never which world is real. It binds the player: finding another `f` for the
same `S` takes the secrets of the draw.

So a page knows of its own player what the player could work out with paper: "infected if alice or bob was first". Nothing in
the interface shows this list, the notebook gives the facts only.

## A contact

`IG_ask`, `IG_refuse`, `IG_accept`, `IG_conclude`, `IG_confirm`. The players click for the first ones; once accepted, the pages
make the contact by themselves.

1. Alice **asks** bob (`IG_ask`). A player asks for a single contact at a time, for 20 seconds; asking another player withdraws
   the former request. Refused, it waits 10 seconds before asking the same player again. Two players asking each other make
   the contact at the second click.
2. Bob **accepts** (`IG_accept`): his page seals the opening of his device for alice.
3. The page of alice checks it against the veiled state of bob every page holds, computes what the contact does in every world
   (`contactInWorlds`), and **concludes** (`IG_conclude`): the two new veiled states, public, and her opening, sealed for bob
   with the new randomness.
4. The page of bob does the same computation, and **confirms** (`IG_confirm`): the contact counts from there.

- Each page checks the other one, so an honest page never signs a wrong state. Not confirmed within 10 seconds, or as the
  match ends in the hall, the contact is void (`alice and bob: contact not made`), without naming anyone: a page late may be
  answering to another one cheating. A player making a contact in the hall changes no room meanwhile. Behind a door, a player
  leaving, or the match ending, voids it too, without a line.
- The worlds a pair made its vaccines in are kept with the pair: a second contact gives vaccines in the other worlds only.
- A contact costs a few milliseconds, no proof being needed: the audit checks everything at the end.

**An envelope** (`SealedEnvelope`) is encrypted with AES-GCM under a key of its own, derived from the journal of its author and a
nonce, and given to each recipient masked with the key both share. The SHA-256 of the key travels in clear: AES-GCM does not
bind a text to its key, which could open differently for two readers. The author reads its own envelopes again after a reload,
and its journal opens all of them at the end.

## A healing

`IG_heal` out of a closed room is public (`bob uses a vaccine`), and changes no veiled state: no other page could check the new one, as
nobody knows whether the vaccine existed. Each page counts the healings of a player since its last contact (`HealingCounts`),
and they apply to its state at its next contact, whose partner compares the number it is told with the one it saw, when the
check room reads the device, and at the end. A player heals itself once for each vaccine it could hold at most.

The button is always offered: disabled without a vaccine, it would tell the state of the player.

## The isolated rooms

A player enters a room or goes back to the hall with `IG_move`, public. `IG_close` closes the door for the players in it: it
names the ones its page sees there, so another one entering meanwhile leaves the room open. Only a player whose device is
confirmed (see below) closes it, with another one at least: one still being confirmed is sent back to the hall as the door
closes. This **stay** has the same players until it ends: the door opens as soon as one of them leaves, or after 2 minutes. A
player in an open room meets nobody: its contacts are asked in the hall, or behind the door.

**Behind the door**, every contact message and every healing travels in an envelope for the other players of the stay (`IG_sealed`),
all of the same length: the other pages see that a player of the room sent something, and when. The pages of the players play the
same rules on a board of their own (`ClosedRoom`). An envelope a page can not open stops it there, as what comes after may depend
on it: its page tells the player to leave (`Your page can no longer read this room: leave it.`).

The players of the stay talk in a [private conversation](blockchain-and-anti-cheat.md#private-conversations) of their own, closed
with it. A room closed again makes another one.

**Out of the room**, no page but theirs knows what the devices became. Each one is confirmed before its player meets anyone:

1. The page of the player **publishes** its veiled state, veiled once more (`IG_publish`), even when nothing happened: its change
   tells nothing.
2. The page of another player of the stay opens the shift, sealed for the room, checks the state and **vouches** for it
   (`IG_vouch`).
3. Nobody vouching within 15 seconds, 30 when one of them is away, the page of the player opens the stay to everyone
   (`IG_openStay`): it gives the keys of its envelopes, and every page checks the state itself. The history still tells what
   happened there at the end only.

Until then, the player asks for no contact, is asked for none and does not enter the check room (`Door open again: your device is
being confirmed…`).

## The check room

`IG_enter`, `IG_blind`, `IG_share`, `IG_leave`. A player enters from the hall, the room free. The veiled state it reads is the one of
its entry, at its place in the chain: no contact can change it on the way.

1. The page **blinds** the state (`IG_blind`): it multiplies it by a power only it knows, with the proof that it is its own state.
   Every page checks the proof **before** it answers: a player could else have the draw itself decrypted.
2. The other pages **answer** (`IG_share`) with their share of the key, with its proof. T − 1 answers are enough.
3. The page of the player adds its own share, removes its blinding and reads the device. The answers are public, and tell the
   others nothing.

A player reads its device once: the check is used once the answers came, or as the player leaves by itself. Without enough answers in
30 seconds, the player keeps its check and goes on with the same reading when it comes back, its device as it was: it may have
received the answers before the chain, and would read its device twice. A page that asked for none in that time (closed as it
entered, or without its secrets) uses the check.

## The end of the match

The first block whose time reaches the end closes the match, on every page alike. The players may end it before: each one
agrees with `IG_finish`, which names the players its page sees away: its page tells it again as others leave or come back. The
match ends once every player agrees, but the ones all the others see away, T agreements at least; a player acting is not away
anymore. Then, in this order:

1. **`IG_disclose`**: each player gives its journal, which opens all of its envelopes, the keys of the envelopes it received, which open
   the ones of a player gone, and its **complaints**, the envelopes of a closed room it was given a wrong key of, with their proof.
2. **`IG_open`**: each player gives its share of a single cipher text, `∏ E_w^w`, which hides the rank of the real world. T shares open it.

The journals come first: nobody changes what it tells knowing who was infected. Each step waits 15 seconds, 15 more for a player away.

Every page then audits the match, and plays it again in the real world (`replay`): the state of each player, the ranking, and the
history told again, with what each contact did (`alice infects bob`, `bob infects carol, whose vaccine heals bob`), the ones of the
closed rooms included.

With fewer than T shares, the draw stays closed: the match is over without a winner (`No winner: too few players left to open the
devices`).

## The audit

`MatchAudit` plays every contact, healing and stay again, the envelopes opened, and judges each player on **what its own page
saw**. Three results for a player: ranked, **named** (`Cheated on a contact`, reported with `invalidReveal` and the first of its messages
at fault), or **left out** of the ranking without being named (`Contacts not verified`).

- A contact starts from the states its players opened, and gives the ones of the rules. One against them names the players who
  signed it: an honest page would have refused it.
- The healings a player told its partner are the ones the others saw: else it alone is named.
- The state published out of a closed room is the one the room gave: else its player is named, and the one who vouched for it.
- An envelope its author's journal does not open names the author. Its recipients open it then: an honest one holds the key, or proves
  it was given a wrong one. A page that stopped there is not blamed for what the others saw next.
- A player gone before disclosing its journal can not prove anything: it is left out rather than named, when it matters.

A cheat changes nothing for the players it touched: they keep the state the contact gave them.

## The clocks

- **The match** runs on the time of the chain, the time of its blocks, not on the clock of a page: every page closes a request, a room, a
  stay in the check room or the match at the same block. `ChainClock` estimates it between two blocks, so a page reloaded shows the
  right time.
- The chain moves only with a message. Once the time of the match or of a closed room is over and nobody plays, the page of a player
  sends a claim (`IG_timeout`), again every 5 seconds until the chain passes the time. An early one does nothing.
- **The draw and the end** wait for players: their clocks run from when the page sees the step, as in the other games (see
  [The clock of a phase](garden-of-eden-session.md#the-clock-of-a-phase)).

| Time | Seconds |
|---|---|
| A step of the draw | 45 |
| A request without answer, the wait after a refusal | 20, 10 |
| A contact accepted, made by the pages | 10 |
| The check room, once the device is read | 30, 15 |
| A closed room | 120 |
| A device confirmed out of a room | 15, 30 with an occupant away |
| Each step of the end | 15 |
| A player away, once for each step waiting for it | 15 more |

## A player away

A player away keeps its device and its seat, `Away`. It answers nothing: the requests made to it expire. The contacts, the rooms and the
check room go on without it, T − 1 other pages being enough for a reading. A player gone for good is still ranked when the
others hold the keys of its envelopes.

## Reloading the page

The chain replays the whole match. The secrets of the player derive from one seed of 32 bytes, kept in the session storage of the tab
(`SecretStore`, key `synchronous-chess:infection-keys:<room>:<player>:<match>`): its page opens its envelopes again, its closed rooms and what
it read in the check room included. A step it makes again is ignored, the first one in the chain counting. The seed is
removed once the match leaves the table.

Without session storage, the secrets are lost: the status tells it (`This page lost the secrets of your device: you cannot act in this match
anymore.`), and the player makes no move.

## Messages

All of them go through the `infection` chain. The ones of the draw and of the match, and `IG_timeout`, hold the match and its
attempt (`{ game, attempt }`), left out below. The players are told by their index. *By its page*: without a click.

| Type | Payload | Sent by | When |
|---|---|---|---|
| `IG_seat`, `IG_unseat`, `IG_setup`, `IG_ready`, `IG_rematch` | as in the other games, the setup being `{ length, victory, threshold }` | | see [Settings and start](minority-game-session.md#settings-and-start) |
| `IG_key` | `{ key, proof, journal }` | each player, by its page | the draw |
| `IG_deal` | `{ commitments, proof, shares }` | each player, by its page | every key given |
| `IG_verdict` | `{ complaint }`, null or `{ dealer, pairKey, proof }` | each player, by its page | every part dealt |
| `IG_rotate` | `{ list, proof }` | the first T players in turn, by their page | every part accepted |
| `IG_ask` | `{ to }`, null to withdraw | a player | in the hall |
| `IG_refuse` | `{ contact }` | the player asked | a request |
| `IG_accept` | `{ contact, seal }` | the player asked | a request |
| `IG_conclude` | `{ contact, seal, states }` | the player asking, by its page | the contact accepted |
| `IG_confirm` | `{ contact }` | the player asked, by its page | the contact concluded, its states checked |
| `IG_heal` | | a player | out of a closed room, not while it makes a contact, nor before it read its device in the check room |
| `IG_enter`, `IG_leave` | | a player | the check room |
| `IG_blind` | `{ visit, blinded, proof }` | the player in the check room, by its page | as it entered |
| `IG_share` | `{ visit, share, proof }` | the other players, by their page | the state blinded |
| `IG_move` | `{ room }`, null for the hall | a player | out of the check room |
| `IG_close` | `{ players }`, the ones its page sees in the room | a player in an open room | 2 players in it, their devices confirmed |
| `IG_sealed` | `{ stay, seal }`, holding one of the messages of a contact or a healing | a player of a closed room | behind the door |
| `IG_publish` | `{ stay, seal, state }` | a player out of a closed room, by its page | the door open again |
| `IG_vouch` | `{ stay, player }` | another player of the stay, by its page | the state published is right |
| `IG_openStay` | `{ stay, keys }` | the player not vouched for, by its page | after 15 or 30 seconds |
| `IG_finish` | `{ agreed, away }` | a player, then again by its page as the players away change | while the players meet |
| `IG_disclose` | `{ journal, keys, complaints }` | each player, by its page | the meetings over |
| `IG_open` | `{ share, proof }` | each player, by its page | the journals disclosed |
| `IG_timeout` | `{ step }` | a player, by its page | a time over |

What is reported, besides the audit: a key, a deal or a rotation without its proof (`invalidLoad`, `invalidSpin`), a value dealt wrong or a
complaint without ground, a blinding or a share without its proof (`invalidShare`), an opening of a stay or a journal that is not the
one of its player (`invalidReveal`), a malformed message or envelope (`invalidMessage`).

## Interface

- From top to bottom: what the match is at (`#first-infected`, `1 or 2 first infected`; `#victory`, `To win: healthy with 2
  vaccines, else first of the ranking`), the status line (`<output>`, the `status` role) with the clock of the match
  (`#match-clock`), the hall (`#hall`), the seats (`#seat-0` to `#seat-7`), the standings (`#standings`) once the match is over,
  and the notebook of the local player (`#notebook`).
- The hall holds the check room (`#check-room`: `Check`, `Leave`, then `Check used`, its clock `#room-clock`), the device of the local
  player (`#reading`, `Use a vaccine` confirmed by `Use it`, `End the match (2/5)`, `#end-match`), the isolated rooms
  (`app-infection-room`: `Enter`, `Close the door`, `Talk`, `Leave`) and the last event (`#last-event`).
- The device tells the **last reading**, with its time and what happened since (`Read at 2:41. Since then: 1 contact, 0 vaccines used.`),
  never a state worked out by the page.
- A seat holds the contact with its player, at a place kept for it: `Touch`, `Asked` (a click withdraws it), `Accept` and a cross to
  refuse, `Refused`, `Contact…`. Several requests at once move nothing.
- Behind a door, the seats of the players of the room offer the contacts the same way, and the last event and the notebook tell their
  pages what happens there.
- `Talk` opens the private conversation of the room in the panel (`showConversation()` of `RoomLayoutComponent`). A conversation without a
  message leaves the panel once closed.
- The end is told step by step (`stateReveal`): the first infected (`#first`) after 0.6 second, read for 1.8 seconds, the devices on the seats
  every 0.3 second, then the winners (`#winners`), the standings and the history, read for 1.5 seconds before a new match: 5.4 seconds with 5
  players, 6.3 with 8. A page asking for no motion shows them together, a hidden one holds nothing.
- The page keeps its height while the players meet: the status, the texts of the device and of the rooms hold two or three lines on a phone.
- The sounds: a seat taken (`SEAT_TAKEN`), a contact the local player is asked for (`DEVICE_ASKED`), a contact made and a device opened at the end
  (`DEVICE_BEEP`), a door closed (`DOOR_CLOSED`), then the end (`GAME_WON`, `GAME_LOST`, `GAME_DRAW` without winner, won for a spectator). A
  contact behind a door is heard from inside it only.

## Limits

What a modified page may do:

- **A majority together reads everything.** T players with modified pages hold the key: they know the first infected from the start.
- **The messages of a closed room show when they are sent**, and by whom. No decoy hides it: a page could guess that two players touched
  each other, never what it did.
- **A stay opened to everyone is no secret anymore.** When nobody vouched for a device, `IG_openStay` gives the keys of every envelope of
  the room: a modified page reads there what its players did before the end of the match, never the real states.
- **Touching a former occupant tells its hidden contacts.** Its opening, sealed for its partner, holds its state in every world: a modified
  page reads there who it touched, not its real state.
- **A player can prove its state** to another one with a modified page, giving what it read. The page offers no button for it: the word of
  a player is the game.
- **A healing hidden from the next partner** made in a room is seen at the end only: its player is named then.
- **An occupant may block the others**: it seals an envelope nobody can read, then vouches for nobody. The others make no contact and no check
  until the end, which names it; they are ranked.
- **A player leaving with an accomplice** may hide or undo their last contact in a closed room: the author of the wrong envelope is named.

What may go wrong for honest players:

- **A player given a wrong key** proves it at the end: the author is named. The player itself is left out when what the others saw it
  do afterwards, on its way meanwhile, differs from what its page did, and the match ends before its device is confirmed.
- **A player gone before the end** can not give its proofs: it may be left out, never named for it.
- **The effect of a forged device stays**: a healthy player infected by a state someone forged is ranked infected.
- **Too few players left**, less than T at the end: nobody wins.

And also:

- The page does not check with its own clock that the match is over before it gives its share of the draw: the sequencer timing its blocks
  is watched by every page (see [Block chains and anti-cheat](blockchain-and-anti-cheat.md)).
- A player seals 300 envelopes at most in the closed rooms of a match (`IG_sealed`, the next ones ignored), and is in 40 of them at most:
  more than anyone needs, each page keeping them all.
- The checks of the draw take up to 2 seconds in all on a computer (see [What it costs](mental-poker.md#what-it-costs)). They were not
  measured on a real phone.
- **8 players** leave no seat to a spectator: the room holds 8 participants, the WebRTC mesh of a phone.

## Testing

The specs use a small group (`testing/sra-test-group.ts`): the proofs hold alike, and cost nothing.

- The rules: `classes/rules/*.spec.ts`: every case of a contact, the vaccines of a pair made once, the worlds, the standings of each setting,
  the board, the rooms, the phases, the match played again.
- The draw: `infection-draw.spec.ts`, each fault named, the same draw on every page. The veils, the envelopes, the contacts of a player and
  the check room: next to their class.
- The rooms and the audit: `classes/rooms/closed-room.spec.ts` and `stays.spec.ts`, `classes/ending/*.spec.ts`: envelopes unread, wrong keys,
  false vouches, players gone.
- The session: `infection-session.spec.ts`, a `RoomHub` of 5 players and a spectator: a match to its end, what each page reads, the cheats, a page
  reloaded, a player late or gone.
- The table: `infection-table.component.spec.ts` and the specs of its components, its texts, its clock, its end and its sounds.
- End to end: `e2e/infection-game.e2e.ts`, all `SLOW`: a match with a spectator, two requests at once, a check and a vaccine; a closed room of 3
  players with its talk and a reload, unseen from out of it; a page reloaded, then a player gone. Two of them play on a phone of 360 pixels, and
  nothing moves.
