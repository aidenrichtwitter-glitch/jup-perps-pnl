// Decodes Jupiter Perpetuals Anchor CPI events from a Solana transaction
// (getTransaction response, encoding "jsonParsed" or "json").
// Layouts follow the public Jupiter Perpetuals IDL
// (github.com/julianfssen/jupiter-perps-anchor-idl-parsing, idl v0.1.0).
import { b58decode, b58encode } from "./base58.js";

export const PERPS_PROGRAM = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu";
// Anchor emit_cpi! tag: sha256("anchor:event")[0..8] as little-endian u64
const EMIT_CPI_TAG = "e445a52e51cb9a1d";

export const MINTS = {
  So11111111111111111111111111111111111111112: "SOL",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY5wnkHJLSRCsXmd: "USDT",
};
export const CUSTODIES = {
  "7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz": "SOL",
  AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn: "ETH",
  "5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm": "BTC",
  G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa: "USDC",
  "4vkNeXiYEUizLdrpdPS1eC2mccyM4NUPRtERrk6ZETkk": "USDT",
};

// field types: pk, u8, bool, u64, i64, opt_u64, opt_pk
const F = (s) => s.split(",").map((x) => x.trim().split(":"));
const EVENTS = {
  f5715534d6bb9984: ["IncreasePositionEvent", F(
    "positionKey:pk,positionSide:u8,positionCustody:pk,positionCollateralCustody:pk,positionSizeUsd:u64,positionMint:pk,positionRequestKey:pk,positionRequestMint:pk,positionRequestChange:u8,positionRequestType:u8,positionRequestCollateralDelta:u64,owner:pk,pool:pk,sizeUsdDelta:u64,collateralUsdDelta:u64,collateralTokenDelta:u64,price:u64,priceSlippage:opt_u64,feeToken:u64,feeUsd:u64,openTime:i64,referral:opt_pk,positionFeeUsd:u64,fundingFeeUsd:u64,priceImpactFeeUsd:u64")],
  "409c2b4a6d83107f": ["DecreasePositionEvent", F(
    "positionKey:pk,positionSide:u8,positionCustody:pk,positionCollateralCustody:pk,positionSizeUsd:u64,positionMint:pk,positionRequestKey:pk,positionRequestMint:pk,positionRequestChange:u8,positionRequestType:u8,hasProfit:bool,pnlDelta:u64,owner:pk,pool:pk,sizeUsdDelta:u64,transferAmountUsd:u64,transferToken:opt_u64,price:u64,priceSlippage:opt_u64,feeUsd:u64,openTime:i64,referral:opt_pk,positionFeeUsd:u64,fundingFeeUsd:u64,priceImpactFeeUsd:u64,originalPositionCollateralUsd:u64,positionCollateralUsd:u64,positionOpenTime:i64,positionPrice:u64")],
  "806547a880485654": ["LiquidateFullPositionEvent", F(
    "positionKey:pk,positionSide:u8,positionCustody:pk,positionCollateralCustody:pk,positionCollateralMint:pk,positionMint:pk,positionSizeUsd:u64,hasProfit:bool,pnlDelta:u64,owner:pk,pool:pk,transferAmountUsd:u64,transferToken:u64,price:u64,feeUsd:u64,liquidationFeeUsd:u64,openTime:i64,positionFeeUsd:u64,fundingFeeUsd:u64,priceImpactFeeUsd:u64,originalPositionCollateralUsd:u64,positionCollateralUsd:u64,positionOpenTime:i64,positionPrice:u64")],
  cdec3904d16a5745: ["InstantIncreasePositionEvent", F(
    "positionKey:pk,positionSide:u8,positionCustody:pk,positionCollateralCustody:pk,positionSizeUsd:u64,positionMint:pk,owner:pk,pool:pk,sizeUsdDelta:u64,collateralUsdDelta:u64,collateralTokenDelta:u64,price:u64,priceSlippage:u64,feeToken:u64,feeUsd:u64,openTime:i64,referral:opt_pk,positionFeeUsd:u64,fundingFeeUsd:u64,priceImpactFeeUsd:u64")],
  abad6a19efbe3a3b: ["InstantDecreasePositionEvent", F(
    "positionKey:pk,positionSide:u8,positionCustody:pk,positionCollateralCustody:pk,positionSizeUsd:u64,positionMint:pk,desiredMint:pk,hasProfit:bool,pnlDelta:u64,owner:pk,pool:pk,sizeUsdDelta:u64,transferAmountUsd:u64,transferToken:u64,price:u64,priceSlippage:u64,feeUsd:u64,openTime:i64,referral:opt_pk,positionFeeUsd:u64,fundingFeeUsd:u64,originalPositionCollateralUsd:u64,positionCollateralUsd:u64,priceImpactFeeUsd:u64,positionOpenTime:i64,positionPrice:u64")],
};

const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");

export function decodeEventData(bytes) {
  // bytes = full instruction data: [8 emit tag][8 event disc][borsh fields]
  if (bytes.length < 16 || hex(bytes.subarray(0, 8)) !== EMIT_CPI_TAG) return null;
  const spec = EVENTS[hex(bytes.subarray(8, 16))];
  if (!spec) return null;
  const [name, fields] = spec;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 16;
  const out = { name };
  try {
    for (const [k, t] of fields) {
      // Older program versions emitted shorter events (trailing fields were added later).
      // Stop at the end of the data; missing trailing fields stay undefined (treated as 0).
      if (o >= bytes.length) { out._truncated = true; break; }
      if (t === "pk") { out[k] = b58encode(bytes.subarray(o, o + 32)); o += 32; }
      else if (t === "u8") { out[k] = bytes[o]; o += 1; }
      else if (t === "bool") { out[k] = bytes[o] !== 0; o += 1; }
      else if (t === "u64") { out[k] = dv.getBigUint64(o, true); o += 8; }
      else if (t === "i64") { out[k] = dv.getBigInt64(o, true); o += 8; }
      else if (t === "opt_u64") { const s = bytes[o]; o += 1; if (s) { out[k] = dv.getBigUint64(o, true); o += 8; } else out[k] = null; }
      else if (t === "opt_pk") { const s = bytes[o]; o += 1; if (s) { out[k] = b58encode(bytes.subarray(o, o + 32)); o += 32; } else out[k] = null; }
      if (o > bytes.length) return null;
    }
  } catch { return null; }
  return out;
}

function accountKeys(tx) {
  const m = tx.transaction.message;
  const keys = (m.accountKeys || []).map((k) => (typeof k === "string" ? k : k.pubkey));
  const la = tx.meta && tx.meta.loadedAddresses;
  if (la && keys.length === (m.accountKeys || []).length && typeof (m.accountKeys || [])[0] === "string") {
    keys.push(...(la.writable || []), ...(la.readonly || []));
  }
  return keys;
}

// Returns raw decoded events in a transaction.
export function decodeTransactionEvents(tx) {
  if (!tx || !tx.meta || tx.meta.err) return [];
  const keys = accountKeys(tx);
  const events = [];
  for (const group of tx.meta.innerInstructions || []) {
    for (const ix of group.instructions) {
      const pid = ix.programId || (ix.programIdIndex !== undefined ? keys[ix.programIdIndex] : null);
      if (pid !== PERPS_PROGRAM || typeof ix.data !== "string") continue;
      let bytes;
      try { bytes = b58decode(ix.data); } catch { continue; }
      const ev = decodeEventData(bytes);
      if (ev) events.push(ev);
    }
  }
  return events;
}

const usd = (v) => (v === null || v === undefined ? 0 : Number(v) / 1e6);
const side = (s) => (s === 1 ? "long" : s === 2 ? "short" : "unknown");

// Normalize decoded events into the same "fill" schema produced from the Jupiter API.
// Fill schema:
// { sig, time, owner, positionKey, market, side, action: "Increase"|"Decrease",
//   orderType: "Market"|"Trigger"|"Liquidation", sizeUsd, price,
//   collateralUsdDelta (+ returned to user / - deposited), pnl (gross, decreases only),
//   fee (total fee charged in this fill, incl. borrow + liquidation), borrowFee, liquidationFee, source }
export function eventsToFills(tx, owner) {
  const sig = tx.transaction.signatures[0];
  const time = tx.blockTime;
  const fills = [];
  for (const e of decodeTransactionEvents(tx)) {
    if (owner && e.owner !== owner) continue;
    const market = MINTS[e.positionMint] || CUSTODIES[e.positionCustody] || e.positionMint.slice(0, 4);
    const base = { sig, time, owner: e.owner, positionKey: e.positionKey, market, side: side(e.positionSide), price: usd(e.price), source: "chain" };
    if (e.name === "IncreasePositionEvent" || e.name === "InstantIncreasePositionEvent") {
      const orderType = !e.name.startsWith("Instant") && e.positionRequestType === 1 ? "Trigger" : "Market";
      fills.push({ ...base, action: "Increase", orderType, sizeUsd: usd(e.sizeUsdDelta),
        collateralUsdDelta: -usd(e.collateralUsdDelta), pnl: 0, fee: usd(e.feeUsd),
        borrowFee: usd(e.fundingFeeUsd), liquidationFee: 0 });
    } else if (e.name === "DecreasePositionEvent" || e.name === "InstantDecreasePositionEvent") {
      const orderType = !e.name.startsWith("Instant") && e.positionRequestType === 1 ? "Trigger" : "Market";
      const pnl = (e.hasProfit ? 1 : -1) * usd(e.pnlDelta);
      fills.push({ ...base, action: "Decrease", orderType, sizeUsd: usd(e.sizeUsdDelta),
        collateralUsdDelta: usd(e.transferAmountUsd), pnl, fee: usd(e.feeUsd),
        borrowFee: usd(e.fundingFeeUsd), liquidationFee: 0 });
    } else if (e.name === "LiquidateFullPositionEvent") {
      const pnl = (e.hasProfit ? 1 : -1) * usd(e.pnlDelta);
      fills.push({ ...base, action: "Decrease", orderType: "Liquidation", sizeUsd: usd(e.positionSizeUsd),
        collateralUsdDelta: usd(e.transferAmountUsd), pnl, fee: usd(e.feeUsd) + usd(e.liquidationFeeUsd), // matches Jupiter API "fee" (feeUsd excludes the liquidation fee)
        borrowFee: usd(e.fundingFeeUsd), liquidationFee: usd(e.liquidationFeeUsd) });
    }
  }
  return fills;
}
