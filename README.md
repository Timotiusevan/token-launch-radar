# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Timotiusevan/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Timotiusevan/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar that ranks pre-token DeFi protocols by implied launch value, with a seven-step farm plan for each. It reads a sealed DefiLlama snapshot, scores every rankable protocol from the snapshot's own figures, and writes a static dashboard, a ranked board, and a dossier.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Output: `board.json` (the ranked board), `data.js` (the dashboard's dataset), `dashboard/` (the static radar page), `screenshots/` (board, detail, filtered) and `dossier.json`.

## The model

`lib/model.ts` scores every rankable protocol with one function, from the snapshot's own figures:

```
implied value = TVL × category multiple × growth multiplier × maturity multiplier × chain factor
```

- **Category multiple:** the median market-cap-to-TVL ratio of the live-token protocols in the same category (at least 3), clamped to 0.05–1.50; thin categories take the snapshot-wide median.
- **Growth multiplier:** 1 + (7-day TVL change, clamped to −60…+120%) × 0.5.
- **Maturity multiplier:** 0.6 + (days listed, capped at 1095) / 1095 × 0.4; unknown listing date counts as 365 days.
- **Chain factor:** 1 + 0.1 × ln(chains, capped at 12).

A protocol is rankable when it records no token and is not a wrapped, staked or bridged product of a token that already trades, an exchange, or a versioned pool. The watchlist is the floor — every slug it names is ranked — and the board continues below the floor to every other rankable protocol, so the radar finds launches before they reach the floor.

Each board row carries a seven-step farm plan with a cost and a time, derived from the protocol's own category, chains, TVL and age. Nothing in the model, the board or the dashboard is a hand-kept list of protocol names.

## Layout

- `main.ts` — reads the snapshot, writes the board, data, dashboard, screenshots and dossier.
- `lib/model.ts` — the model, the farm plans, the board checks and the snapshot parser.
- `vendor/makefun-board.ts` — the kit's dossier builder, copied byte-for-byte from the kit.
- `dashboard/` — `index.html`, `app.css`, `app.js`: the static radar page. Board, per-protocol detail view, search, category and chain filters, sorting, watchlist-only toggle, and a separate live-token view. Deep links: `#detail=<slug>`, `#category=<name>`, `#chain=<name>`, `#q=<text>`, `#view=live`, `#watchlist=1`.
- `screenshots/` — board, detail, filtered.

## Honest limits

- "Records no token" is DefiLlama's record, not proof: a protocol may have a token the record does not carry.
- An implied value is this radar's own claim, computed from the snapshot's figures. It is not a prediction of a launch, a price, or a payout.
- The snapshot is frozen at 2026-11-14; the radar does not fetch live data.

---

<sub>Entered on [make.fun](https://make.fun/?ref=t7hvxpht&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
