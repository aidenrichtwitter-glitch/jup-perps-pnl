import test from "node:test";
import assert from "node:assert/strict";
import { positionPdas, isOnCurve } from "../src/pda.js";
import { b58decode } from "../src/base58.js";

test("derives the position accounts seen in real trade history", async () => {
  const a = await positionPdas("8xRJTLyo3EYFTxFqNGxuiWeCjjiSLuCVmpmpuHXagent");
  assert.equal(a.find((p) => p.market === "SOL" && p.side === "long").address, "HX2cCqDE6ojkQwW93GMtrkzrAvjeSPJoG7oyKnmoRJCt");
  const b = await positionPdas("t8aJfQaBoLUvFREb8vPkwRZstJz8iHDDo35SuQ9qMFW");
  const get = (m, c, s) => b.find((p) => p.market === m && p.collateral === c && p.side === s).address;
  assert.equal(get("SOL", "SOL", "long"), "86f8XRpQCVFXZ6AtbjFpVeH2tnSodmaJHph9qxprgKC5");
  assert.equal(get("SOL", "USDC", "short"), "67nXNrBgQHFqUo9Lfis7LmnYwdK4Aheo1d7eRVFAcYGh");
  assert.equal(get("SOL", "USDT", "short"), "6NpyWVjhstjLCq5DDZc9tNCyMqd3XbLvMKcipWo9waQJ");
  assert.equal(get("BTC", "BTC", "long"), "88V1A7FheB2FCUc6PCM3cgwhBH9e7Xpzv1MGEQve2YaT");
  assert.equal(get("BTC", "USDC", "short"), "6z7X8pDZMsSiisXL6CrR7ZNzTAeK1eWgh2aAsP3DVtNe");
  assert.equal(get("BTC", "USDT", "short"), "A5RGUYbwdS4tQq9F8EUuKt3Li8rVGAicHPHZoXakiMGB");
  assert.equal(b.length, 9);
});

test("wallet addresses are on-curve, PDAs are not", () => {
  assert.ok(isOnCurve(b58decode("8xRJTLyo3EYFTxFqNGxuiWeCjjiSLuCVmpmpuHXagent")));
  assert.ok(!isOnCurve(b58decode("HX2cCqDE6ojkQwW93GMtrkzrAvjeSPJoG7oyKnmoRJCt")));
});
