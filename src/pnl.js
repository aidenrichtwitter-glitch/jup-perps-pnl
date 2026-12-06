// Pure PnL math. No DOM, no network. Works on the shared "fill" schema.
//
// Realized PnL (net) for a time range =
//   sum(gross pnl of every Decrease/Liquidation fill in range)
//   - sum(fees of every fill in range: open, close, borrow, price impact, liquidation)
// Over a fully closed position this equals collateral returned - collateral deposited
// (verified against Jupiter's own collateralUsdDelta values).

const n = (v) => {
  if (v === null || v === undefined || v === "") return 0;
  const x = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(x) ? x : 0;
};

export function marketFromName(name, mint) {
  if (name) return String(name).replace(/-PERP$/i, "");
  return { So11111111111111111111111111111111111111112: "SOL", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC" }[mint] || "?";
}

// Jupiter perps-api /v1/trades row -> fill
export function normalizeApiTrade(r) {
  return {
    sig: r.txHash,
    time: Number(r.createdTime),
    owner: r.owner,
    positionKey: r.positionPubkey,
    market: marketFromName(r.positionName, r.mint),
    side: r.side,
    action: r.action,
    orderType: r.orderType,
    sizeUsd: n(r.size),
    price: n(r.price),
    collateralUsdDelta: n(r.collateralUsdDelta),
    pnl: r.action === "Decrease" ? n(r.pnl) : 0,
    fee: n(r.fee),
    borrowFee: n(r.borrowFee),
    liquidationFee: n(r.liquidationFee),
    source: "api",
  };
}

export function sortFills(fills) {
  return [...fills].sort((a, b) => a.time - b.time || (a.action === "Increase" ? -1 : 1) - (b.action === "Increase" ? -1 : 1));
}

export function dedupeFills(fills) {
  const seen = new Set();
  const out = [];
  for (const f of fills) {
    const k = `${f.sig}|${f.positionKey}|${f.action}|${f.sizeUsd.toFixed(2)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

// Group fills into round trips (open -> fully closed) per position account.
export function buildTrips(fills) {
  const open = new Map();
  const trips = [];
  for (const f of sortFills(fills)) {
    const key = `${f.owner}|${f.positionKey}`;
    let t = open.get(key);
    if (f.action === "Increase") {
      if (!t) {
        t = { owner: f.owner, positionKey: f.positionKey, market: f.market, side: f.side, openTime: f.time, closeTime: null,
          fills: [], size: 0, maxSize: 0, deposited: 0, returned: 0, grossPnl: 0, fees: 0, borrowFees: 0, liquidated: false,
          entryNotional: 0, entrySize: 0, exitNotional: 0, exitSize: 0, openSig: f.sig, closeSig: null };
        open.set(key, t);
      }
      t.fills.push(f);
      t.size += f.sizeUsd; t.maxSize = Math.max(t.maxSize, t.size);
      t.deposited += Math.max(0, -f.collateralUsdDelta);
      t.fees += f.fee; t.borrowFees += f.borrowFee;
      t.entryNotional += f.sizeUsd * f.price; t.entrySize += f.sizeUsd;
    } else {
      if (!t) continue; // close for a position opened before our history window
      t.fills.push(f);
      t.size -= f.sizeUsd;
      t.returned += Math.max(0, f.collateralUsdDelta);
      t.grossPnl += f.pnl; t.fees += f.fee; t.borrowFees += f.borrowFee;
      t.exitNotional += f.sizeUsd * f.price; t.exitSize += f.sizeUsd;
      if (f.orderType === "Liquidation") t.liquidated = true;
      if (t.size < 0.5 || f.orderType === "Liquidation") {
        t.closeTime = f.time; t.closeSig = f.sig; t.size = 0;
        finalizeTrip(t);
        trips.push(t);
        open.delete(key);
      }
    }
  }
  const stillOpen = [...open.values()].map((t) => finalizeTrip(t));
  return { trips, open: stillOpen };
}

function finalizeTrip(t) {
  t.net = t.grossPnl - t.fees;
  t.avgEntry = t.entrySize ? t.entryNotional / t.entrySize : 0;
  t.avgExit = t.exitSize ? t.exitNotional / t.exitSize : 0;
  t.legs = t.fills.length;
  return t;
}

function blank() {
  return { realized: 0, grossPnl: 0, fees: 0, borrowFees: 0, liquidationFees: 0, volume: 0, fills: 0, opens: 0, closes: 0, liquidations: 0 };
}
function add(acc, f) {
  acc.fills++;
  acc.volume += f.sizeUsd;
  acc.fees += f.fee;
  acc.borrowFees += f.borrowFee;
  acc.liquidationFees += f.liquidationFee;
  if (f.action === "Decrease") {
    acc.grossPnl += f.pnl;
    acc.closes++;
    if (f.orderType === "Liquidation") acc.liquidations++;
  } else acc.opens++;
  acc.realized = acc.grossPnl - acc.fees;
}

export function inRange(t, from, to) {
  return (from == null || t >= from) && (to == null || t < to);
}

// from/to are unix seconds (to exclusive); null = unbounded.
export function computeStats(fills, from = null, to = null) {
  const sorted = sortFills(fills);
  const sel = sorted.filter((f) => inRange(f.time, from, to));
  const total = blank();
  const byMarket = {};
  for (const f of sel) {
    add(total, f);
    const k = `${f.market} ${f.side}`;
    add((byMarket[k] ||= blank()), f);
  }
  const { trips } = buildTrips(sorted);
  const closed = trips.filter((t) => inRange(t.closeTime, from, to));
  const wins = closed.filter((t) => t.net > 0).length;
  const series = [];
  let cum = 0;
  for (const f of sel) {
    const d = (f.action === "Decrease" ? f.pnl : 0) - f.fee;
    cum += d;
    series.push({ t: f.time, v: cum });
  }
  const best = closed.reduce((m, t) => (m == null || t.net > m.net ? t : m), null);
  const worst = closed.reduce((m, t) => (m == null || t.net < m.net ? t : m), null);
  return {
    from, to, total, byMarket, series,
    trips: closed,
    tripCount: closed.length,
    wins, losses: closed.length - wins,
    winRate: closed.length ? wins / closed.length : null,
    tripsNet: closed.reduce((s, t) => s + t.net, 0),
    best, worst,
  };
}

export const RANGES = {
  "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400, "90d": 90 * 86400, all: null,
};
export function rangeBounds(key, now = Math.floor(Date.now() / 1000), custom = {}) {
  if (key === "custom") return { from: custom.from ?? null, to: custom.to ?? null };
  const s = RANGES[key];
  return { from: s == null ? null : now - s, to: null };
}

// --- CSV ---
const esc = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(rows, cols) {
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(typeof r[c] === "number" ? +r[c].toFixed(6) : r[c])).join(","))].join("\n");
}
export function fillsCsv(fills) {
  const rows = sortFills(fills).map((f) => ({ ...f, time_utc: new Date(f.time * 1000).toISOString(), net: (f.action === "Decrease" ? f.pnl : 0) - f.fee }));
  return toCsv(rows, ["time_utc", "owner", "market", "side", "action", "orderType", "sizeUsd", "price", "collateralUsdDelta", "pnl", "fee", "borrowFee", "liquidationFee", "net", "positionKey", "sig", "source"]);
}
export function tripsCsv(trips) {
  const rows = trips.map((t) => ({ ...t, open_utc: new Date(t.openTime * 1000).toISOString(), close_utc: t.closeTime ? new Date(t.closeTime * 1000).toISOString() : "" }));
  return toCsv(rows, ["open_utc", "close_utc", "owner", "market", "side", "legs", "maxSize", "avgEntry", "avgExit", "deposited", "returned", "grossPnl", "fees", "borrowFees", "net", "liquidated", "positionKey", "openSig", "closeSig"]);
}
