import test from "node:test";
import assert from "node:assert/strict";
import { fetchApiTrades } from "../src/sources.js";

// Fake Jupiter API that rejects pages larger than `cap` rows, like Dec 2026 (cap 100).
function fakeApi(total, cap) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const start = +u.searchParams.get("start"), end = +u.searchParams.get("end");
    calls.push([start, end]);
    if (!(start < end) || end - start > cap) return { ok: false, status: 400, headers: new Headers(), json: async () => ({}) };
    const rows = [];
    for (let i = start; i < Math.min(end, total); i++) rows.push({ txHash: "sig" + i, positionPubkey: "P", action: "Increase", size: "1", createdTime: 1000 - i, mint: "So11111111111111111111111111111111111111112", side: "long", orderType: "Market", owner: "W" });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ dataList: rows, count: total }) };
  };
  return calls;
}

test("pages through history with Jupiter's 100-row page cap", async () => {
  const calls = fakeApi(250, 100);
  const r = await fetchApiTrades("W");
  assert.equal(r.fills.length, 250);
  assert.equal(r.count, 250);
  assert.equal(new Set(r.fills.map((f) => f.sig)).size, 250);
  assert.ok(calls.every(([s, e]) => e - s <= 100));
});

test("adapts if the page cap shrinks again", async () => {
  fakeApi(120, 40);
  const r = await fetchApiTrades("W");
  assert.equal(r.fills.length, 120);
});

test("wallet with no trades", async () => {
  fakeApi(0, 100);
  const r = await fetchApiTrades("W");
  assert.equal(r.fills.length, 0);
});
