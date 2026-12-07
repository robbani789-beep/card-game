# Twenty-Nine · Card Table

An original, mobile-first 29 game built as an npm-workspaces monorepo. `shared` contains a deterministic TypeScript engine and bot policy; the React client includes a complete local offline table; Express/WebSocket provides a small authoritative multiplayer service and SQLite-backed guest profile endpoints.

## Architecture

- **shared**: pure state transitions, deterministic seeded shuffle, legality checks, projections and legal-move bot selection.
- **server**: Express REST, rate limiting, schema-checked WebSocket actions, SQLite guest profile and room state.
- **client**: React 18/Vite/Tailwind-ready styling/Framer Motion UI. Offline table runs directly in-browser and needs no server.

## Requirements
Node.js 20+, npm 10+.

## Run
```sh
cp .env.example .env
npm install
npm run dev             # client at http://localhost:5173 (offline works immediately)
npm run dev:server      # in another terminal; REST + WebSocket server at http://localhost:3001
```
The private-code and quick-table flows connect through Vite's `/ws` proxy when both processes are running; the first join creates a room and server bots control unoccupied seats. Offline play works without the server. For deployed builds, configure the API/WebSocket URL to your deployment.

Run `npm test` for the shared engine tests. `npm run build` builds all workspaces. Production server: `npm run start -w server`. `docker compose up --build` serves the server on port 3001; persistent SQLite data uses the Docker volume.

## Android debug APK
From repository root after `npm install`:
```sh
npm run build -w shared
npm run build -w client
cd client
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```
APK output: `client/android/app/build/outputs/apk/debug/app-debug.apk`. Run `npx cap add android` only once; subsequent builds can start at `npx cap sync android`. Offline play is bundled and works without network. For online play, configure the deployed API origin in the client before building.

## Game assumptions / current implementation scope
The engine uses clockwise seats 0–3 (South, West, North, East), dealer-left opening lead, and J/9/A/10 points. The engine deals 4 cards before bidding and the remaining 4 after bidding; resets deal piles on every hand; supports normal, seventh-card and no-trump selection with the documented trump rejection/redeal reasons; tracks auction responses across re-raises and supports partner ACCEPT when half-bid is enabled; has the two-opponent double-response window, optional redouble, trump-reveal timing, single-hand cancellation, marriage announcement validation, bid scoring multipliers, next-hand dealer rotation and per-seat projections. Tests cover the multi-hand deal reset, negative set scores, seventh-card selection/rejection, half-bid acceptance, and bidding response order. Offline play drives three bots and lets the player bid, select trump, double/redouble, reveal trump, announce a pair and play cards. The bots use easy/medium heuristics and a hard hidden-hand sampling/trick-rollout policy; the hard bidder's estimate samples partner cards but is a lightweight approximation rather than a full ISMCTS search. The room server has reconnect grace, bot takeover, simple timers, chat and emoji messages, but public matchmaking is a quick-created room rather than a queue. Coin War settlement, bid-winner restrictions, persistent match history, and production IAP remain future work; Store/Achievements/Leaderboard/Reward screens are currently local demo views. The rejection reason `ONE_7TH_CARD_BID_WINNER` is interpreted as the bidder holding exactly one card in the seventh-card suit; verify this interpretation against the source engine before treating that edge case as authoritative. No commercial assets are used; cards and table are rendered from CSS/DOM with synthesized Web Audio effects.
