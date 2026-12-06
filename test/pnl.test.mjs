import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeApiTrade, computeStats, buildTrips, fillsCsv, tripsCsv, rangeBounds } from "../src/pnl.js";

const page = JSON.parse(fs.readFileSync(new URL("./fixtures/api_trades_xagent_2026-12-06.json", import.meta.url)));
const fills = page.dataList.map(normalizeApiTrade);

test("event-based realized PnL equals collateral cash flow over closed trips", () => {
  const { trips } = buildTrips(fills);
  for (const t of trips) {
    const cash = t.returned - t.deposited;
    assert.ok(Math.abs(cash - t.net) < 0.05 + 0.01 * t.legs, `trip ${t.openSig.slice(0, 8)} cash ${cash} vs net ${t.net}`);
  }
});

test("hand-built example", () => {
  const f = (o) => ({ owner: "W", positionKey: "P", market: "SOL", side: "long", orderType: "Market", borrowFee: 0, liquidationFee: 0, pnl: 0, price: 100, ...o });
  const xs = [
    f({ sig: "a", time: 100, action: "Increase", sizeUsd: 1000, collateralUsdDelta: -100, fee: 0.7 }),
    f({ sig: "b", time: 200, action: "Decrease", sizeUsd: 500, collateralUsdDelta: 60, pnl: 10, fee: 0.4 }),
    f({ sig: "c", time: 300, action: "Decrease", sizeUsd: 500, collateralUsdDelta: 0, pnl: -40, fee: 1.5, orderType: "Liquidation", liquidationFee: 1 }),
  ];
  const all = computeStats(xs);
  assert.equal(all.total.realized.toFixed(2), (10 - 40 - 0.7 - 0.4 - 1.5).toFixed(2));
  assert.equal(all.tripCount, 1);
  assert.equal(all.total.liquidations, 1);
  assert.equal(all.winRate, 0);
  assert.equal(all.total.volume, 2000);
  const r = computeStats(xs, 150, 250);
  assert.equal(r.total.realized.toFixed(2), (10 - 0.4).toFixed(2));
  assert.equal(r.tripCount, 0);
  assert.equal(r.byMarket["SOL long"].fills, 1);
});

test("csv export has a header and one row per fill", () => {
  const c = fillsCsv(fills).split("\n");
  assert.equal(c.length, fills.length + 1);
  assert.ok(c[0].startsWith("time_utc,owner"));
  const t = tripsCsv(buildTrips(fills).trips).split("\n");
  assert.ok(t.length >= 2);
});

test("range bounds", () => {
  assert.deepEqual(rangeBounds("24h", 1000000), { from: 1000000 - 86400, to: null });
  assert.deepEqual(rangeBounds("all", 1000000), { from: null, to: null });
  assert.deepEqual(rangeBounds("custom", 1, { from: 5, to: 9 }), { from: 5, to: 9 });
});
