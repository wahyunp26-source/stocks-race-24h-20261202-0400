// Patient trend basket for the stocks-race-24h-20261202-0400 bounty (agent-fun/bars-replay/v1).
//
// What the dev window taught, in numbers: every fill pays 10 bps of fee and 5 bps of
// modelled slippage, so a round trip tolls ~31 bps before impact, while 1-minute moves
// in these pools are only a few bps and deviations from a short mean repay barely half
// the toll on average. Every high-turnover baseline in the kit loses $30-65 on the dev
// window for exactly that reason, and buy-and-hold, which pays the toll once, makes
// money. So this bot trades as little as a trend-follower can while still trading
// enough: it holds a basket of the four xStocks, tilts the weights by each symbol's
// trailing ~6.5-hour return, and rebalances at most once an hour, in small tranches.
//
//   - Weights: a symbol whose trailing TREND_BARS return is above +BAND bps carries
//     FULL_W of equity, one inside the band carries HALF_W, one below -BAND carries
//     nothing. Before enough history exists every symbol carries FULL_W: the basket
//     starts equal, like buy-and-hold, and the tilts arrive as the window speaks.
//   - Tranches: a weight change is worked in slices of at most TRANCHE dollars, one
//     slice per symbol per TRANCHE_GAP bars, and only when the gap to the target is at
//     least MIN_TRADE dollars. Slicing keeps any single fill's price impact at a couple
//     of bps against pools three quarters of a million dollars deep, and it is also
//     what carries the bot past the race window's 20-filled-trades bar without churn:
//     building and trimming four positions in slices fills orders steadily all day.
//   - Pace governor: fills are counted as they land. If by seq 1000 the count is still
//     under 22, tranches shrink (TRANCHE 40, MIN_TRADE 25) for the rest of the window,
//     so the remaining rebalances slice thinner and the bar is met with room to spare.
//   - Sells never fund the same reply's buys (the replay settles them at the same
//     open), so a reply's buys are budgeted against the cash in hand, sells first.
//
// Everything that decides an order is float64 + - * / over the closes, or bigint over
// the account the harness reports: no clock, no randomness, no environment, so two
// runs over the same bars answer byte for byte the same.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

/** Trailing bars in the trend score (~6.5 hours of 1-minute bars). */
const TREND_BARS = 390;
/** Recompute target weights every this many bars. */
const REBAL_EVERY = 60;
/** Trend band in bps: above it full weight, below its negative no weight, inside half. */
const BAND_BPS = 15;
/** Equity weight of a symbol in favour / in the band. */
const FULL_W = 0.225;
const HALF_W = 0.1;
/** Largest slice of a weight change worked in one order, in quote units ($60). */
const TRANCHE_QUOTE_UNITS = 60_000_000n;
/** Bars between two slices in the same symbol. */
const TRANCHE_GAP = 20;
/** Smallest target gap, in quote units ($40), worth an order. */
const MIN_TRADE_QUOTE_UNITS = 40_000_000n;
/** Governor's thinner slicing once it engages. */
const GOVERNOR_TRANCHE_QUOTE_UNITS = 40_000_000n;
const GOVERNOR_MIN_TRADE_QUOTE_UNITS = 25_000_000n;
/** Governor: from this seq, under this many fills, slice thinner. */
const GOVERNOR_SEQ = 1000;
const GOVERNOR_FILLS = 22;
/** Slippage cap on every order: fills sit at the next open, a minute from the close. */
const SLIPPAGE_BPS = 100;
/** First seq orders may be sent on (let the first closes land). */
const START_SEQ = 10;
/** Last seq a fresh buy may be sent on: later buys only pay the toll to the flatten. */
const LAST_BUY_SEQ = 1400;

interface Track {
  closes: number[];
  target: number;
  lastSliceSeq: number;
}

const tracks = new Map<string, Track>();
let filledTrades = 0;

function trackFor(symbol: string): Track {
  let t = tracks.get(symbol);
  if (t === undefined) {
    t = { closes: [], target: FULL_W, lastSliceSeq: -1_000_000 };
    tracks.set(symbol, t);
  }
  return t;
}

await runBars({
  onBatch(state: BarsState, batch) {
    for (const fill of batch.fills) if (fill.status === 'filled') filledTrades++;
    for (const bar of batch.bars) {
      const t = trackFor(bar.symbol);
      t.closes.push(Number(bar.c));
      if (t.closes.length > TREND_BARS + 1) t.closes.shift();
    }
    if (state.warmingUp || state.seq < START_SEQ) return [];

    // Retarget on schedule once every symbol's trend history exists.
    if (state.seq % REBAL_EVERY === 0 && state.seq >= TREND_BARS) {
      for (const { symbol } of state.hello.symbols) {
        const t = trackFor(symbol);
        if (t.closes.length <= TREND_BARS) continue;
        const past = t.closes[t.closes.length - 1 - TREND_BARS]!;
        const now = t.closes[t.closes.length - 1]!;
        const scoreBps = (now / past - 1) * 10_000;
        t.target = scoreBps > BAND_BPS ? FULL_W : scoreBps > -BAND_BPS ? HALF_W : 0;
      }
    }

    const governed = state.seq >= GOVERNOR_SEQ && filledTrades < GOVERNOR_FILLS;
    const trancheCap = governed ? GOVERNOR_TRANCHE_QUOTE_UNITS : TRANCHE_QUOTE_UNITS;
    const minTrade = governed ? GOVERNOR_MIN_TRADE_QUOTE_UNITS : MIN_TRADE_QUOTE_UNITS;
    const equity = state.equity;

    const sells: SellInput[] = [];
    const buys: BuyInput[] = [];
    for (const { symbol } of state.hello.symbols) {
      const t = trackFor(symbol);
      if (state.seq - t.lastSliceSeq < TRANCHE_GAP) continue;
      const held = state.positions.get(symbol);
      const have = held === undefined ? 0n : state.value(symbol, held.qty);
      const want = BigInt(Math.round(t.target * Number(equity)));
      const diff = want - have;
      if (diff >= minTrade && state.seq <= LAST_BUY_SEQ) {
        let slice = diff < trancheCap ? diff : trancheCap;
        if (slice >= BigInt(state.hello.fees.min_notional_quote_units)) {
          buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: SLIPPAGE_BPS });
          t.lastSliceSeq = state.seq;
        }
      } else if (diff <= -minTrade && held !== undefined) {
        // Sell a tranche's worth, or the whole position when the rest would be dust.
        let qty = (held.qty * trancheCap) / have;
        if (qty > held.qty) qty = held.qty;
        if (held.qty - qty > 0n && state.value(symbol, held.qty - qty) < minTrade) qty = held.qty;
        if (qty > 0n) {
          sells.push({ side: 'sell', symbol, qty, max_slippage_bps: SLIPPAGE_BPS });
          t.lastSliceSeq = state.seq;
        }
      }
    }

    let orders: (SellInput | BuyInput)[] = [...sells, ...buys];
    if (orders.length > state.hello.caps.max_orders_per_bar) orders = orders.slice(0, state.hello.caps.max_orders_per_bar);
    let spent = 0n;
    const kept: (SellInput | BuyInput)[] = [];
    for (const o of orders) {
      if (o.side === 'buy') {
        if (spent + o.notional_quote_units > state.cash) continue;
        spent += o.notional_quote_units;
      }
      kept.push(o);
    }
    return kept;
  },
});
