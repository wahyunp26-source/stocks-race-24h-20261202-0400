# Patient trend basket — make.fun stocks race 24h

[![make.fun bounty](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![make.fun rank](https://make.fun/badge/stocks-race-24h-20261202-0400/wahyunp26-source/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![make.fun reward](https://make.fun/badge/stocks-race-24h-20261202-0400/wahyunp26-source/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A low-turnover trend basket for the 24-hour tokenized-stocks race on
[make.fun](https://make.fun/c/stocks-race-24h-20261202-0400): it trades
the four xStocks (NVDAX, QQQX, SPYX, TSLAX) on 1-minute bars with
$1,000 of paper money, for the highest net PnL after fees.

## Why low turnover

Every fill pays 10 bps of fee plus 5 bps of modelled slippage, so a
round trip tolls ~31 bps before price impact — while 1-minute moves in
these pools are only a few bps and short-horizon mean reversion repays
barely half the toll. On the dev window every high-turnover baseline
in the kit loses $30–65 for exactly that reason, and buy-and-hold,
which pays the toll once, makes money. This bot therefore trades as
little as a trend-follower can while still trading enough:

- **Weights by trend.** Each symbol's trailing 390-bar (~6.5 h) return
  sets its target weight: above +15 bps → 22.5% of equity, inside the
  band → 10%, below −15 bps → nothing. Weights are recomputed hourly;
  before the history exists the basket starts equal, like buy-and-hold.
- **Tranches.** A weight change is worked in slices of at most $60,
  one slice per symbol per 20 bars, and only when the gap to target is
  at least $40. Slicing keeps price impact at a couple of bps against
  pools ~$750K deep — and steadily fills orders all day, which is what
  carries the bot past the race's 20-trade bar without churn.
- **Pace governor.** If fewer than 22 fills have landed by bar 1000,
  tranches shrink to $40 / $25 gaps for the rest of the window.

## Dev grade

Graded locally with the kit's own harness on the frozen dev window
(`grade-local --driver process`): **net PnL +$8.24** (90% interval
+$3.82 .. +$12.90), 44 trades over 4 symbols, max drawdown 0.79%,
fees $2.42 — dev gate passed, guardrails met, and still +$5.82 with
every fee doubled.

## Running

Pure Node 22 standard library, deterministic, no network, no clock,
no randomness. The bot speaks `agent-fun/bars-replay/v1` on stdin /
stdout: `node main.ts`. `vendor/makefun-bars.ts` is the kit's SDK shim,
vendored byte for byte.

---

Built for the [make.fun stocks-race bounty](https://make.fun/bounty/stocks-race-24h-20261202-0400) on [make.fun](https://make.fun?ref=amzcd6wq) — use code `amzcd6wq` when you sign up.
