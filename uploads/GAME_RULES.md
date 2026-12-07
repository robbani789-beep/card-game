# GAME_RULES.md — 29 Card Game Logic Specification

> Scope: **ONLY** `sources/com/zlevelapps/cardgame29/`. Third-party engine classes (packages such as `p045d6`, `F7`, `O7`, `J6`, `Ea`, `org.andengine`, ad SDKs, analytics) are excluded; where a rule is implemented in the excluded engine layer this is noted.

Source packages analysed:
- `com.zlevelapps.cardgame29.payloads` — protobuf data model (cards, suits, trump, bids, decisions, events)
- `com.zlevelapps.cardgame29.multiplayer.apis` — client-facing game state-machine events
- `com.zlevelapps.cardgame29.multiplayerserver.projection` — server-state projection / hand lifecycle (`b.java`)
- `com.zlevelapps.cardgame29.multiplayer` — screen/match-type enum
- `com.zlevelapps.cardgame29.ai.exception` — game-specific exceptions

---

## 1. Deck & Card Representation

### 1.1 Card model (`payloads/`)
A card is an immutable pair of suit + rank.

| Class | File | Role |
|---|---|---|
| `NetworkCard29` | `payloads/NetworkCard29.java` | A single playing card: fields `suit_` (default HEART) + `cardNumber29_` (default Ace). Getters `getSuit()`, `getCardNumber29()`. |
| `NetworkSuit` | `payloads/NetworkSuit.java` | Suit enum: `HEART(1)`, `DIAMOND(2)`, `CLUB(3)`, `SPADE(4)`. |
| `NetworkCardNumber29` | `payloads/NetworkCardNumber29.java` | Rank enum: `Ace(1)`, `Seven(7)`, `Eight(8)`, `Nine(9)`, `Ten(10)`, `Jack(11)`, `Queen(12)`, `King(13)`. **8 ranks × 4 suits = 32-card deck.** Ranks 2–6 are absent (standard 29-card deck). |
| `NetworkCards` | `payloads/NetworkCards.java` | A hand: repeated field `cards_` (List<NetworkCard29>). Getters `getCardsCount()`, `getCardsList()`. |
| `NetworkCardTurn` | `payloads/NetworkCardTurn.java` | A single played card in a turn: field `card_` (NetworkCard29). Getter `getCard()`. |

### 1.2 Card point values
The **point-value mapping** (Jack = 3, Nine = 2, Ace = 1, Ten = 1, all others = 0; 28 points per hand) is **not declared as a constant inside `com.zlevelapps/cardgame29/`** — it lives in the excluded engine layer (`p045d6`/`F7`). What the `com.zlevelapps` sources confirm:

- `Card29TrickResolved.getPoints()` / `getPointsWon()` / `getTricksWon()` — points and tricks are tracked per resolved trick (`projection/b.java`, method `A(o, Card29TrickResolved)`).
- A hand ends when cumulative tricks taken reach 8 (see `projection/b.java`, line ~230: `if (jS >= 8 || z10) { return; }`), i.e. all 8 tricks of the 32-card deck have been played.

### 1.3 Dealing / hand composition
| Event / field | File | Meaning |
|---|---|---|
| `BiddingStartEvent.yourFirstFourCards` | `multiplayer/apis/BiddingStartEvent.java` | `List<C5314l> yourFirstFourCards` — the **first 4 cards** are dealt to each player before bidding (bid is made on partial information). |
| `card29Snapshot.getMySeventhCard()` | `projection/b.java` (`H()`) | After bidding/trump, the **7th card** (trump indicator / last card of the 8-card hand) is dealt. |
| `projection/b.java` `h(int)` | `projection/b.java` | Helper that builds a 5-element int array (index 0 unused, seats 1–4) initialised to a given count: `h(4)` = 4 cards per seat at deal; `h(8)` = 8 cards per seat once full hand is dealt. |
| `Card29PlayedCard` | `sharedentities` (referenced in `projection/b.java` `R()`) | A played card in the current trick: seat + card. |

Dealing sequence implied by the sources:
1. **4 cards** dealt → `BiddingStartEvent` (bidding occurs on 4-card hands).
2. Bidding + trump selection.
3. Remaining cards dealt → full **8-card hand** (7th card is the trump indicator, carried via `SeventhCardRevealEvent`).

---

## 2. Bidding Phase

### 2.1 Bid model
| Class | File | Role |
|---|---|---|
| `Bid` | `multiplayer/apis/Bid.java` | A bid action. Enum `a { ACCEPT, PASS, SPECIFIC }`. Constructor `Bid(int amount)` → SPECIFIC bid; `Bid(a type)` → ACCEPT/PASS. `getBid()` returns amount only for SPECIFIC. |
| `NetworkBidPlayerTurn` | `payloads/NetworkBidPlayerTurn.java` | Wire bid turn: `playerId_`, `bidTurnCommand_` (`PASS(1)` / `BID(2)`), `bidAmount_`. |
| `BidEvent` | `multiplayer/apis/BidEvent.java` | Client event: `bidPlayerTurn` (NetworkBidPlayerTurn), `expectedBid` (int), `toPlayer` (seat `I`). |
| `BidWinnerEvent` | `multiplayer/apis/BidWinnerEvent.java` | `bidWinner` (seat `I`), `winningBid` (int). |

### 2.2 Bid rules (from sources)
- **Minimum bid:** 16. Evidence: exception `Card29AllBidderPassedAt16Exception` (`ai/exception/Card29AllBidderPassedAt16Exception.java`) extends `Card29GenericException` — thrown when all bidders pass at 16.
- **Bid commands:** `PASS` or `BID(amount)` (`NetworkBidPlayerTurn.BidTurnCommand`).
- **Bid outcome:** `BidWinnerEvent` records the winning seat and amount.
- **Rules config:** `NetworkGameRulesEvent` (`payloads/NetworkGameRulesEvent.java`) exposes toggles:
  - `HALF_BID_RULE_ENABLED` (field 2)
  - `AUTO_BID_16_RULE_ENABLED` (field 4)
  - `BID_WINNER_RULE_ENABLED` (field 5)
  - `GAMES_TO_WIN_SET` (field 7)
- **All-passed state:** `EmptyEventType.ALL_PLAYERS_PASSED` (`multiplayer/apis/EmptyEventType.java`).

### 2.3 Pair / marriage bonus
| Class | File | Role |
|---|---|---|
| `PairRevealEvent` | `multiplayer/apis/PairRevealEvent.java` | `playerName` (String), `modifiedBidForPair` (int), `trumpSuit` (Q). A revealed pair (King+Queen of trump) modifies the bid. |

Projection reference: `projection/b.java` method `y(o, Card29DeltaPayload)` handles `PAIR_REVEALED` delta, sets a null-card trick marker and checks `modifiedBid` against `this.f71331g.a().e()`.

---

## 3. Trump Selection

### 3.1 Trump model
| Class | File | Role |
|---|---|---|
| `NetworkTrump` | `payloads/NetworkTrump.java` | `trumpSuit_` (NetworkSuit, default HEART) + `trumpNature_` (NetworkTrumpNature, default NormalTrump). |
| `NetworkTrumpNature` | `payloads/NetworkTrumpNature.java` | `NormalTrump(1)`, `SeventhCard(2)`, `NoTrump(3)`. |
| `NetworkTrumpInvalidReason` | `payloads/NetworkTrumpInvalidReason.java` | `NO_CARD_BID_LOSER(1)`, `ONE_7TH_CARD_BID_WINNER(2)`, `VALID(3)`. |

### 3.2 How trump is set
1. The **bid winner** chooses the trump suit.
2. Trump nature is either `NormalTrump` (chosen suit) or `SeventhCard` (trump = suit of the 7th/deal-last card).
3. `NetworkGameRulesEvent` + `Card29DeltaType.TRUMP_SET` (`projection/b.java`, static init `f71341a`, case 6 → method `C(card29DeltaPayload, lVar)`).

### 3.3 Trump events
| Class | File | Role |
|---|---|---|
| `RevealTrumpEvent` | `multiplayer/apis/RevealTrumpEvent.java` | `trump` (S), `trumpRevealedBy` (seat I). Trump is revealed to all players. |
| `SeventhCardRevealEvent` | `multiplayer/apis/SeventhCardRevealEvent.java` | `card29` (C5314l) — the 7th card that determines trump when nature is SeventhCard. |
| `TrumpRejectionEvent` | `multiplayer/apis/TrumpRejectionEvent.java` | `trump` (S), `trumpInvalidReason` (T/NetworkTrumpInvalidReason). A proposed trump can be rejected. |

### 3.4 Trump validation / rejection rules
`NetworkTrumpInvalidReason` defines when a trump choice is invalid:
- `NO_CARD_BID_LOSER(1)` — the bid-losing team holds no card of the chosen trump suit.
- `ONE_7TH_CARD_BID_WINNER(2)` — the bid winner holds only one 7th-card-related trump (context: seventh-card trump rule).
- `VALID(3)` — accepted.

Redeal on rejection: `Card29Redeal` / `Card29RedealReason.TRUMP_REJECTED` (referenced in `projection/b.java` `z(Card29Redeal)`) — hands are re-dealt when trump is rejected.

Projection `B(o, Card29TrumpRevealed)` handles `TRUMP_REVEALED` delta and updates the stored trump (`c5306dA.f71777c = sI`).

---

## 4. Doubling, Redoubling & Single Hand

| Class | File | Role |
|---|---|---|
| `NetworkDoubleEvent` | `payloads/NetworkDoubleEvent.java` | `playerId_`, `setDouble_` (boolean). Doubling the stake. |
| `NetworkRedoubleEvent` | `payloads/NetworkRedoubleEvent.java` | `playerId_`, `setRedouble_` (boolean). Redoubling. |
| `DecisionMadeEvent` | `multiplayer/apis/DecisionMadeEvent.java` | `stage` enum `{ DOUBLE, REDOUBLE, SINGLE_HAND }`, `seat` (I). A player's decision at a decision stage. |
| `NetworkSingleHandDecision` | `payloads/NetworkSingleHandDecision.java` | `playerId_`, `playSingleHand_` (boolean). Single-hand (one-trick) game opt-in/out. |
| `SingleHandStageOver` | `multiplayer/apis/SingleHandStageOver.java` | `isSingleHandGame`, `singleHandPlayer` (I). |
| `NetworkGameRulesEvent` | `payloads/NetworkGameRulesEvent.java` | `DOUBLE_REDOUBLE_DISABLED` (field 8), `AUTO_DOUBLE_RULE_ENABLED` (field 3). |

Projection `u(Card29DecisionMade)` maps `DecisionStage` → `DOUBLE`→`g.B(seat)`, `REDOUBLE`→`g.D(seat)`, `SINGLE_HAND`→`g.F(seat)` + `g.E(true)`.

---

## 5. Game State Machine (Phases & Deltas)

### 5.1 Phases (`Card29Phase`, referenced in `projection/b.java`)
`WAITING_FOR_PLAYERS` → `BIDDING` → `TRUMP_SELECTION` → `DOUBLE` → `REDOUBLE` → `PLAYING` → `HAND_COMPLETE` → `MATCH_COMPLETE`

Projection `H(Card29Snapshot)` branches on `phase`:
- `WAITING_FOR_PLAYERS` / handNumber <= 0 → return (pre-game).
- `PLAYING` / `HAND_COMPLETE` / `MATCH_COMPLETE` → `m()` then restore trick state via `O.b(...)` / `O.d(...)`.

### 5.2 Delta types (`Card29DeltaType`, static map `f71341a` in `projection/b.java`)
Dispatch is in `projection/b.java` method `e(o, Card29Delta, Card29DeltaPayload, l)` via the switch on `a.f71341a[...ordinal()]`:
| Ordinal | Delta type | Handler method | Meaning |
|---|---|---|---|
| 1 | `MATCH_STARTED` | `x(Card29DeltaPayload)` | New match starts; config + initial team score applied (`O.e(...)`). |
| 2 | `HAND_STARTED` | `w(o, Card29HandStarted, l)` | New hand: dealer seat set, hand number, player's hand dealt (`h(4)` card counts), `f71335k = false`. |
| 3 | `BID` | `q(o, Card29SeatBid)` | A seat bids/passes; validates `c5309gC.i() == bidSeat`. |
| 4 | `BIDDING_COMPLETE` | `r(o, Card29DeltaPayload)` | Bid winner seat confirmed (`bidWinner`). |
| 5 | `REDEAL` | `z(Card29Redeal)` | Trump-rejected redeal: new hands distributed (`Card29SeatCards`). |
| 6 | `TRUMP_SET` | `C(Card29DeltaPayload, l)` | Trump suit/nature stored; `f71334j` flag set if local player set it. |
| 7 | `CARDS_DEALT` | `t(l)` | Full hand dealt: `h(8)` card counts, seventh card separated, `f71335k` set. |
| 8–10 | `DOUBLE`/`REDOUBLE`/`SINGLE_HAND` | `u(Card29DeltaPayload.getDecision())` | Stake/single-hand decisions. |
| 11 | `TRUMP_REVEALED` | `B(o, Card29TrumpRevealed)` | Trump revealed to all. |
| 12 | `CARD_PLAYED` | `s(o, Card29PlayedCard)` | A card is played into the current trick; validated against local hand (`E(...).c().contains(card)`). |
| 13 | `PAIR_REVEALED` | `y(o, Card29DeltaPayload)` | King+Queen of trump revealed; modified bid checked. |
| 14 | `TRICK_RESOLVED` | `A(o, Card29TrickResolved)` | Trick winner + points + tricks-won updated; hand ends if tricks >= 8. |
| 15 | `HAND_COMPLETE` | `v(o, Card29HandResult)` | Hand result: points/tricks/score change; early-finish handling; remaining hands shown on forfeit. |

### 5.3 `EmptyEventType` client lifecycle events
`multiplayer/apis/EmptyEventType.java`: `CHECK_SINGLE_HAND`, `ALL_PLAYERS_PASSED`, `GET_NEXT_CARD_MOVE`, `ROUND_OVER`, `ACTIVATE_TRUMP_BUTTON`, `MOVE_SEVENTH_CARD_TO_NORMAL_CARD`, `SHOW_DEALT_HAND`.

---

## 6. Trick-Taking & Scoring

### 6.1 Playing a card
- `Card29PlayedCard` (seat + card) represents one card in the current trick.
- `CardMoveEvent` (`multiplayer/apis/CardMoveEvent.java`): `playerTurn` (V) + `isValidMove` (D) — the engine validates whether a played card is legal (follow-suit / trump rules live in the excluded engine layer `p045d6`/`F7`).
- `PlayerTurnEvent` (`multiplayer/apis/PlayerTurnEvent.java`): `playerLogicalName` (I) — whose turn it is.
- `projection/b.java` `s(o, Card29PlayedCard)`: appends `new V(seat, card, isTrumpRevealed)` to the current trick (`c5360vJ.P(...)`); rejects if the local player doesn't hold the card (`o(...,"myCard",...)` mismatch).
- Follow-suit validation error strings exist in `R.java`: `suit_lead_invalid_move`, `suit_trump_now_invalid_move`.

### 6.2 Trick resolution
- `Card29TrickResolved` (sharedentities, referenced in `projection/b.java` `A(...)`): `winnerSeat`, `points`, `pointsWon` (Card29TeamScore ns/ew), `tricksWon` (Card29TeamScore ns/ew).
- `projection/b.java` `A(o, Card29TrickResolved)`:
  - Verifies `trickWinner` and `trickPoints` match the local projection (mismatch → `ProjectionMismatch`).
  - Adds `pointsWon`/`tricksWon` to team totals via `O.d(...)`.
  - Hand ends when cumulative tricks `jS >= 8` OR (`SingleHand` mode and winner != the single-hand player).

### 6.3 Scoring model
| Class | File | Role |
|---|---|---|
| `Card29TeamScore` | sharedentities (referenced in `projection/b.java`) | `getNs()`, `getEw()` — North-South vs East-West team scores. |
| `Card29HandResult` | sharedentities (referenced in `projection/b.java` `v()`) | `getOutcome()` (Card29HandOutcome), `getScore()`, `getScoreChange()`, `getTricksWon()`, `getPointsWon()`, `getRemainingHands()`, `isEarlyFinish()`. |
| `Card29HandOutcome` | sharedentities | `SINGLE_HAND_CANCELLED`, `CANCELLED_TRUMP_NOT_REVEALED`, `BID_MADE`, `BID_FAILED`. |
| `Card29MatchConfig` | sharedentities (referenced in `projection/b.java` `p()`) | Match configuration used to build the game engine `G`/`x`. |

### 6.4 Set scoring
- `NetworkGameRulesEvent.GAMES_TO_WIN_SET` (field 7) — number of games to win a set.
- `projection/b.java` `K(Card29Snapshot)` and `v(...)` track `score` (ns/ew) and `scoreChange` via `O.e(...)`.
- `projection/b.java` `l(Card29HandResult)` — early-finish shortcut: if `!earlyFinish || tricks >= 8`, return false; otherwise hand is complete only if outcome is `BID_MADE` or `BID_FAILED`.

### 6.5 Round/set progression
- `NetworkStartNewGame` / `NetworkStartNewSet` (payloads) — empty messages signalling new game/set.
- `Card29Snapshot.getSeq()` — sequence used by projection to detect the current hand (`g(long)`, `H(...)`).

---

## 7. Edge Cases & Penalty / Reshuffle Rules

| Case | Source | Behaviour |
|---|---|---|
| **Trump rejected → redeal** | `projection/b.java` `z(Card29Redeal)`; `Card29RedealReason.TRUMP_REJECTED`; `TrumpRejectionEvent` (`multiplayer/apis/TrumpRejectionEvent.java`) | Invalid trump (`NO_CARD_BID_LOSER`, `ONE_7TH_CARD_BID_WINNER`) triggers redeal: new `Card29SeatCards` hands dealt to all seats (`O.c(...)` for local, `f71332h.d(...)` for others). |
| **All players pass at 16** | `ai/exception/Card29AllBidderPassedAt16Exception.java` | `Card29AllBidderPassedAt16Exception` thrown; `EmptyEventType.ALL_PLAYERS_PASSED`. |
| **Trump not revealed → hand cancelled** | `Card29HandOutcome.CANCELLED_TRUMP_NOT_REVEALED`; `projection/b.java` `k(Card29HandResult)` | Early finish with outcome `CANCELLED_TRUMP_NOT_REVEALED` or `SINGLE_HAND_CANCELLED` is treated as hand complete (`k()` returns true). |
| **Single hand cancelled** | `Card29HandOutcome.SINGLE_HAND_CANCELLED`; `NetworkSingleHandDecision` | Single-hand game cancelled early. |
| **Bid made / bid failed** | `Card29HandOutcome.BID_MADE`, `BID_FAILED` | Normal hand completion outcomes used by `l(Card29HandResult)`. |
| **Player auto-forfeited** | `payloads/NetworkPlayerAutoForfeited.java` (`playerId_`) | A player auto-forfeits; `projection/b.java` `v(...)` shows `remainingHands` for non-local seats on early finish. |
| **Player temporarily disconnected** | `payloads/NetworkPlayerTempDisconnected.java` (`playerId_`) | Temporary disconnect handling. |
| **Player reconnected** | `payloads/NetworkPlayerReconnected.java` (`playerId_`) | Reconnect resync via projection `H(Card29Snapshot)` / `b(Card29Snapshot)`. |
| **Mismatch / resync** | `projection/b.java` `G(ProjectionMismatch)`, `ProjectionMismatch.ResyncException` | Projection mismatches are tracked; after 2 mismatches (`f71337m < 2`) server values are rendered without verification. |
| **Reshuffle** | `R.java` reshuffle resources (`reshuffle_btn`, `reshuffle_label`, etc.) | UI reshuffle capability exists (referenced in resources), but reshuffle *logic* is in the excluded engine layer. |

---

## 8. Coin War (variant mode)

| Class | File | Role |
|---|---|---|
| `NetworkGameRulesEvent` | `payloads/NetworkGameRulesEvent.java` | `COIN_WAR_ENABLED` (field 9), `COIN_WAR_START_FROM_GAME` (field 10). |
| `CoinWarStageEvent` | `multiplayer/apis/CoinWarStageEvent.java` | `actorSeat`, `canMatch`, `canRaise`, `decidedAction`, `decidedSeat`, `exhaustedPlayerId`, `matchAmount`, `open`, `opening`, `potAdded`, `raiseAmount`, `settledStake`. |
| `NetworkCoinWarDecision` | `payloads/NetworkCoinWarDecision.java` | `playerId_`, `action_`, `stakeLevel_`, `gameIndex_`, `coinBalance_`, `timedOut_`. |
| `NetworkCoinWarSettlement` | `payloads/NetworkCoinWarSettlement.java` | `stakeLevel_`, `gameIndex_`, `openerPlayerId_`, `participatingPlayerIds_`, `phaseClosed_`, `exhaustedPlayerId_`, `voided_`. |
| `multiplayer/i.java` | `multiplayer/i.java` | `PUBLIC_ROOM_COIN_WAR` match type; `i.e(MatchType)` maps `MatchType.COIN_WAR` → `PUBLIC_ROOM_COIN_WAR`. |

---

## 9. Match / Screen Model

`com.zlevelapps.cardgame29.multiplayer.i` (`multiplayer/i.java`):
```java
enum i { MENU_SCREEN, OFFLINE, PRIVATE_ROOM, PUBLIC_ROOM, PUBLIC_ROOM_BEST_OF_N, PUBLIC_ROOM_COIN_WAR }
```
- `MENU_SCREEN` = main menu.
- `OFFLINE` / `PRIVATE_ROOM` / `PUBLIC_ROOM*` = in-game (game table).
- `h()` = true for any public room variant.

`MatchType` (sharedentities, referenced): `BEST_OF_N`, `COIN_WAR` (and others).

---

## 10. Class → Responsibility Index (com.zlevelapps only)

| Package / class | File | Responsibility |
|---|---|---|
| `payloads.NetworkCard29` / `.NetworkSuit` / `.NetworkCardNumber29` | `payloads/*.java` | Card, suit, rank data model (32-card deck). |
| `payloads.NetworkCards` | `payloads/NetworkCards.java` | Hand (list of cards). |
| `payloads.NetworkBidPlayerTurn` (+ `.BidTurnCommand`) | `payloads/NetworkBidPlayerTurn.java` | Bid turn: PASS/BID + amount. |
| `payloads.NetworkTrump` / `.NetworkTrumpNature` / `.NetworkTrumpInvalidReason` | `payloads/*.java` | Trump suit, nature (Normal/SeventhCard/NoTrump), invalid reasons. |
| `payloads.NetworkGameRulesEvent` | `payloads/NetworkGameRulesEvent.java` | Rule toggles: half-bid, auto-bid-16, bid-winner, double/redouble, coin war, games-to-win-set. |
| `payloads.NetworkDoubleEvent` / `.NetworkRedoubleEvent` / `.NetworkSingleHandDecision` | `payloads/*.java` | Double, redouble, single-hand decisions. |
| `multiplayer.apis.Bid` / `.BidEvent` / `.BidWinnerEvent` | `multiplayer/apis/*.java` | Client bid model + bid events. |
| `multiplayer.apis.BiddingStartEvent` | `multiplayer/apis/BiddingStartEvent.java` | First 4 cards dealt before bidding. |
| `multiplayer.apis.PairRevealEvent` / `.RevealTrumpEvent` / `.SeventhCardRevealEvent` / `.TrumpRejectionEvent` | `multiplayer/apis/*.java` | Pair/trump reveal/rejection events. |
| `multiplayer.apis.CardMoveEvent` / `.PlayerTurnEvent` / `.GreyLosingCardsEvent` | `multiplayer/apis/*.java` | Card played validation, turn order, losing-cards highlight. |
| `multiplayer.apis.DecisionMadeEvent` / `.SingleHandStageOver` | `multiplayer/apis/*.java` | Double/redouble/single-hand decisions. |
| `multiplayer.apis.EmptyEventType` | `multiplayer/apis/EmptyEventType.java` | Client lifecycle events (all-passed, round over, etc.). |
| `multiplayer.apis.CoinWarStageEvent` | `multiplayer/apis/CoinWarStageEvent.java` | Coin War betting stage. |
| `multiplayerserver.projection.b` | `multiplayerserver/projection/b.java` | **Core state machine**: projects `Card29Delta`/`Card29Snapshot` into local game state; handles all 15 delta types; tracks bids, trump, tricks, points, scores, redeals, hand/set completion. |
| `ai.exception.Card29GenericException` / `.Card29AllBidderPassedAt16Exception` | `ai/exception/*.java` | Game exceptions (all-passed-at-16). |
| `multiplayer.i` | `multiplayer/i.java` | Screen/match-type enum. |
