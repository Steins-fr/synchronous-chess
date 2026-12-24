# Minority Game session

The **Minority Game** is a game of the manga *Liar Game*: 3 to 8 players answer a question by yes or no, their votes
sealed, and the majority loses. It is played in a room, peer to peer, without any game server: no participant reads a
vote before every player voted. It has two variants: the **elimination** of the manga, the majority eliminated down to
the last 1 or 2 players, and a **score** variant of 10 rounds, nobody eliminated, the minority scoring.

A **session** is the state of the games of the room for one participant. Every participant runs its own, and the
sessions stay the same because they apply the same messages, in the same order, delivered by the `minority` block chain
of the room (see [Block chains and anti-cheat](blockchain-and-anti-cheat.md)).

The code lives in `application/frontend/game-app/src/app/modules/minority-game`.

- [Classes](#classes)
- [Rules](#rules)
- [Settings and start](#settings-and-start)
- [The draw and the askers](#the-draw-and-the-askers)
- [A question](#a-question)
- [Sealed votes](#sealed-votes)
- [Life cycle](#life-cycle)
- [Seats](#seats)
- [The count](#the-count)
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
| `MINORITY_RULES` | `classes/rules/minority-rules.ts` | The rules: the seats, the times, the times of a vote offered, the rounds, the stakes; the variants and the votes |
| `isQuestionText` | `classes/rules/question.ts` | A question of the form the application sends: not blank, 120 characters at most, without link nor e-mail address |
| `drawAsker` | `classes/rules/asker.ts` | The asker of a question, drawn from the seed of the game |
| `settleElimination`, `settleScore` | `classes/rules/standings.ts` | The end of the game: the winners, the places, the points or the stakes won |
| `MinorityGameState` | `classes/rules/minority-game-state.ts` | The game in signals: the phases, the asker, the votes, the eliminations, the scores, the absent players and the gone ones, the events |
| `PlayedCommitRevealGame` | `modules/commit-reveal/classes/played-commit-reveal-game.ts` | A game of the room (`PlayedMinorityGame` of `minority-session.ts`): its players, its setup, the id of its secrets, the draw of its seed, then the game |
| `MinoritySession` | `classes/game-sessions/minority-session.ts` | The games of the room, built on `CommitRevealSession`: the setup, the askers, the questions, the votes committed then revealed |
| `CommitRevealSession` | `modules/commit-reveal/classes/commit-reveal-session.ts` | The session of every game committing then revealing its moves, shared by the Bid Poker, the Minority Game, the Contraband, the Garden of Eden and the Fixed Roulette: the draw of the seed, the values the local player seals and their reveals |
| `MatchSession` | `modules/game-table/classes/match-session.ts` | The matches of a room, under `CommitRevealSession`: the messages applied in the order of the chain, the seats, the settings and the players ready, the opening of a match, the claims of a timeout, a new game |
| `phaseClock`, `watchMatch`, `canRematchOf`, `pastResultsOf` | `modules/commit-reveal/helpers` | What the tables of these games share: the clock of a phase in minutes and seconds and the claims of its timeout, the warning before leaving a game in progress, a new game, the games over |
| `heldReveal` | `modules/commit-reveal/helpers` | The result holding the table while it is revealed step by step, then read: what the page told already, the step shown and its timer, a page hidden or asking for no motion. The game gives its steps and their times |
| `FairDraw`, `SeededRandom` | `modules/commit-reveal/classes` | The seed no player chose alone, and the draws every page makes alike from it |
| `SealedCommitments`, `SealedStore`, `commitmentOf` | `modules/commit-reveal/classes` | The commitments of the players, and the vote of the local player kept across the reloads of the page |
| `TableSeats` | `modules/game-table/classes/table-seats.ts` | The 8 seats of the table: the requests of the participants, the salts, a seat freed |
| `MatchStart`, `MatchSetupComponent`, `startText` | `modules/game-table` | The start shared by every game (see [Settings and start](#settings-and-start)): the settings of the first player seated, the players ready, the last one starting the match; its band under the table, with `Ready`; the status before a match |
| `MinorityTableComponent` | `components/minority-table` | Shows the session, turns the clicks into seats, a setup, a question and votes, runs the clock of each phase, holds the table while the votes are revealed |
| `MinorityUrnComponent` | `components/minority-urn` | The urn between the camps, decorative: a slip per vote sealed, its lid open while the votes are revealed |
| `MinoritySeatComponent` | `components/minority-seat` | A seat: its player, the asker, its state (its vote sealed, late, eliminated, its place at the end), its points and the last ones it scored |
| `voteTally`, `VOTE_REVEAL` | `helpers/vote-reveal.ts` | The count of the votes revealed: the ballots out of the urn, then the verdict; its times |
| `ChoiceFieldComponent` | `modules/form/choice-field` | The variant and the time of a vote, picked as toggle buttons |

## Rules

- 3 to 8 players take the seats. The first one seated picks the **variant** and the **time of a vote**: 30 seconds, 1, 2
  or 5 minutes. The game starts once every seated player is ready.
- **A question.** A player drawn asks a question answered by yes or no, in free text. Then every player still in votes
  yes or no at the same time, sealed. Nobody has to answer honestly: the chat is there to agree, or to betray. The side
  with the fewest votes is the minority.
- **The elimination variant** (the manga). The majority is eliminated; a tie, or a unanimous vote, eliminates nobody
  and another player asks a new question, with no limit on the ties in a row. A player who does not vote in time is
  eliminated, as is a player who withholds its vote. The game is over once 1 or 2 players are left: they win. When no
  vote counts at all, every player left is eliminated, and nobody wins. Each player brings 100 million: the winners
  share the stakes of every player.
- **The score variant.** Nobody is eliminated: the game lasts 10 questions, its rounds. Each player of the minority
  scores the number of votes of the majority (7 yes against 3 no: each no scores 7). A tie, a unanimous vote or no vote
  counted scores nothing, the round counting all the same. A player who does not vote in time scores nothing for the
  round; a player who withholds its vote loses as many points as players but one, the most a round gives. After the 10
  rounds, the highest total wins, equal totals sharing the place. The score variant has no stakes.
- An eliminated player becomes a spectator: it follows the game and the chat, no longer votes, and leaves the page
  without being asked to confirm.

## Settings and start

Every game played in a room starts the same way, through `MatchStart` (`modules/game-table/classes/match-start.ts`),
beside its seats: the players agree on the settings, and the match starts once all of them are ready.

```mermaid
flowchart LR
    Seated["A player seated"] --> Settings["The first one picks the settings"] --> Ready["Each player clicks Ready"]
    Ready -->|"a setting changed, a seat left"| Settings
    Ready -->|"the last ready, enough players"| Start["The match starts on every page"]
```

- **The settings.** The first player seated, in the order of arrival, picks them (`MG_setup`, every setting in each
  message); the others see them live, disabled. Once it leaves its seat, the next one in the order of arrival picks,
  from the settings as they are; changing seat keeps its rank. Settings of another player are ignored, sent before a
  seat was freed for one; settings the rules do not offer are reported (`invalidMessage`), whoever sends them.
- **Ready.** Each seated player clicks `Ready` (`MG_ready`), a second click withdraws, the one of a double click ignored.
  The match starts as each page applies the last ready of the chain, every seated player ready and enough of them
  seated: no message starts it, so no page can forge the start. The players and the settings are then final, in the
  order of the seats.
- **A ready withdrawn.** A setting changed, or a player leaving or changing seat, withdraws every ready: they told of
  another match. A player arriving withdraws none, having to be ready itself. Each ready carries a `revision`, the
  number of these changes its page saw, the matches started counting too: a ready crossing one of them on the chain is
  void, never reported.
- **A player away.** While a seated player is away, nobody tells itself ready, one ready may only withdraw: the status
  invites to wait for it, or to free its seat.
- **Before a match only.** The settings and the ready count before a match, never on a match over: `Play again` clears
  the table first. The settings outlive the match: the next one starts from them.

`MatchSetupComponent` (`app-match-setup`, `#setup`) shows it to every participant, spectators included: the settings,
the button `#ready` of a seated player, and `#ready-count` (`Ready: 1/3`). The seat of a player ready wears the badge
`Ready`. `startText()` gives the status, once enough players are seated (until then, each game tells the seats it
misses):

| Status | Shown to |
|---|---|
| `Pick the settings, then click Ready.` | the first player seated, until it is ready |
| `bob picks the settings: click Ready if they suit you.` | the other players, until they are ready |
| `Click Ready when you want to start.` | every player of a game without settings, until it is ready |
| `Waiting for alice, bob to be ready.` | a player ready, a spectator |
| `Waiting for bob to come back, or for the seat to be freed.` | everyone, a seated player away |

In the Minority Game, the settings are the variant (`Elimination` by default) and the time of a vote (1 minute by
default), and 3 players at least start the game.

## The draw and the askers

1. The game starts with the last ready (see [Settings and start](#settings-and-start)): its players and its setup are
   final.
2. The players draw a seed (`FairDraw`), as for the deck of the Bid Poker: each one commits to a random part, then
   reveals it once every player committed (`MG_draw`); the seed is the SHA-256 of the parts in the order of the seats.
   The context of the draw is the id of the game, made of the salts of the players, the index of the game in the room
   and its attempt.
3. The asker of each question is drawn from the seed (`SeededRandom`, labelled `seed:asker:round:ask`), among the
   players still in and not absent, never the asker of the question before while another player may ask; every player
   still in when all are absent. The session draws it right after the message that opened the question, before the
   next one applies: every page, a page catching up included, draws the same asker.

## A question

The asker types its question and clicks `Ask` (`MG_question`). The form and every page refuse a question blank, longer
than 120 characters, or holding a link or an e-mail address, as the chat does: one sent around the form is reported
(`invalidMessage`), and the asker stays awaited. A question of another player than the asker is reported (`illegalMove`).
The question shows its offensive words masked while the setting of the chat hides them. An asker who does not ask in 60
seconds is absent, and another player is drawn for the same question (`ask` + 1): it uses up no round. An asker late
once every player still in was absent leaves nobody to ask: the question counts no vote, so the game always ends,
every player left eliminated, or the round used up in the score variant.

## Sealed votes

A vote is the commitment `SHA-256(id:vote:index:round:ask:vote:salt)`, sent with `MG_commit`. The vote and the salt are
kept in the tab (`SealedStore`, kind `votes`) before the commitment is sent, by commitment, until revealed, or until the
chain refuses its commitment (too late, or a second one); the game over, the page clears its seals, a commitment lost
on its way included. Once every player the vote
waits for committed, or its time is over, each page reveals the vote of its player (`MG_reveal`).

- No participant, the sequencer included, reads a vote before the vote closes: the commitment hides it.
- The first commitment of a player for a question counts (`SealedCommitments`).
- A reveal not matching its commitment is reported (`invalidReveal`); a vote neither yes nor no matching its commitment
  is reported (`illegalMove`); a commitment of an eliminated player is reported (`illegalMove`). The vote counts as
  withheld.
- **A vote withheld.** The reveals come one after the other in the chain: the last player to reveal reads the votes of
  the others first. Withholding its vote would let it change the count, a tie for one: a vote withheld, not revealed in
  time or revealed otherwise than sealed, eliminates its player, or loses it the most a round gives.

## Life cycle

```mermaid
flowchart LR
    Seats -->|every player ready| Draw["Draw of the seed"] --> Asking["A question: the asker drawn asks"]
    Asking --> Voting["The votes, sealed"] --> Revealing["The reveals"] --> Count
    Asking -->|asker late| Asking
    Count -->|next question| Asking
    Count --> Over["End: standings"] -->|Play again| Seats
    Draw -->|time over| Seats
```

A question is an asking phase (`ASKING`), a vote (`VOTING`), then a reveal phase (`REVEALING`); a vote nobody committed
to is counted at once. A phase closes as soon as every player it waits for acted.

## Seats

The table has 8 seats (`TableSeats`). A participant takes a free seat with `Sit here`, leaves it with `Leave`, while the
seats are open: before the game starts, and once it is over. Another seated player, or the host, frees the seat of a
player away (`Free the seat`, `MG_unseat`). The table shows the seat of the local player at the bottom, a spectator
seeing it from the first free seat. The free seats show while they may be taken only: before the game, and once it is
over.

## The count

Once every vote is revealed, or withheld, every page counts the votes revealed: `MINORITY` (one side has fewer votes),
`TIE`, `UNANIMOUS`, or `NO_VOTE`. The history of the room tells each question (`Question 1, asked by bob: “…”`), the
votes missed (`dave: no vote in time`; in the score variant, once until its player acts again), and the count, the eliminated players or the points of each one (`Question 1:
3 yes, 1 no. Eliminated: alice, bob, carol`, `Round 2: 3 yes, 1 no. Points: dave +3`).

The session counts at once; each page then **holds its table** while it reveals the votes, a matter of display only:

| Time, for n votes | What shows |
|---|---|
| 0 to 0.6 s | The urn opens, both camps empty |
| then 0.3 s each | A ballot leaves the urn for its camp, in the order of the seats |
| 0.6 + 0.3 × n s | The verdict: the majority and the minority, the last count, the players eliminated, the points, the history |
| 1.5 s more | The verdict is read, then the next question or the end of the game shows |

- Until the verdict, nothing tells the outcome: neither the seats, the history, the players left in, nor the end of
  the game. A tie and a unanimous vote mark no camp.
- The forms, the clock and the status of the next question wait for the verdict to be read. The clocks are not paused: the
  asker of the next question loses 4.5 seconds of its 60 at most.
- A count without any vote holds nothing. A page asking for no motion shows the ballots and the verdict at once, the
  time to read them kept. A hidden page holds nothing, one hidden meanwhile lets go; a page catching up with the history
  of the room reveals nothing of it. Several counts told at once, the last one is revealed.
- The ballots stay in their camps until the next vote opens.

## End of the game

The elimination variant ends once 1 or 2 players are left, or none when no vote counted; the score variant after its
10 rounds. Every page settles the game: the winners (`Winner: dave`, or `No winner: every player left was eliminated`),
then the standings by place: the question that eliminated each player, the later the better, the players of one count
sharing a place, and the millions won or lost; or the points of each player.

## A new game

Once the game is over, a seated player, an eliminated one included, clicks `Play again`: the game joins the former games
of the room (in the history, `Game 1: Winner: dave`, `Game 1: First place, 3 points: dave`, `Game 1: No winner`), the
seats stay open, and the settings and `Ready` come back, the settings kept (see
[Settings and start](#settings-and-start)). The new game has its own commitments and its own seals.

## The clock of a phase

Each phase has its time, from when the page sees it (`phaseClock`, shown in minutes and seconds): 20 seconds for each
step of the draw, 60 seconds to ask, the time picked for a vote, 15 seconds to reveal. A player away gives the phase 15
seconds more, once. Once the time is over, the page of a player of the game, an eliminated one included, claims it
(`MG_timeout`, with the step its clock ran for): the first claim in the chain counts, a claim naming a step past is void.

- A claim coming before the time of the phase, on the time of the chain (2 seconds of slack), is void: a page can not
  close a vote early. Its page waits again for 5 seconds, then claims again.
- The players late are **absent**: not drawn to ask until they act again. Every vote waits for every player still in,
  absent ones too: a player back always gets the time to vote, and a player gone makes each vote last its time. In the
  score variant, a player away who missed the vote before gives it no more time (`gone`, until it acts again): the 15
  seconds go to the other players away only.
- The draw timing out frees the seats of its late players and opens the seats again: the players left get ready again.

## Reloading the page

The chain replays the whole game to a reloaded page, the askers drawn again from the seed. The vote the player sealed
comes back from the session storage of the tab (key `synchronous-chess:sealed-votes:<room>:<player>`, by commitment):
it shows sealed again, and its page reveals it. The random part of the draw comes back too (kind `draws`). Without
session storage, a vote sealed is lost: its player withholds it.

## Messages

| Type | Payload | Sent by | When |
|---|---|---|---|
| `MG_seat` | `{ seat, salt }` / `{ seat: null }` | a participant | the seats open |
| `MG_unseat` | `{ seat, name }` | another seated player, the host | a player away, the seats open |
| `MG_setup` | `{ variant, voteTime }` | the first player seated | a setting picked, before the game |
| `MG_ready` | `{ ready, revision }` | a seated player | ready, or withdrawing, before the game |
| `MG_draw` | `{ game, attempt, commitment }`, then `{ game, attempt, part }` | each player, by its page | the draw |
| `MG_question` | `{ game, attempt, round, ask, text }` | the asker | its question |
| `MG_commit` | `{ game, attempt, round, ask, commitment }` | a player still in | its vote |
| `MG_reveal` | `{ game, attempt, round, ask, vote, salt }` | each voter, by its page | the vote closed |
| `MG_timeout` | `{ game, attempt, step }` | a player, by its page | the time of the phase over |
| `MG_rematch` | `{ game }` | a seated player | the game over |

## Interface

- What the game is at (`#round`, `#variant`, `#stakes` in the elimination variant); the status line (`<output>`, the
  `status` role) with the clock of the phase as a ring (`#vote-clock`), the only one of the table.
- The cloth (`#cloth`): the question (`#question`: its title, `#question-text`), the camps (`#camps`: `#camp-yes` and
  `#camp-no`, their ballots and their count, the urn between them with the votes sealed, `#urn-count`), the last count
  (`#last-vote`, read aloud with the verdict), `#winners`, green for a winner and a spectator, red for a loser,
  neutral for a spectator when nobody won, then the
  actions of the local player (`#actions`: the question form, the ballots, its vote sealed, `Play again`). On a narrow
  table, the actions come right under the question, over the urn: a phone reaches them without scrolling, 8 players at
  the table.
- A vote takes two clicks: `Yes` or `No` picks a ballot (`aria-pressed`), changed at will, then `Vote` seals it. A
  ballot picked but not sealed when the time is over is no vote.
- `Yes` is blue and `No` orange (`--app-vote-yes`, `--app-vote-no`), told apart with any color vision, each camp and
  each ballot to cast holding its word too.
- Under the cloth, the setup of the next game (`#setup`: the variant and the time to vote as radio buttons, then `Ready`
  and the count of the players ready), the standings of the game over (`#standings`) and the seats (`#seat-0` to
  `#seat-7`).
- The layout follows the width of the table (container queries), not of the window: the chat open beside it narrows it.
- Each part of the cloth keeps the place of its usual tallest content from the start, a camp the place of every ballot, and
  the status and the cloth their tallest height (`SteadyHeightDirective`): the page does not jump while the game is
  played.
- The sounds: a seat taken, a question asked, a card turned for each ballot leaving the urn, the local player eliminated
  with the verdict, and the end of the game (won or lost) once it was read, the only one a player eliminated by the last
  question hears. A page reloaded hears the changes from its first live message only.

## Limits

- **The last reveal.** The last player to reveal reads the other votes first, and may withhold its own to change the
  count. In the score variant it always loses by it, the most a round gives. In the elimination variant, a player of
  the majority side is eliminated anyway: withholding costs it nothing more, and may save the others of its side, a
  tie, or even reverse the count. Players agreeing together may sacrifice one of them that way.
- **The askers can be foreseen.** Every asker is drawn from the seed: once the seed is known, the askers of every
  question are. The last player to reveal its part of the draw reads the seed first, and may withhold its part to time
  the draw out.
- **The sequencer** can not read the votes, but it may hold a commitment of another player for less than the 10 seconds
  of the watch of the censorship, late in a vote.
- **A long vote.** The clock of a page starts again when it is reloaded, and a frozen page (a phone in the background)
  claims nothing: fine for minutes, not for the hours of the manga.
- **A very long text**, a count with several long names for one, may take a line more than the place kept: what lies
  under it moves by that line.
- **The outcome read early**: the display waits for the ballots, the session does not. A player reading
  the state of its page knows the outcome a few seconds before the others, once every vote is revealed: it changes nothing.
- **A player never ready.** A connected player who never clicks `Ready` blocks its table, whatever the game: the host
  may remove it from the room, its seat then freed as the one of a player away. When it is the host itself, the others
  open another room.
- **8 players** leave no seat to a spectator: the room holds 8 participants, the WebRTC mesh of a phone.

## Testing

- The rules: `classes/rules/*.spec.ts`: the variants (the majority eliminated, a tie and a unanimous vote, a vote missed
  or withheld, no vote counted, 1 or 2 winners; the points of the minority, the penalty of a vote withheld, the rounds),
  the askers drawn (never the one before, every player once all are absent), the questions, the standings.
- The start shared by the games: `match-start.spec.ts` (the order of arrival, the settings, the ready withdrawn, void or
  waiting for a player away) and `match-setup.component.spec.ts` (the button, the count, the statuses), of
  `modules/game-table`.
- The session: `minority-session.spec.ts`, a `RoomHub` of 4 players and a spectator, 2 rounds in the score variant: the
  settings and the players ready, the draw, the questions, the votes, the cheats, the timeouts (an early claim void, an
  eliminated player claiming, the draw timing out), a page joining late drawing the same askers, a reload keeping a
  sealed vote, a new game.
- The table: `minority-table.component.spec.ts`, the asker drawn first in its candidates (`SeededRandom` stubbed), the
  clock on fake timers. The specs of the reveal run its timer step by step: nothing told before the verdict, the last
  question, a new game meanwhile, a page hidden or asking for no motion, several counts at once, the history of the room.
  Others set `VOTE_REVEAL` to no time. The seat, the urn, the choice field, the texts of the history and the sounds have
  their own specs.
- End to end: `e2e/minority-game.e2e.ts`, an elimination game to its end watched by a spectator with the chat and a new
  game, a tie then the longest question with the page keeping its place, on a phone too, the ballots drawn one by one
  before the verdict, a reload keeping a sealed vote; `SLOW`: a player not voting in a vote of 30 seconds, eliminated,
  and a score game of 10 rounds without motion. `e2e/match-start.ts` starts the matches of every game: the settings read
  live by the other players, a ready withdrawn by a setting changed, the match starting with the last ready.
