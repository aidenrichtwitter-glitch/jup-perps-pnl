import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { decodeTransactionEvents, eventsToFills } from "../src/decoder.js";
import { b58decode, b58encode, isValidSolanaAddress } from "../src/base58.js";

const txs = JSON.parse(fs.readFileSync(new URL("./fixtures/txs.json", import.meta.url)));
const expected = JSON.parse(fs.readFileSync(new URL("./fixtures/api_expected.json", import.meta.url)));

test("base58 round trip", () => {
  for (const a of ["8xRJTLyo3EYFTxFqNGxuiWeCjjiSLuCVmpmpuHXagent", "11111111111111111111111111111111", "So11111111111111111111111111111111111111112"]) {
    assert.equal(b58encode(b58decode(a)), a);
    assert.ok(isValidSolanaAddress(a));
  }
  assert.ok(!isValidSolanaAddress("hello"));
  assert.ok(!isValidSolanaAddress("0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"));
});

test("every recorded fill decodes and matches Jupiter's API to the cent", () => {
  assert.equal(expected.length, 8);
  for (const e of expected) {
    const tx = txs[e.txHash];
    assert.ok(tx, `fixture for ${e.txHash}`);
    const fills = eventsToFills(tx, e.owner);
    assert.equal(fills.length, 1, e.txHash);
    const f = fills[0];
    assert.equal(f.action, e.action);
    assert.equal(f.orderType, e.orderType, e.txHash);
    assert.equal(f.side, e.side);
    assert.equal(f.market + "-PERP", e.positionName);
    assert.equal(f.positionKey, e.positionPubkey);
    const close = (a, b, tol = 0.006) => assert.ok(Math.abs(a - Number(b || 0)) <= tol, `${a} vs ${b} (${e.txHash.slice(0, 8)})`);
    close(f.sizeUsd, e.size);
    close(f.price, e.price);
    close(f.collateralUsdDelta, e.collateralUsdDelta);
    close(f.pnl, e.pnl);
    close(f.fee, e.fee);
    close(f.borrowFee, e.borrowFee);
    close(f.liquidationFee, e.liquidationFee);
  }
});

test("owner filter excludes other wallets", () => {
  const e = expected[0];
  assert.equal(eventsToFills(txs[e.txHash], "11111111111111111111111111111111").length, 0);
});

test("non-perps transaction yields no events", () => {
  const known = new Set(expected.map((e) => e.txHash));
  const other = Object.entries(txs).find(([s]) => !known.has(s));
  assert.ok(other);
  assert.equal(decodeTransactionEvents(other[1]).length, 0);
});

test("failed transactions are ignored", () => {
  const e = expected[0];
  const t = structuredClone(txs[e.txHash]);
  t.meta.err = { InstructionError: [0, "Custom"] };
  assert.equal(decodeTransactionEvents(t).length, 0);
});

test("legacy (2024 - Apr 2025) shorter event layouts decode and match the API", () => {
  const ltx = JSON.parse(fs.readFileSync(new URL("./fixtures/txs_legacy.json", import.meta.url)));
  const lexp = JSON.parse(fs.readFileSync(new URL("./fixtures/api_expected_legacy.json", import.meta.url)));
  assert.equal(lexp.length, 3);
  for (const e of lexp) {
    const [f] = eventsToFills(ltx[e.txHash], e.owner);
    assert.ok(f, e.txHash);
    assert.equal(f.action, e.action);
    assert.equal(f.side, e.side);
    for (const [a, b] of [[f.sizeUsd, e.size], [f.price, e.price], [f.collateralUsdDelta, e.collateralUsdDelta], [f.pnl, e.pnl || 0], [f.fee, e.fee]])
      assert.ok(Math.abs(a - Number(b)) <= 0.006, `${a} vs ${b}`);
  }
});
