# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Shared AI configuration

The repository's AI instructions live in `.github/instructions/` so that GitHub Copilot and
Claude Code share a single source of truth. Edit those files, not this one, when a rule applies
to both tools. They are imported below.

@.github/instructions/git-config.instructions.md
@.github/instructions/game-app.instructions.md
@.github/instructions/room-socket-protocol.instructions.md

Note: each imported file has a Copilot `applyTo` glob in its front matter. Claude Code has no
equivalent, so treat `game-app.instructions.md` as applying only to
`application/frontend/game-app/**`, and `room-socket-protocol.instructions.md` only to
`application/shared/room-socket-protocol/**`.

## Repository layout

Mono-repo, no root package.json — each package is installed and run from its own directory.

- `application/frontend/game-app` — Angular 21 app (the main project)
- `application/backend/websocket-api` — AWS Lambda API: a WebSocket API for the connectivity of the rooms, an HTTP API
  for the rest, the list of the rooms (TypeScript, esbuild, PostgreSQL with Drizzle: Aurora Serverless v2 through its
  Data API)
- `application/shared/room-socket-protocol` — the WebSocket message types (requests, responses,
  notifications, error messages) and the paths of the HTTP API, imported by both packages as `@protocol/*`. Plain TypeScript with
  no dependency nor package.json: each package compiles it through its own tsconfig alias
- `application/shared/sonar-eslint-rules` — the ESLint rules of the SonarCloud quality profile
  (`sonar-way.json`), used by the ESLint configs of both packages, and the script generating them
- `infrastructure` — Terraform (AWS): the stages (staging, production), applied by GitHub Actions, and
  `infrastructure/bootstrap`, applied once locally (the GitHub trust, the deploy roles, the boundaries of the lambdas, the
  login of staging)
- `documentation` — resources and diagrams

## Commands

Frontend, from `application/frontend/game-app`:

```bash
npm run serve:local  # dev server, against the local API (see below), as `ng serve`
npm run build        # production build (build:staging for staging)
npm test             # Vitest in watch mode
npm run test:ci      # single run with coverage (what CI runs)
npm run lint         # ESLint (Angular, template, RxJS and stylistic rules)
npm run e2e          # Playwright end-to-end tests of the rooms (see Browser testing), local only
npm run e2e:fast     # the e2e scenarios but the slow ones (11 minutes), e2e:slow for these only (25 minutes)
```

Run some specs: `npx ng test --watch=false --include='src/app/path/to/**/*.spec.ts'`. A plain
`npx vitest run <file>` only works for the specs without a component: it does not compile the
templates, nor type-check the specs as `ng test` does.

Backend, from `application/backend/websocket-api`:

```bash
npm run serve:local  # the API on ws:// and http://127.0.0.1:3001, without AWS (local/server.ts, PGlite in memory)
npm run build        # esbuild bundle
npm run lint         # ESLint, then the shared protocol (lint:protocol)
npm run typecheck    # tsc, the API then the shared protocol (esbuild does not check types)
npm test             # Vitest in watch mode
npm run test:ci      # single run with coverage, 100% required (vitest.config.ts)
npm run db:generate  # the migration of a change of shared/database/schema.ts, to commit with it (drizzle/)
npm run db:check     # fails on a schema without its migration (CI)
npm run smoke:data-api -- <stage>  # the statements of the repositories on the Aurora cluster of a stage (AWS_PROFILE)
```

The API specs sit next to their file and run on PGlite, PostgreSQL in memory with the migrations of `drizzle/`:
`useTestDatabase()` of `testing/database.ts` gives each spec file its database, emptied before each test.
`mockAws()` of `testing/api-mocks.ts` (alias `@testing/*`) adds it to the mock of API Gateway
(`aws-sdk-client-mock`), with the room fixtures, `storeRoom()` / `readRoom()` and a reader of the packets posted
to the connections. The specs assert the rows, never the SQL. `aws-sdk-client-mock` mocks the Data API client in
`shared/database` only. `local/local-api.spec.ts` starts the local API on a free port, with real websocket
clients and HTTP requests, out of the coverage threshold.

## Frontend specifics

- Tests use **Vitest** with jsdom (`vitest.config.ts`, `test-setup.ts`), not Karma/Jasmine.
  Shared test providers are in `src/test-providers.ts`, helpers under `src/testing`.
- Path aliases: `@app/*`, `@environments/*`, `@testing/*`, `@protocol/*` (the shared protocol of the API).
- Code lives under `src/app/{modules,services,pages,helpers,types}`.
- Tailwind v4 is wired through PostCSS (`src/tailwind.css`); global styles in `src/styles.scss`.

## Browser testing

Claude drives the app in a headless Chromium through the Playwright MCP server declared in
`.mcp.json` (`@playwright/mcp`, `--browser chromium --isolated --headless`; without `--browser`
it looks for a branded Google Chrome). The `/chrome` integration is not used: the repo is
developed in WSL, which it does not support.

- One-time setup in WSL: `npx playwright install-deps chromium` for the system libraries (needs
  sudo), then `npx @playwright/mcp@latest install-browser chrome-for-testing` for the browser build
  the MCP expects (a plain `npx playwright install` fetches an older one). Restart the Claude Code
  session so the `mcp__playwright__*` tools load. Rerun the second command if the MCP reports a
  missing browser after an update.
- Start the local API (`npm run serve:local` in `application/backend/websocket-api`) and the game app
  (`npm run serve:local` in `application/frontend/game-app`) in the background, then browse
  `http://localhost:4200`.
- `--isolated` gives each browser context its own storage, so two tabs can play the two peers of a
  match. If their state collides, add a second server (e.g. `playwright2`) for an independent
  browser.
- The MCP writes its snapshots and console logs to `.playwright-mcp/` (git-ignored).
- Save every screenshot to `.playwright-mcp/screenshots/`, named with the local ISO date and time as a
  prefix, with `-` instead of `:` (not allowed in Windows file names):
  `filename: ".playwright-mcp/screenshots/2026-10-03T08-21-56_chat-alice.png"`. Get the prefix
  from `date +%Y-%m-%dT%H-%M-%S` right before taking the screenshot.
- Before starting a new browser test, delete the screenshots of the previous one:
  `rm -f <repo root>/.playwright-mcp/screenshots/*.png`, with the absolute path of the repo and no
  `cd` in the command, or Claude Code's safety check blocks the removal.

### End-to-end tests

`npm run e2e` (game app) runs the Playwright suite of `e2e/` (`*.e2e.ts`, config in `playwright.config.ts`):
the scenarios of the rooms, with one browser context per player connected through WebRTC. It starts the local API
and the game app, or reuses the ones running on ports 3001 and 4200, and stops what it started. Local only, not
run by the CI.

- The pages of the games never jump: `e2e/page-steadiness.ts` records where elements lie at each frame
  (`watchSteadiness()`), and a scenario of each game checks that none of them moved (`movedElements()`).
- One-time setup: `npx playwright install chromium` in the game app (the browser of `@playwright/test`, apart
  from the one of the MCP).
- `e2e/test-room.ts` gives each test a room of its own (`room` fixture, a chat room; `new TestRoom(browser, path)` for
  the page of another game), listed under its `id` once created (its `name` and the tag the API drew, `room-1#004512`), `e2e/room-participant.ts` drives a player: join, reload, messages, the participants it
  sees, and `cutConnections()` to close its WebRTC connections as a network failure would.
- The page of a room holds its id in its URL (`?room=room-1%23004512`), and its tab the name and the token of its join
  (session storage): `reload()` reloads the page, which joins its room again by itself, without dialog; the URL opened
  in another browser opens the join dialog of the room (`visitUrl()`). `leaveRoom()` clicks the button of the bar leaving
  the room (`#room-leave`): the list shows again, the room removed from the URL and the session. A player leaving a
  match in progress is asked to confirm: `RoomParticipant` accepts the dialog of the browser (`beforeunload`, counted
  by `expectUnloadPrompts()`), the dialog of the app is clicked by the scenario.
- A failed test keeps its trace: `npx playwright show-trace test-results/<test>/trace.zip`, without the snapshots of
  the DOM in `bots.e2e.ts` (they run in the page with a user gesture, which activates it). The servers' logs are not
  shown: start the servers apart to read them.
- A scenario narrowing the window under 1024 pixels calls `narrow()`: the chat of the game closes over it, and the game
  widens for a moment, which would move what a drag aims at or `watchSteadiness()` records.
- Run one scenario with `npx playwright test -g "<part of its name>"`.
- Two suites: `npm run e2e:fast` runs the quick scenarios, `npm run e2e:slow` the ones tagged `SLOW` (`@slow`,
  `e2e/test-room.ts`), which wait for a delay of the room: the joins refused for 20 seconds, a negotiation timing
  out after 15 seconds, the room handed over, the moves of a poker hand, its next deal or its deck timing out after 45 seconds, 30
  more for a player away, the whole catalogue of the Bid Poker auctioned, a vote of the Minority Game timing out after 30 seconds, its score variant played over 10
  rounds, a trunk of the Contraband not revealed, claimed after 15 seconds and 15 more for a player away, its matches
  of 10 games and its four calls, each trunk revealed holding the table, the 13 rounds of the Garden of
  Eden, an apple missed after 30 seconds, a punter of the Fixed Roulette not betting in 30 seconds, a ball not revealed,
  claimed after 15 seconds and 15 more for a player away, its match of 10 games, the ball revealed staying a second in
  its pocket each game, the matches of the Infection Game, a player of The Three Taboos out twice, its matches played to the
  end, its attack out of time and its defender gone. Tag a new scenario lasting 20 seconds or more. `npm run e2e` runs both.
- Starting the servers takes Playwright several minutes: to run the suites more than once, start the local API and
  the game app apart (`npm run serve:local` in each), then stop them.

### Testing the chat of a game

- The pages of a room scroll under the navigation, in the content of a `mat-sidenav-container` (`RoomLayoutComponent`):
  the bar of the room (`#room-bar`) stays on top, with the button of the chat (`#room-chat-toggle`, the unread messages
  on its badge), the one of the history of a game (`#room-history-toggle`, `History`) and the one leaving the room
  (`#room-leave`, `Leave`). The chat page (`/simple-chat`) shows its chat in the page, without button, once in a room: the chat
  of the next room starts empty.
- With `webrtcDebug` of the environment on (local, so `serve:local` and the e2e, and staging; off in production and
  the specs), a small floating button at the bottom right of the content (`#webrtc-debug-open`, `WebRTC debug`) opens
  the debug panel of WebRTC once in a room, in a bottom sheet: the dialog `WebRTC debug`, the states of the connection
  to each player and negotiator. Sticky while the page scrolls, in a band of its own at its end, it lies beside the
  panel of the room on a wide screen and under the panel over the game. `#webrtc-debug-close`, Escape, a click beside it or the end
  of the room close the sheet.
- The chat (`#room-chat`) and the history of the game (`#room-history`) share the panel of the room, a sidenav
  (`#room-panel`): its button shows each one, the other one given way to. Assert the panel open or closed on
  `#room-panel`, the content it shows on `#room-chat` / `#room-history` (hidden while the other one shows).
- From 1024 pixels wide, the panel opens beside the game: the chat open by default and as the user left it
  (`ChatPreferencesService`, the local storage), the history closed until opened, never remembered; narrower, the panel
  opens over the game, closed when the page shows, and the back gesture closes it. A hidden chat keeps receiving its
  messages, its unread ones on its button.
- The history of a game lists the moves of the game in progress (`#history-current li`, the latest first) and the past
  matches or games of the room (`#history-past li`), once `Play again` cleared the table: `openHistory()`,
  `historyLines()` and `pastLines()` of `e2e/room-participant.ts`. `#history-close` closes it.
- The private conversations a game declares (`PrivateConversations`, see `documentation/blockchain-and-anti-cheat.md`)
  are a third content of the panel (`#room-private`), shown by the button `#room-private-toggle` (`Private`, the unread
  messages on its badge) to their members only: the Contraband and the
  Infection Game (a closed room, its tab gone with its door open when nobody wrote in it) declare them, a spectator has none. A watched
  conversation (the talk of the players of a duel, the Fixed Roulette) shows to every participant (`Players' talk`, the panel titled
  `Conversation of the players`): a member writes in it (`Message to bob, read by the whole room`, `Send openly`), the
  others read it without composer (`#private-read-only`, `Only the players write here`). A tab per
  conversation (`#private-conversation-<id>`, the open ones first), its log `#private-log` (the bubbles of the chat,
  `#private-closed` once closed), its composer `#private-send-form` / `#private-send` (`Message to bob, carol`), one draft
  per conversation; `#private-close` closes it. `openPrivate()`, `privateTabs()`, `selectPrivate(title)`,
  `sendPrivate(title, text)` (`Send privately`) and `privateLines()` of `e2e/room-participant.ts` drive them.
- A message is a bubble of `#chat-log` (`.chat-bubble`), its author in a hidden text first (`alice: hello`). Enter
  sends it, Shift+Enter starts a new line; the options of the chat (`#chat-options`) hide the arrivals and departures,
  the times, a player's messages, mask the offensive words (`Hide offensive words`, on by default: `f***`), or turn
  Enter into a new line.
- The composer refuses a link or an e-mail address (`No link nor e-mail address in the chat`), and every page drops one
  sent around it, reported as an invalid message.
- The composer sends 3 messages in 10 seconds at most: then `#send` and the Retry of a failed message are disabled,
  and a hint of the field counts down (`Wait 7 seconds before sending another message`). It waits too while 5 of its
  messages are not sent back (`Wait until your messages are sent before sending more`), Retry enabled. Each page hides the messages
  of an author over 8 in 10 seconds of the chain, until its rate falls back, and a notice of the log tells it once
  (`bob sends too many messages: they are hidden for a moment`): a scenario sending more than 3 messages in a row
  waits between them. `transmitAroundComposer()` of `e2e/room-participant.ts` sends a flood as a script in the page
  would, through the debugging utilities of Angular (`ng`, the development build of `serve:local` only).
- The host moderates the chat (the participant ordering the chain): a button beside the chip of each other participant
  of `#player-list` (`Moderate bob`), the host of the room excepted, opens its menu, `Mute for 5 minutes`, `Mute for 30
  minutes`, `Mute until the end of the room` (`Unmute` once muted) and `Remove from the room`, confirmed in the dialog of
  the app (`Confirm`):
  `moderate(name, item)` of `e2e/room-participant.ts`. Every page tells it in a notice of the log (`.chat-notice`),
  worded for each one: `You muted bob for 5 minutes` for the host, `alice muted you for 5 minutes` for bob, `alice
  muted bob for 5 minutes` for the others, `alice removed bob from the room`. The composer of a muted participant
  waits, `#send` disabled, its hint telling until when (`You are muted until 12:38 PM`), and every page hides its
  messages; its composer of a watched conversation waits alike, and every page drops its messages there too. A
  participant removed is told `The host removed you from the room.` and sees the list again, its links
  closed after 5 seconds; its joins are refused, under its name or from its browser under another one (`You were
  removed from this room: you cannot join it again.`).
- The API knows a browser by an id of its local storage (`synchronous-chess:browser-id`): the tabs of one Playwright
  MCP server share their local storage, so one browser id. Play a removed participant in a second server
  (`playwright2`), else the removal refuses every tab.

### Starting a match

Common to the ten games, before each match (`MatchStart` and `app-match-setup` of `modules/game-table`):

- Every seated player clicks `Ready` (`#ready`, `aria-pressed` once ready, a second click withdraws) in the band
  `#setup` of the table: the match starts by itself with the last one, enough players seated, and the band leaves the
  page. Every page reads the players ready in `#ready-count` (`Ready: 1/3`) and on their seats (`.ready`), and what the
  table waits for in its status (`Click Ready when you want to start.`, `Waiting for bob to be ready.`).
- The first player seated, in the order of arrival, picks the settings, radio buttons of `#setup` (`Pick the settings,
  then click Ready.`): the others see them live, disabled (`alice picks the settings: click Ready if they suit you.`). A
  setting changed, or a player leaving or changing its seat, withdraws every ready, an arrival none.
- While the seats are open, the seat of a player away shows `Free the seat` to the other seated players and to the host,
  a spectator included. Until it is freed, or its player back, `#ready` only withdraws.
- Once the match is over, a seated player clicks `Play again` (both seats taken at the chess, the poker and the Russian
  roulette): the table is cleared, the settings kept, and every player gets ready again.
- `e2e/match-start.ts`: `startMatch(players)` gets every seated player ready and waits for the start, `getReady(player)`
  a single one, others still awaited, `pickSettings(players, picks)` picks settings other than the ones shown, the first
  player seated given first.

### Testing a chess game

- The chess page is `/synchronous-chess`, the chat page `/simple-chat`, the Seventeen Poker page `/seventeen-poker`,
  the Russian roulette page `/russian-roulette`, the Bid Poker page `/bid-poker`, the Minority Game page `/minority-game`,
  the Contraband page `/contraband`, the Garden of Eden page `/garden-of-eden`, the Fixed Roulette page `/fixed-roulette`,
  the Infection Game page `/infection-game`, The Three Taboos page `/three-taboos`:
  the home page only links to them. The sound lab `/sound-lab` plays every sound effect of the games, linked from nowhere.
- Each participant, the host included, takes a seat with the single button below the board (`#seat-bottom`):
  `Play white`, or `Play black` once white is taken. Two tabs are enough. No piece moves before both players are ready.
  See `documentation/chess-game-session.md`.
- The pieces only move by drag and drop (CDK drag). Drive the mouse from
  `mcp__playwright__browser_run_code_unsafe`: `mouse.down()` on the origin cell, a first small
  `mouse.move` to start the drag, then a `mouse.move` with `steps` to the destination and
  `mouse.up()`. The cells are `#board-grid mat-grid-tile`, rank 8 and the A column first, flipped for the
  board seen from black (the black player, a spectator who may take black): rank 1 and the H column first.
- `page.context().pages()` reaches every tab from one script, to compare the boards after a turn.
- `e2e/synchronous-chess.e2e.ts` drives a game the same way, in a window holding the whole board (`drag()`).
- The MCP only records the console of the selected tab: select each tab and call
  `mcp__playwright__browser_console_messages` to check it.
- The history of the room lists the moves of each turn (`Turn 1 · White: F2 → F3`), the latest turn first, white
  first in a turn, then the past games (`Game 1, alice (White) and bob (Black): Checkmate: Black wins`).
- Once the game is over, the seats open again (the players may swap their colors), and `Play again` (`#rematch`) clears
  the board.
- The status of the game is a line below the board (`#game-status`). Once the game started, it tells every page the wait
  for a player away (`Waiting for bob to come back…`), and the player who played sees a clock of 30 seconds beside it
  (`#away-clock`, `29 s`): once over, it wins the game (`Black was away when the time ran out: White wins`, the first
  line of the history `Black was away when the time ran out`). The scenario of the clock is `SLOW`.

### Testing a poker game

- Each participant takes a seat with `Sit here`, on the free seat at the bottom of the table only (`#seat-bottom`
  of `app-poker-table`, `#seat-top` the other one). Both players ready deal the first hand by themselves, the first seat
  speaking first. The dealer of each next hand clicks `Deal`, by turns, the first seat for the second hand: its seat
  shows a clock of 45 seconds, then its page deals by itself. The table shows the local player at its bottom, a spectator the
  free seat it may take, else the first seat. See `documentation/seventeen-poker-session.md`.
- While the deck waits for a page (`bob shuffles the deck…`, `Waiting for the keys of bob…`), the seat of its player shows a
  clock after a second: 45 seconds, 30 more once for a player away, then it loses the match, connected or not (`bob ran out
  of time: alice wins the match.`), its seat freed. `withholdDeck()` of `e2e/room-participant.ts` keeps a page from
  answering its decks.
- The actions are buttons named by their text (`Check`, `Bet 6`, `Call 6`, `Raise to 13`, `Fold`, `Bet more`, `Min`,
  `Max`, `Keep my hand`, `Exchange 2 cards`); the cards of the player are buttons during the exchange, `aria-pressed`
  once selected. A card is an image named by its card (`Ace of spades`, `Face-down card`), and the `status` role
  (`<output>`) tells what the table waits for.
- The bets of the round lie on the cloth (`#bet-top` / `#bet-bottom`, `Bet 6`), and the outcome of a hand over
  shows in `#hand-outcome` until the next deal. The chips are decorative (`aria-hidden`): read the amounts in
  the texts. The chips moved fly over the table (`.chip-flight`) until their animation ends.
- A card thrown away keeps its element while it leaves the hand (`li.card-discarded`): read the cards
  without it, as `e2e/seventeen-poker.e2e.ts` does.
- The hands played (`Hand 1: …`) and the matches played (`Match 1: …`) are in the history of the room, out of the
  table.

### Testing a Russian roulette game

- Each participant takes a seat with `Sit here`, on the free seat at the bottom of the table only (`#seat-bottom` of
  `app-roulette-table`, as for the poker). Once both are ready, each player picks the chambers of its bullets, buttons
  named `Chamber 1` to `Chamber 24` (`aria-pressed` once picked), and clicks `Load (3/3)`, its clock running. The pages
  load and spin the cylinder by themselves, then the player drawn plays first. See
  `documentation/russian-roulette-session.md`.
- The moves are buttons named by their text (`Shoot`, `Pass (1)`), the `status` role (`<output>`) tells what the table
  waits for, `#last-move` the latest move, `#bank` and `#table-chips` the chips.
- The chambers of the cylinder are images named by their state once fired (`Chamber 3: empty`, `Chamber 3: a bullet`,
  `Chamber 3: two bullets`), `Chamber 3` while hidden. The result shows in `.badge`, provisional until the cylinder is
  checked (`The cylinder was fair.`).
- A shot plays about 5 seconds: the revolver holds 3.5 seconds in front of the player, then fires. Until then, the table
  shows the state before the shot (`#last-move`, the chambers, the stacks), and no button of the next move.
- The moves of the game and the games played (`Game 1: …`) are in the history of the room, out of the table: a move
  joins it once its shot is over.
- The seat of a player away may still be freed once both players are ready, until one of them loaded its bullets: it
  cancels the start.

### Testing a Bid Poker game

- The table has 8 seats, `#seat-0` to `#seat-7` of `app-bid-table`: each participant takes one with `Sit here`, 4
  players at least, without any setting. Once every one is ready, the pages draw the deck by themselves, then the
  catalogue of the lots shows (`#catalogue app-bid-lot`, 9 or 10 lots of 5 or 6 cards: read their sizes). See
  `documentation/bid-poker-session.md`.
- A player bids in the number field `Your bid` (role `spinbutton`), or raises it with `+1`, `+5`, `+10` and `All`, then
  `Bid`, or clicks `No bid`; its seat shows `Sealed` to every page, its page `Your bid of 12 coins is sealed`
  (`#actions`). In a change session, a player clicks the cards to discard on the cloth (`#my-hand app-card-hand button`),
  then `Discard 2 cards`, or `Keep my cards`; a seller does not bid on its own lot. A player without a card discards
  nothing (`You hold no card, nothing to discard: …` in its status, `No card` on its seat), and one lacking cards for a
  hand reads what it may still do in `#hand-note`, under its cards. A bid refused tells why in the form (`.form-error`).
- The cards of the local player are in `#my-hand` only (`app-playing-card`, none on its seat), with their best hand and the
  one they would make with the lot (`#with-lot`, `With this lot: Full house`). The cards of the lots and of the other
  seats are tiles, images named by their card: `app-card-tiles [role="img"]`. A spectator has neither `#my-hand` nor
  `#actions`.
- A lot closed holds the table, on every page (`The bids on lot A are revealed…`): after 0.5 second the envelopes
  (`#bids app-bid-envelope`, `Sealed`, `No bid`, `Bid: 12 coins`) open every 0.3 second from the lowest bid, the hammer
  falls with the last one (`Sold`, `#last-lot`, the seats, the bank, the catalogue, the history), then the lot is read for
  1.3 seconds: 2.7 seconds for 4 bids, 1 for a lot unsold. The next lot, the discards or the end of the game shows after
  it: wait on the status. A page asking for no motion skips the opening only: `still()` of `e2e/bid-poker.e2e.ts`
  emulates it for the scenarios playing the whole catalogue.
- The `status` role (`<output>`) tells what the table waits for (`Lot A on auction: waiting for alice, bob.`),
  `#session` the session, `#bank` the coins of the bank, `#auction h2` the lot auctioned, `#last-lot` the lot closed
  last (`Lot A: alice wins for 12 coins`), `#result` the end for the local player and `#standings` the standings once
  the game is over. The catalogue shows the session in progress only: read a lot sold in the history of the room (`Lot
  A: bob wins for 12 coins (bids: …)`, the latest first).
- The seats left free show before the game and once it is over only.
- A phase waits 90 seconds for the first lot, 30 for the others, 45 for the discards: every phase closes as soon as every
  player acted, a full game takes about 20 seconds without motion when every player acts.

### Testing a Minority Game

- The table has 8 seats, `#seat-0` to `#seat-7` of `app-minority-table`: each participant takes one with `Sit here`, 3
  players at least. The settings: the variant (`Elimination`, `Score`) and the time to vote (`30 s` to `5 min`). Once
  every player is ready, the pages draw the seed by themselves, then the asker drawn (`bob asks a question…` in the
  `status` role) types in the textbox `Your question`, then `Ask`. See `documentation/minority-game-session.md`.
- A player still in picks a ballot, `Yes` or `No` (`aria-pressed`, changed at will), then seals it with `Vote`; its seat
  shows `Sealed` to every page, its page `Your vote, yes, is sealed` (`#actions`), `#urn-count` the votes sealed (`Sealed
  votes: 1/4`). An eliminated player reads `You are eliminated: follow the rest of the game and the chat.` there.
- `#round`, `#variant` and `#stakes` tell what the game is at, `#question-text` the question, `#last-vote` the count of
  the question before (`Question 1: 3 yes, 1 no. Eliminated: alice, bob, carol`), `#winners` and `#standings` the end.
  The asker is drawn: read it from the status of a spectator.
- The votes revealed hold the table, on every page (`The votes are revealed…`): the urn opens for 0.6 second, a ballot
  joins its camp every 0.3 second (`#camp-yes`, `#camp-no`), then the verdict (`Majority`, `Minority`, `#last-vote`, the
  seats, the history) is read for 1.5 seconds. The next question, or the end of the game, shows after it: wait on the
  status. A page asking for no motion shows the ballots and the verdict at once: `still()` of `e2e/minority-game.e2e.ts`
  emulates it for the scenario playing 10 rounds.
- The seats left free show before the game and once it is over only.
- A question waits 60 seconds, a vote the time picked, a reveal 15 seconds: every phase closes as soon as every player
  acted, a question takes about 5 seconds when every player acts.

### Testing a Contraband game

- The table has 8 seats of `app-contraband-table`, `#seat-0` to `#seat-3` of the Northern country (`#team-north`),
  `#seat-4` to `#seat-7` of the Southern one (`#team-south`): each participant takes one with `Sit here`, as many
  players in both countries, from 1 against 1. The settings: the variant (`Classic`, `Gold Rush`), the customs (`1 min`
  to `5 min`) and the games (`10 games` to `30 games`). Once every player is ready, the pages draw the pairs by
  themselves. See `documentation/contraband-session.md`.
- The pair of each game is drawn: read it from `#smuggler` and `#inspector` (`Smuggler: alice`) of a spectator once
  `#crossing` shows the game (`Game 1 of 10`) and its status ends with `packs a trunk…`. The North smuggles the first
  game, then the countries by turns.
- The smuggler fills the number field `Trunk (millions)` (role `spinbutton`), or clicks an amount (`25`, `50`,
  `75`, `100`), then `Pack the trunk`, or clicks `Gold bar` (disabled under 100 million in its ATM) or `Iron bar`; its page
  reads `Your trunk holds 40 million, sealed` (`#actions`), `#trunk` shows `Sealed` to the others. The inspector clicks
  `Pass`, fills `Doubt (millions)` (or clicks an amount) then `Doubt`, or clicks `Check`; the page of the smuggler
  reveals the trunk by itself. An amount refused tells why in the form (`.form-error`, `At most 100 million`).
- A trunk revealed holds the table for 3 seconds, on every page: it opens for 1.5 seconds, the call stamped on it (`#call`),
  the table showing the game as it was (`The trunk is revealed…`, `#trunk` still `Sealed`), then it is read for 1.5 seconds,
  its money moved (the seats, the gains `.gain`, `#last-crossing`, the history). The next game, or the end of the match,
  shows after it: wait on `#crossing`, or on the status. A page asking for no motion skips the opening only: `still()` of
  `e2e/contraband.e2e.ts` emulates it for the scenarios playing 10 games.
- The `status` role (`<output>`) tells what the table waits for (`bob inspects the trunk of alice…`), `#last-crossing` the
  game over last (`Game 1: bob doubts 30 million, alice smuggles 40 million and receives 15 million`), kept while the next
  one is played, as the history of the room, the seats the ATM and the account of each player (`ATM: 260
  million`, `Account: 155 million`, `Late` for a player who missed its time), `#winners` and `#standings` the
  end (`The Northern country wins by 150 million`).
- The private conversations: `Northern country` and `Southern country` for a country of 2 players or more, `Customs of
  game 1: alice and bob` for the smuggler and the inspector of a game, closed once called.
- The seats left free show before the match and once it is over only.
- A trunk waits 60 seconds, the customs the time picked, a reveal 15 seconds: every phase closes as soon as its player
  acted, a match of 10 games takes about 40 seconds when every player acts, 25 without motion.

### Testing a Garden of Eden game

- The table has 8 seats, `#seat-0` to `#seat-7` of `app-eden-table`: each participant takes one with `Sit here`, 3
  players at least. The settings: the time to vote (`30 s` to `5 min`) and the starting money (`0 million`,
  `500 million`, `1,000 million`). Once every player is ready, the pages draw the seed by themselves, then the first
  vote opens. See `documentation/garden-of-eden-session.md`.
- A player still in paradise picks `Gold apple`, `Silver apple` or `Red apple` (`aria-pressed`, changed at will), then seals
  it with `Seal`; its seat shows `Sealed` to every page, its page `Your apple, red, is sealed` (`#actions`), `#tree-count`
  the apples sealed (`Sealed apples: 3/4`). A player out of paradise reads `You lost paradise: follow the rest of
  the game and the chat.` there.
- `#round` (`Round 3 of 13 · 4 players in`) and `#terms` (`Votes of 1 min · starting money 0 million`) tell what the
  game is at, `#last-round` the count of the round before (`Round 1: 3 gold, 0 silver, 1 red. alice alone picked red and
  loses 1,000 million, the other apples win 100 million`), kept during the next vote, as the baskets (`#basket-gold`,
  `#basket-silver`, `#basket-red`, the players of their apples and their gain), `#rounds` the apples of every round. The
  seats show the balance (`Balance: −900 million`), the last gain, `Out` and `Late`; `#winners` and `#standings` the
  end. The table of gains is folded in `#gains`.
- The apples counted hold the table, on every page (`The apples are revealed…`): the tree shivers for 0.6 second, the
  apples fall in their baskets every 0.3 second, the gold ones together, the silver ones, then the red ones one by one,
  then the verdict (`#last-round`, the gains, the seats, the history, `Out`) is read for 1.5 seconds: 3.3 seconds for 4 red
  apples. The next vote, or the end of the game, shows after it: wait on the status. A page asking for no motion shows
  the apples and the verdict at once: `still()` of `e2e/garden-of-eden.e2e.ts` emulates it for the scenario playing 13
  rounds.
- The seats left free show before the game and once it is over only.
- A vote waits the time picked, a reveal 15 seconds: every phase closes as soon as every player acted, a round takes
  about 4 seconds when every player acts.

### Testing a Fixed Roulette game

- The table has 2 seats, `#seat-top` and `#seat-bottom` of `app-fixed-table`: each participant takes one with
  `Sit here`, on the free seat at the bottom of the table only, as at poker. The setting: the time to bet (`30 s` to
  `5 min`). Once both players are ready, the pages draw the first croupier by themselves, then the players swap their
  roles each game. See `documentation/fixed-roulette-session.md`.
- The croupier is drawn: read it from the status of a spectator (`alice places the ball and bets…`) once `#game` shows the
  game (`Game 1 of 10`); the seats show `Croupier` and `Punter`.
- The wheel (`app-fixed-wheel`) is a round board of 4 pockets in reading order, `#pocket-1` to `#pocket-4`, which hold
  the fields of the local player: the croupier clicks a pocket, or its socket against the rim, radio buttons `1` to `4` of the
  group `Pocket of the ball` (a pale ball shows in the socket of the pocket under the pointer, `[data-ghost]`), fills the
  number fields `Chips on 1` to `Chips on 4` (role `spinbutton`, an empty field betting no chip), then clicks `Place the
  ball and bet` (`#place-form`, on the cloth under the wheel, in `#actions`); the punter fills the same fields, the hint of `#bet-form` telling the
  least it bets (`alice bets 65 chips: bet as many at least, on 2 pockets at most.`), then clicks `Bet`. Bets refused tell
  why in the form, in place of its hint (`.form-error`, `Bet 65 chips at least, as many as alice`). The page of the croupier reveals the ball by itself.
- The ball lies in its pocket, against the rim, on the page of its croupier only until revealed: `Your ball, sealed: pocket 3`
  in `app-fixed-wheel`, `[data-ball="sealed"]`; then on every page for a second once revealed (`Last ball: pocket 2`,
  `[data-ball="last"]`, its pocket `.pocket-hit`), the wheel bare again after it: assert the game over on `#last-game`. The pockets are images named by the ball and the stakes (`Pocket 3,
  alice: 50 chips`, `Pocket 2, the last ball`), groups while they hold a field.
- The ball revealed rolls from the hub straight down its pocket to the rim for 2.5 seconds (`.rolling`): until it is there, the table shows the
  game as it was (the stakes, the chips, `#game`, `The ball is revealed…`, no `#last-game` nor `#result` of it, no form of
  the next game, which shows once the ball left the wheel). A page asking for no motion shows it at once: `still()` of `e2e/fixed-roulette.e2e.ts` emulates it for
  the scenarios playing several games. The seats show the gain of the game settled last (`+26`, `−26`).
- The `status` role (`<output>`) tells what the table waits for (`bob bets…`, `Hurry: your time runs out!` in the last 5
  seconds of the player to act, `Waiting for alice to come back…`), `#clock` the time left, `#bank` the chips the bank
  took (`Bank: 130 chips`), `#last-game` the game over last (`Game 1: ball in pocket 2, both players on it. alice
  (croupier) −26 chips, bob (punter) +26 chips`), as the history of the room, kept while the next game is played, the
  seats the chips of each player (`500 chips`), `#result` the end (`alice wins, 550 chips to 450 chips`, `A draw, 0 chips
  each`).
- The conversation of the players (`alice and bob`) is a watched one: `sendOpenly(title, text)` of
  `e2e/room-participant.ts` sends in it (`Send openly`), `transmitOpenlyAroundComposer(title, text)` around the composer,
  as a script in the page would; a spectator reads it without composer (`#private-read-only`).
- The bets wait the time picked, a reveal 15 seconds, a player away 15 more once; a player missing its time loses the
  match. Every phase closes as soon as its player acted: a match of 10 games takes about 10 seconds when every player
  acts.

### Testing an Infection Game

- The table has 8 seats, `#seat-0` to `#seat-7` of `app-infection-table`: each participant takes one with `Sit here`, 5
  players at least. The settings: the time of the match (`5 min` to `15 min`), who wins (`Enough vaccines`, `Ranking`, `Half
  the players`) and the vaccines to have (`2 vaccines` to `4 vaccines`). Once every player is ready, the pages draw the first
  infected by themselves (`The first infected are drawn: waiting for bob.`), a few seconds, then the players meet (`The players
  meet in the hall.` for a spectator). See `documentation/infection-game-session.md`.
- The first infected are drawn, and no page knows them before the end: a scenario asserts a contact made, never what it did.
- A contact: `Touch` on the seat of a player (named `Ask bob for a contact`), then `Accept` on the page of this one (`Accept the
  contact of alice`), or the cross (`Refuse the contact of alice`); the pages make it by themselves (`Contact…`). `#last-event`
  tells it to every page (`0:42 · alice and bob: contact`), `#notebook li` to its players. A request waits 20 seconds, the one
  refused shows `Refused` for 10.
- `Use a vaccine` is confirmed by `Use it`. `Check` (`#check-room`) enters the check room: the status tells `Read your device:
  nobody else sees it.` once read, `#reading` the device (`Healthy, 1 vaccine`), then `Leave` and `Check used`, once in a match.
- An isolated room (`app-infection-room`, one with 5 players, two from 6): `Enter` (`Enter isolated room 1`), `Close the door`
  with 2 players in it, `Talk` for its private conversation (`Isolated room 1: alice, bob`), `Leave`, which opens the door. The
  other pages read `Isolated room 1, closed` and its players only. Once out of it, the device of a player is confirmed by the page of
  another one: its seat offers no contact meanwhile, wait for `Ask bob for a contact` enabled.
- The match ends with its time, or once every player clicked `#end-match` (`End the match (0/5)`), the ones away left out. The pages open the
  devices (`The match is over: the devices open…`), then tell the end step by step for 5 seconds: wait for the status `The match
  is over.`. `#first` tells the first infected, `#winners` and `#standings` the end, the history what each contact did (`alice infects
  bob`), the closed rooms included. A player gone for good makes the end wait 30 seconds.
- The seats left free show before the match and once it is over only. Two scenarios last about 25
  seconds, the one with a player gone about 50, 5 players connected.

### Testing The Three Taboos

- The table has 2 seats, `#seat-top` and `#seat-bottom` of `app-three-taboos-table`: each participant takes one with `Sit
  here`, on the free seat at the bottom of the table only, as at poker. The settings: the attacks of each player (`2 attacks`
  to `4 attacks`) and the time of an attack (`1 min` to `5 min`). Once both players are ready, the pages draw the first
  attacker by themselves, then the players swap their roles each attack. See `documentation/three-taboos-session.md`.
- The defender is drawn: read it from the status of a spectator (`alice composes a card…`) once `#turn` shows the attack
  (`Attack 1 of 6`); the seats show `Attacks` and `Defends`, the vault its owner (`#vault-name`, `Vault of alice`).
- The defender composes its card in `#composer`, which starts with a card drawn at random: a taboo of `Taboos of your card`,
  then its family (`Families of taboos`), its kind (`Taboos of the family`), what it is about (`What the taboo is about`), or the
  textbox `Forbidden word`. A choice refused is `aria-disabled` and tells why once clicked (`#hint`): the random card may hold a
  taboo to pick already, see `composed()` of `e2e/three-taboos.e2e.ts`. Then `Taboo 1 is true` or `None, a bluff`, one of them
  required, `All left`, `All right` or the slider `Money of the left trunk`, and `Seal the card`.
- The attack opens 5 seconds after the card (`Read the card: the attack opens in a moment…`): nothing counts before. The
  attacker clicks `Open the left trunk`, then waits for `Close the left trunk` enabled (the page of the defender tells the
  split), fills `Take (millions)` and `Take`, then `Finish` and `End my attack`. A sentence of a player in the chat of the room is
  an act too, a spectator's is not.
- `#card app-taboo-card` holds the taboos: `Broken, no alarm` while the attack goes on, `True` or `False` once the envelope
  opens; the page of the defender reads `True, only you see it`, no other page may. `#trunks .holds` tells the money of the
  trunks (`?` while the split is secret), `.money` of a seat the one of its player, `#last` what happened last (`Out! alice breaks
  the true taboo and pays 100 million to bob`), as the history of the room, `#result` the end (`alice wins, 110 million to 90
  million`, `alice wins: bob is out twice`).
- An attack over holds the table for 5 seconds, on every page: 0.9 second of suspense (`The attack is over: the envelope
  opens…`), 1.5 for the envelope and its stamps, 2.6 to read the out. The next card shows after it: wait on the status. A page
  asking for no motion shows the out at once, for 2.6 seconds.
- A card waits 120 seconds, its composer sealing it by itself 3 seconds before the end; the reveals 15 seconds, a player away
  15 more once. An attack out of time gives its player a card of 2 taboos (`#reduced`).

### Cleanup after every browser test

When a browser test is done, always shut everything down before reporting back:

1. Close the browser with `mcp__playwright__browser_close` (once per Playwright server used).
2. Stop the Angular dev server and the local API: stop their background tasks, then check that ports
   4200 and 3001 are free (`lsof -i :4200 -i :3001` prints nothing) and kill any leftover `ng serve`
   or `tsx` process by its port (`kill $(lsof -ti :3001)`): `pkill -f <pattern>` also matches the shell
   running it, and kills it.

## SonarQube

### ESLint rules of the quality profile

`npm run lint` raises the issues SonarCloud would report: both ESLint configs apply the rules of the
TypeScript quality profile of the project ("My Sonar way"), listed in
`application/shared/sonar-eslint-rules/sonar-way.json`. The profile is the reference, ESLint mirrors it.

- `npm run sonar-rules` (game app) regenerates the file from the profile, through the SonarQube CLI and
  `eslint-plugin-sonarjs` (which maps each Sonar rule to its ESLint rule). Rerun it when the profile or the
  plugin changes, and review the diff.
- The specs get the rules SonarCloud applies to tests only, like its analysis.
- Not mirrored: the security (taint analysis) and architecture rules, run by SonarCloud only. Some rules
  SonarCloud runs with exceptions of its own: the deviations are in `OVERRIDES` of `generate.mjs`.
- A false positive in ESLint is turned off in ESLint, not in the profile.

### SonarQube MCP

`.mcp.json` also declares the SonarQube MCP server (`sonar run mcp --project Steins-fr_synchronous-chess`),
to read the SonarCloud issues, quality gate and coverage of the project.

- Needs the SonarQube CLI (`sonar`, installed under `~/.local/share/sonarqube-cli/bin`) on the `PATH`
  and a container runtime: the CLI starts the `sonarsource/sonarqube-mcp` Docker image.
- In WSL there is no keychain: the CLI authenticates with `SONARQUBE_CLI_TOKEN` and
  `SONARQUBE_CLI_ORG`, exported by `~/.sonar-env` (sourced from `~/.zshrc`). Claude Code must be
  started from a shell that has them.

## CI

`.github/workflows/application-ci.yml` holds the jobs of both packages: lint (and type check for the
API), tests with coverage, then one SonarCloud scan of the game app, the shared protocol and the API,
with the coverage of both. SonarCloud replaces the whole analysis of the project at each scan, so the
scan always covers both packages. `application-pull-request.yml` runs it on PRs touching
`application/**`, `application-main.yml` without the lint on `main` (or manually) for the README
badges. Terraform workflows cover `infrastructure`. Keep `npm run lint` and `npm run test:ci` of both
packages green before pushing.
