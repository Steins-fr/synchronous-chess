# Bid Poker session

The **Bid Poker** is a game of the manga *Liar Game*: 4 to 8 players buy their poker hand at auction, lot after lot,
their bids sealed. It is played in a room, peer to peer, without any game server: the lots are public, every player
sees the cards of the others, and only the bids and the discards stay hidden until their phase closes.

A **session** is the state of the games of the room for one participant. Every participant runs its own, and the
sessions stay the same because they apply the same messages, in the same order, delivered by the `bid` block chain of
the room (see [Block chains and anti-cheat](blockchain-and-anti-cheat.md)).

The code lives in `application/frontend/game-app/src/app/modules/bid-poker`.

- [Classes](#classes)
- [Rules](#rules)
- [The deck](#the-deck)
- [Sealed bids and discards](#sealed-bids-and-discards)
- [Life cycle](#life-cycle)
- [Seats](#seats)
- [An auction](#an-auction)
- [A change session](#a-change-session)
- [End of the game](#end-of-the-game)
- [A new game](#a-new-game)
- [The clock of a phase](#the-clock-of-a-phase)
- [Reloading the page](#reloading-the-page)
- [Messages](#messages)
- [Interface](#interface)
- [Limits](#limits)
- [Testing](#testing)

## Classes

| Class | File | Role |
|---|---|---|
| `BID_POKER_RULES` | `classes/rules/bid-poker-rules.ts` | The rules of the manga: the seats, the coins, the lots, the sessions, the fines and prizes, the times |
| `drawCatalogue` | `classes/rules/catalogue.ts` | The lots of the dealing session, cut from the deck shuffled by the seed of the draw |
| `settle` | `classes/rules/standings.ts` | The end of the game: the best hand of each player, the pigs, the places, the prizes, the fines |
| `BidPokerGame` | `classes/rules/bid-poker-game.ts` | The game in signals: the phases, the auctions, the discards, the coins, the bank, the cards held, the events, each lot closed with the table before and after it |
| `PlayedCommitRevealGame` | `modules/commit-reveal/classes/played-commit-reveal-game.ts` | A game of the room (`PlayedBidGame` of `bid-poker-session.ts`), without a setup: its players, the id of its secrets, the draw of its deck, then the game |
| `BidPokerSession` | `classes/game-sessions/bid-poker-session.ts` | The games of the room, built on `CommitRevealSession`: the catalogue drawn, the bids and the discards committed then revealed |
| `CommitRevealSession` | `modules/commit-reveal/classes/commit-reveal-session.ts` | The session of every game committing then revealing its moves, shared by the Bid Poker, the Minority Game, the Contraband, the Garden of Eden and the Fixed Roulette: the draw of the seed, the values the local player seals and their reveals |
| `MatchSession` | `modules/game-table/classes/match-session.ts` | The matches of a room, under `CommitRevealSession`: the messages applied in the order of the chain, the seats, the settings and the players ready, the opening of a match, the claims of a timeout, a new game |
| `phaseClock`, `watchMatch`, `canRematchOf`, `pastResultsOf` | `modules/commit-reveal/helpers` | What the tables of these games share: the clock of a phase in minutes and seconds and the claims of its timeout, the warning before leaving a game in progress, a new game, the games over |
| `heldReveal` | `modules/commit-reveal/helpers` | The result holding the table while it is revealed step by step, then read: what the page told already, the step shown and its timer, a page hidden or asking for no motion. The game gives its steps and their times |
| `FairDraw`, `SeededRandom` | `modules/commit-reveal/classes` | The seed of the deck no player chose alone, and the shuffle every page makes alike from it |
| `SealedCommitments`, `SealedStore`, `commitmentOf` | `modules/commit-reveal/classes` | The commitments of the players, and the values of the local player kept across the reloads of the page |
| `bestHand`, `compareHands` | `modules/playing-cards/helpers/hand-evaluator.helper.ts` | The best 5 cards of a player, and their ranking |
| `TableSeats` | `modules/game-table/classes/table-seats.ts` | The 8 seats of the table: the requests of the participants, the salts, a seat freed |
| `MatchStart`, `MatchSetupComponent`, `startText` | `modules/game-table` | The start shared by every game (see [Settings and start](minority-game-session.md#settings-and-start)): the players ready, without settings |
| `BidTableComponent` | `components/bid-table` | Shows the session, turns the clicks into seats, bids and discards, runs the clock of each phase, holds the table while a lot is revealed |
| `BidSeatComponent`, `BidLotComponent` | `components/bid-seat`, `components/bid-lot` | A seat with the cards, their best hand and the coins of its player; a lot of the catalogue with what became of it |
| `BidEnvelopeComponent`, `CoinStackComponent` | `components/bid-envelope`, `components/coin-stack` | The envelope of a player: missing, sealed, open on its bid, or not counted; the gold coins, decorative |
| `auctionReveal`, `AUCTION_REVEAL` | `helpers/auction-reveal.ts` | The game as the table shows it while a lot is revealed: the envelopes opened, the hammer, the table before then after the lot; its times |
| `handHelp` | `helpers/hand-help.ts` | What cards make: their best hand, or the cards missing for one |
| `eventText`, `lastLotText` | `helpers/bid-texts.helper.ts` | The lines of the history; the lot closed last, in short |
| `tableSounds` | `helpers/table-sound.helper.ts` | The sounds of a change of the table |
| `CardTilesComponent` | `modules/playing-cards/components/card-tiles` | Cards as small tiles, their rank and their suit, the best hand outlined |
| `StakeFieldComponent` | `modules/form/stake-field` | The bid typed |

## Rules

- 4 to 8 players take the seats, and the game starts once every one of them is ready. Each player gets 300 coins, and
  owes 100 at the end.
- **The dealing session.** The 52 cards, no joker, are shuffled and cut into 9 or 10 lots of 5 or 6 cards, the
  catalogue. Each lot is auctioned in turn: every player bids at the same time, sealed, 0 for no bid. The highest bid
  wins the lot; on a tie, the first bid committed in the chain wins. The coins go to the bank; a lot nobody bids on
  leaves the game. A player may win several lots.
- **5 change sessions.** Each player may discard cards, sealed too. The cards a player discards make one lot, in the
  order of its discards; the lots are auctioned in the order of the seats of their sellers, their letters starting at
  A again. The coins go to the seller, who does not bid on its own lot; a lot nobody bids on goes back to it. A player
  without a card has nothing to discard, but still bids on the lots of the others: the game goes on for it, even when a
  single player holds every card, the others never bidding in the dealing session.
- **The end.** The hand of a player is its best 5 cards, ranked as in poker, the high card included; fewer than 5 cards
  is no hand. The **pigs** are the last place: every player without a hand, and every player who withheld a sealed
  value; without any, the players of the worst hand. There is always one pig at least. Each pig pays 150 coins; the 1st,
  2nd and 3rd of the others win 100, 40 and 10 coins multiplied by the number of pigs. Equal hands share the prizes of
  the places they cover, in whole coins: the rest, and a place without a player, go to the bank. All hands equal: every
  player is a pig. The balance of a player is its coins, minus its debt and its fine, plus its prize: the players and the
  bank together keep every coin: at the end, the bank gets the debts and the fines no prize paid.

## The deck

No player shuffles alone (`FairDraw`):

1. The game starts once every seated player is ready (`BP_ready`), 4 at least, without any setting to pick: see
   [Settings and start](minority-game-session.md#settings-and-start), shared by every game. The players of the game are
   then final, in the order of their seats.
2. Each player commits to a random part (`BP_draw`): the SHA-256 of the context of the draw, its index and its part. The
   context is the id of the game, made of the salts of the players (drawn when each took its seat), the index of the
   game in the room and its attempt: no commitment of another game, nor of another room of the same name, counts here.
3. Once every player committed, each one reveals its part. A part not matching its commitment is reported
   (`invalidReveal`) and not kept.
4. The seed is the SHA-256 of the parts in the order of the seats. Every page shuffles the deck from it
   (`SeededRandom`), draws one way to cut 52 cards into lots of 5 and 6 (8 × 5 + 2 × 6, or 2 × 5 + 7 × 6), shuffles the
   order of the sizes, and cuts the deck: the same catalogue on every page.

## Sealed bids and discards

A bid is the commitment `SHA-256(id:bid:index:session:lot:amount:salt)`, sent with `BP_commit`; the discards the
commitment `SHA-256(id:discard:index:session:discard:[cards]:salt)`, sent with `BP_commit` without a lot. The value and the salt
are kept in the tab (`SealedStore`, kind `bids`) before the commitment is sent, by commitment, until revealed, refused or
withheld, or until the chain refuses its commitment (too late, or a second one); the game over, or a new game started,
the page clears its seals, a commitment lost on its way included. The commitment names the lot and the session the value
was sealed for, fixed before the hash: a timeout applied meanwhile does not move it to the next one. Once every player
the phase waits for committed, or its time is over, each page reveals the value of its player (`BP_reveal`, `BP_discard`).

- No participant, the sequencer included, reads a value before its phase closes: the commitment hides it.
- The first commitment of a player for a round counts (`SealedCommitments`), and the order of the commitments in the
  chain decides a tie, the same for every participant.
- A reveal not matching its commitment, or not of the form a page sends, is reported (`invalidReveal`) and counts as
  none. A bid above the coins of its player, a seller bidding on its own lot, or a card discarded that its player does
  not hold, is reported (`illegalMove`) and counts as none.
- **A value withheld.** The reveals come one after the other in the chain: the last bidder reads the bids of the others
  before revealing its own. A player who sealed a value and does not reveal it in time, or reveals another one, could
  take its bid back that way: its value counts as none, and the player is a **pig** at the end, whatever its cards.

## Life cycle

```mermaid
flowchart LR
    Seats -->|every player ready| Draw["Draw of the deck"] --> Dealing["Dealing session: an auction per lot"]
    Dealing --> Change["Change session: discards, then an auction per lot"]
    Change -->|5 times| Change
    Change --> Over["End: standings"] -->|Play again| Seats
    Draw -->|time over| Seats
```

Each auction is a bidding phase (`BIDDING`), then a reveal phase (`REVEALING`); each change session a discarding phase
(`DISCARDING`), then a reveal phase (`DISCLOSING`), then the auctions of its lots. A phase closes as soon as every
player it waits for acted.

## Seats

The table has 8 seats (`TableSeats`). A participant takes a free seat with `Sit here`, leaves it with `Leave`, while the
seats are open: before the game starts, and once it is over. Another seated player, or the host, frees the seat of a
player away (`Free the seat`, `BP_unseat`). The table shows every seat while they are open, the ones taken only during a
game, the one of the local player at the bottom, a spectator seeing it from the first free seat.

## An auction

The status tells the lot and the players the phase waits for. A bidder types its bid, or raises it by `+1`, `+5`, `+10` or
`All` its coins, and clicks `Bid`, or `No bid`; its page seals it, its seat shows `Sealed` to every page, never the amount. Once every bidder committed, the pages reveal the
bids, the lot goes to its winner, the catalogue tells it (`To bob for 12 coins`, `Unsold: out of the game`), and the
history of the room tells the bids revealed.

The session sells the lot at once, and may go on to the next session, or to the end of the game, with it; each page then
**holds its table** while it reveals the lot, a matter of display only:

| Time, for n bids | What shows |
|---|---|
| 0 to 0.5 s | The envelopes, all sealed |
| then 0.3 s each | The envelopes open: the ones without a bid or not counted together, then the bids from the lowest |
| with the last one | The hammer: the lot stamped `Sold`, its coins flying to the bank or to its seller, its cards to its winner; the coins, the cards, the catalogue, the last lot and the history tell it |
| 1.3 s more | The lot sold is read, then the next one, the discards or the end of the game shows |

A lone bid holds the table 1.8 seconds, 2.1 with players not bidding, 4 bids 2.7 seconds, 8 bids 3.9 seconds.

- Equal highest bids: the first one made, the winner, opens last, and the last lot tells it (`Lot A: alice wins for 10
  coins, the first of 2 equal bids`).
- A lot unsold opens every envelope at once, stamped `Unsold`, for 1 second.
- Until the hammer, nothing tells the outcome: neither the seats, the bank, the history, the sounds, nor the session.
  `ClosedLot` keeps the table before and after each lot: the last lot of a session clears the lots, the last one of the
  game collects the debts.
- The forms, the clock, the status, the seats to take and the end of the game wait for the lot to be read. The clocks are
  not paused: the reveal takes 3.9 seconds at most of the 30 of the next lot.
- A page asking for no motion shows the bids and the lot sold at once, the time to read them kept. A hidden page holds
  nothing, one hidden meanwhile lets go; a page catching up with the history of the room reveals nothing of it. Several
  lots closed at once, the last one is revealed.
- The discards revealed hold nothing: their lots show at once.

## A change session

The players pick the cards to discard in their hand, in their order, then click `Discard 2 cards`, or `Keep my cards`.
Once every player committed, the pages reveal the discards: each player's discards make a lot, auctioned the same way,
the coins going to its seller. A session without any discard goes on to the next one.

A player without a card discards nothing: the session does not wait for it, its status tells it so (`You hold no card,
nothing to discard: waiting for the discards of alice.`), and its seat shows `No card` to every page. A player lacking
cards for a hand reads what it may still do under its cards (`#hand-note`), from the first change session to the end:
buy the discards of the others, else end as a pig (`You hold no card: buy 5 …`, `3 cards are missing for a hand: …`).

## End of the game

After the 5th change session, every page settles the game: the place of the local player on the cloth (`#result`: green with a
prize, red for a pig, neutral else), a spectator reading who won; the standings under the cloth (place or `Pig`, the kind of
hand and its 5 cards, the coins at the end), the place of each player on its seat. The best 5
cards of a player holding more are outlined on its seat, on the cloth for the local player.

## A new game

Once the game is over, a seated player clicks `Play again`: the game joins the former games of the room (in the history,
`Game 1: bob first, 2 pigs: alice, dave`, or `Game 1: No winner, 4 pigs: …` when every player is a pig), the seats stay
open, and the players get ready for the next one. The new game has its own commitments and its own seals.

## The clock of a phase

Each phase has its time, from when the page sees it (`phaseClock`, shown in minutes and seconds): 20 seconds for each
step of the draw, 90 seconds for the first lot (60 to read the catalogue, 30 to bid), 30 for the other lots, 15 to
reveal, 45 to discard. A player away gives the phase 15 seconds more, once. Once the time is over, the page of a player
claims it (`BP_timeout`, with the step its clock ran for, a late tick of the clock of a phase closed claiming nothing):
the first claim in the chain counts, a claim naming a step past is void.

- A claim coming before the time of the phase, on the time of the chain (the time of its block minus the time of the
  block opening the phase, 2 seconds of slack), is void: a page can not close a phase early to win a lot. Its page waits
  again for 5 seconds, then claims again.
- The players late, the local player included, bid or discard nothing, and are **absent**: the game no longer waits for
  them, until they commit again. A lot or discards opening with every player they would wait for absent wait for every
  player again: the game does not play its phases out at once, every lot unsold. A player who sealed a value and did not reveal it withheld it.
- The draw timing out frees the seats of its late players and opens the seats again: the game starts again (a new
  attempt, with its own commitments) once every seated player is ready again, 4 at least.

## Reloading the page

The chain replays the whole game to a reloaded page, its cards and its coins included. The values the player sealed come
back from the session storage of the tab (key `synchronous-chess:sealed-bids:<room>:<player>`, by commitment): its bid
shows sealed again, and its page reveals it. The random part of the draw comes back too (kind `draws`, by the context of
the draw, until the deck is drawn or the draw times out): a page reloaded before its commitment came back commits to the
same part again. Without session storage, a value sealed is lost: its player withholds it.

## Messages

| Type | Payload | Sent by | When |
|---|---|---|---|
| `BP_seat` | `{ seat, salt }` / `{ seat: null }` | a participant | the seats open |
| `BP_unseat` | `{ seat, name }` | another seated player, the host | a player away, the seats open |
| `BP_ready` | `{ ready, revision }` | a seated player | ready, or withdrawing, before the game |
| `BP_draw` | `{ game, attempt, commitment }`, then `{ game, attempt, part }` | each player, by its page | the draw |
| `BP_commit` | `{ game, attempt, session, lot, commitment }` (`lot` null for the discards) | a player | a bid, discards |
| `BP_reveal` | `{ game, attempt, session, lot, amount, salt }` | each bidder, by its page | the bidding closed |
| `BP_discard` | `{ game, attempt, session, cards, salt }` | each player, by its page | the discarding closed |
| `BP_timeout` | `{ game, attempt, step }` | a player, by its page | the time of the phase over |
| `BP_rematch` | `{ game }` | a seated player | the game over |

## Interface

- The session (`#session`) and the coins of the bank (`#bank`); the status line (`<output>`, the `status` role) with the
  clock of the phase as a ring (`#bid-clock`), the only one of the table; the lots of the session at a glance (`#lots`,
  decorative: their letters, with their buyer and price on a wide table).
- The cloth (`#cloth`), once the game started: the lot auctioned (`#auction`), or the change session, or the result of the
  local player (`#result`); the envelopes of the players who may bid, or discard (`#bids`); the actions of the local
  player (`#actions`); its cards (`#my-hand`), the ones to discard picked there; the lot closed last (`#last-lot`, read
  aloud with the hammer). A spectator has neither actions nor cards.
- The help to bid, for the local player: the best hand of its cards (`Your hand: One pair`, or `3 cards missing`), and the
  one they would make with the lot (`#with-lot`, `With this lot: Full house`, marked when better), until the hammer. The
  seat of each other player tells its best hand too. No advice on the price.
- Before the game, `Ready` and the count of the players ready (`#setup`).
- Under the cloth, the standings of the game over (`#standings`), the catalogue of the session (`#catalogue`) and the seats
  (`#seat-0` to `#seat-7`), the one of the local player at the bottom, full width, without its cards. The seats left free
  show before the game and once it is over only.
- The cards of the lots and of the other players are tiles, the cards on the cloth full ones: a page of 10 lots and 8 seats
  stays short.
- The status, the cloth, the actions and the catalogue keep their tallest height (`SteadyHeightDirective`), each part of
  the cloth its place, and a lot the line of its outcome: the page does not jump.
- The layout follows the width of the table (container queries), not of the window: the chat open beside it narrows it.
- The sounds: a seat taken, the deck shuffled into the catalogue, the envelopes opened, the hammer then the coins of a lot sold, the cards of a lot
  discarded, and the end of the game (won, lost as a pig, or ended without a prize). A page reloaded hears the changes
  from its first live message only.

## Limits

- **The sequencer and a tie.** The sequencer can not read the bids, but it may hold the commitment of another player for
  less than the 10 seconds of the watch of the censorship, so that its own comes first on a tie it can not foresee.
- **A value withheld** makes its player a pig: a player whose tab lost its storage, or closed for good during a reveal,
  is one too.
- **The draw.** The last player to reveal its part reads the seed first: by withholding its part, it times the draw
  out and starts it again. It learns nothing of the bids, and every lot is public anyway.
- **A player never ready** blocks the start (see the [limits of the start](minority-game-session.md#limits)).
- **8 players** leave no seat to a spectator: the room holds 8 participants, the WebRTC mesh of a phone.
- A reloaded page starts the clock of the phase again.

## Testing

- The rules: `classes/rules/*.spec.ts`: the catalogue pinned for a seed, the auctions (highest bid, tie to the first
  committed, coins to the bank or to the seller, a lot unsold, a seller bidding its own lot, a bid above the coins, a
  discard of a card not held), the change sessions, the absent players, the values withheld, the standings (pigs,
  shares, rounding, every hand equal).
- The draw and the shuffle: `fair-draw.spec.ts`, `seeded-random.spec.ts` of `modules/commit-reveal`.
- The session: `bid-poker-session.spec.ts`, a `RoomHub` of 4 players and a spectator, lighter rules (3 lots of 5 cards,
  1 change session): the players ready, the draw, the auctions, the cheats, the timeouts (an early claim void, a bid
  sealed as the bidding closes naming its lot, the draw timing out), a reload keeping a sealed bid, the seals leaving
  the tab (revealed, refused, withheld, refused by the chain, the game over, a new game), a new game.
- The table: `bid-table.component.spec.ts`, the clock on fake timers (`setInterval` and `performance` only), a player
  without a card or lacking cards for a hand, each step of a lot revealed (its timer run by the specs), a page hidden or
  without motion; the seat, the lot, the envelope, the coins, the hands, the texts and the sounds have their own specs.
- End to end: `e2e/bid-poker.e2e.ts`, a game to its end watched by a spectator with the chat and a new game, a tie by the
  order of the chain with the page keeping its place, on a phone too, the envelopes opened then the hammer, a lot nobody bids on, a single player holding every card the others
  buying its discards, a player reloading the page during an auction. The two scenarios playing the whole
  catalogue are `SLOW` (about 25 seconds each), their pages asking for no motion.
