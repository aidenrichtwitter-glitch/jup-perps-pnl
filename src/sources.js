// Network data sources. All read-only. No keys are ever required or sent except an
// RPC URL the user pastes themselves (kept in their own browser only).
import { normalizeApiTrade, dedupeFills, sortFills } from "./pnl.js";
import { eventsToFills, decodeTransactionEvents } from "./decoder.js";
import { positionPdas } from "./pda.js";

export const JUP_API = "https://perps-api.jup.ag/v1";
export const KEYLESS_RPC = "https://solana-rpc.publicnode.com"; // CORS-enabled; recent history only

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, opts = {}, { retries = 4, signal } = {}) {
  let delay = 800;
  for (let i = 0; ; i++) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    let res;
    try {
      res = await fetch(url, { ...opts, signal });
    } catch (e) {
      if (e.name === "AbortError" || i >= retries) throw e;
      await sleep(delay); delay *= 2; continue;
    }
    if (res.status === 429 || res.status >= 500) {
      if (i >= retries) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      const ra = Number(res.headers.get("retry-after"));
      await sleep(ra ? ra * 1000 : delay); delay *= 2; continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return res.json();
  }
}

// ---------------- Jupiter perps-api ----------------
// Full fill history for a wallet (newest first from the API).
// Jupiter caps each page at 100 rows (Dec 2026: "end - start <= 100"); we page until
// `count` is reached, tolerate a smaller cap, and drop duplicate rows between pages.
// knownSigs: optional Set of already-cached tx hashes -> stop early (incremental refresh).
export const API_PAGE = 100;
export async function fetchApiTrades(wallet, { onProgress, signal, knownSigs, maxPages = 2000 } = {}) {
  let page = API_PAGE;
  const out = [];
  const seen = new Set();
  let count = Infinity;
  let start = 0;
  for (let pages = 0; start < count && pages < maxPages; pages++) {
    let d;
    try {
      d = await fetchJson(`${JUP_API}/trades?walletAddress=${wallet}&start=${start}&end=${start + page}`, {}, { signal, retries: 4 });
    } catch (e) {
      if (/HTTP 400/.test(e.message) && page > 10) { page = Math.floor(page / 2); pages--; continue; }
      throw e;
    }
    if (!Array.isArray(d?.dataList)) throw new Error("Unexpected response from Jupiter's perps API (no dataList)");
    count = Number.isFinite(Number(d.count)) ? Number(d.count) : start + d.dataList.length;
    let hitKnown = false;
    for (const r of d.dataList) {
      const k = `${r.txHash}|${r.positionPubkey}|${r.action}|${r.size}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (knownSigs && knownSigs.has(r.txHash)) { hitKnown = true; continue; }
      out.push(normalizeApiTrade(r));
    }
    start += d.dataList.length;
    onProgress?.({ done: Math.min(start, count), total: count });
    if (!d.dataList.length || hitKnown) break;
  }
  return { fills: out, count };
}

export async function fetchApiPositions(wallet, { signal } = {}) {
  const d = await fetchJson(`${JUP_API}/positions?walletAddress=${wallet}`, {}, { signal });
  return (d.dataList || []).map((p) => ({
    owner: wallet,
    positionKey: p.positionPubkey,
    market: { So11111111111111111111111111111111111111112: "SOL", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC" }[p.marketMint] || "?",
    side: p.side,
    sizeUsd: +p.size,
    collateralUsd: +p.collateralUsd / 1e6,
    entryPrice: +p.entryPrice,
    markPrice: +p.markPrice,
    liquidationPrice: +p.liquidationPrice,
    leverage: +p.leverage,
    pnlBeforeFeesUsd: +p.pnlBeforeFeesUsd,
    pnlAfterFeesUsd: +p.pnlAfterFeesUsd,
    borrowFeesUsd: +p.borrowFeesUsd,
    closeFeesUsd: +p.closeFeesUsd,
    openTime: p.createdTime,
  }));
}

// ---------------- Solana RPC (on-chain) ----------------
export class Rpc {
  constructor(url, { concurrency = 4 } = {}) { this.url = url; this.concurrency = concurrency; this.id = 0; this.maxVer = 1; }
  async call(method, params, signal) {
    const d = await fetchJson(this.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }) }, { signal, retries: 6 });
    if (d.error) {
      const msg = d.error.message || JSON.stringify(d.error);
      if (/429|rate|too many/i.test(msg)) { await sleep(1500); return this.call(method, params, signal); }
      throw new Error(`RPC ${method}: ${msg}`);
    }
    return d.result;
  }
  async signatures(address, { from, to, signal, onPage } = {}) {
    const out = [];
    let before;
    for (;;) {
      const p = { limit: 1000, commitment: "confirmed" };
      if (before) p.before = before;
      const r = await this.call("getSignaturesForAddress", [address, p], signal);
      if (!r || !r.length) break;
      for (const s of r) if (!s.err && s.blockTime && (to == null || s.blockTime < to) && (from == null || s.blockTime >= from)) out.push(s);
      onPage?.(out.length);
      before = r[r.length - 1].signature;
      const last = r[r.length - 1].blockTime;
      if (from != null && last && last < from) break;
      if (r.length < 1000) break;
    }
    return out;
  }
  async transaction(sig, signal) {
    // Newer Solana transaction formats (v1) exist; ask for the highest version this RPC accepts.
    for (;;) {
      try {
        return await this.call("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: this.maxVer, commitment: "confirmed" }], signal);
      } catch (e) {
        const m = /maxSupportedTransactionVersion"?:? ?(\d+)/.exec(e.message);
        if (m && +m[1] > this.maxVer) { this.maxVer = +m[1]; continue; }
        if (this.maxVer > 0 && /version|invalid param/i.test(e.message) && !m) { this.maxVer = 0; continue; }
        throw e;
      }
    }
  }
}

async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  });
  await Promise.all(workers);
}

// Scan the chain directly. A wallet can only ever hold 9 Jupiter perps position
// accounts (PDAs: SOL/ETH/BTC long, and short with USDC or USDT collateral). Every
// fill - market, trigger (TP/SL/limit), instant, and liquidation - writes to one of
// them, so listing those accounts' transactions finds all fills without wading
// through the wallet's unrelated activity (swaps, grids, transfers).
// txCache: optional {get(sig), put(sig, fills)} to skip already-decoded txs.
export async function scanChain(wallet, rpc, { from = null, to = null, signal, onProgress, txCache } = {}) {
  const fills = [];
  const seen = new Set();
  const failed = [];
  const pdas = await positionPdas(wallet);
  let sigs = [];
  for (const [i, p] of pdas.entries()) {
    onProgress?.({ phase: `listing position accounts (${i + 1}/9)`, done: sigs.length, total: 0 });
    const r = await rpc.signatures(p.address, { from, to, signal });
    for (const s of r) if (!seen.has(s.signature)) { seen.add(s.signature); sigs.push(s); }
  }
  let done = 0;
  await pool(sigs, rpc.concurrency, async (s) => {
    let f = txCache ? await txCache.get(s.signature) : undefined;
    if (f === undefined) {
      let tx = null;
      try { tx = await rpc.transaction(s.signature, signal); }
      catch (e) { if (e.name === "AbortError") throw e; failed.push({ sig: s.signature, error: e.message }); }
      if (tx) { f = eventsToFills(tx, wallet); if (txCache) await txCache.put(s.signature, f); }
      else { f = []; if (!failed.find((x) => x.sig === s.signature)) failed.push({ sig: s.signature, error: "not returned by RPC" }); }
    }
    fills.push(...f);
    onProgress?.({ phase: "decoding perps transactions", done: ++done, total: sigs.length });
  });
  return { fills: sortFills(dedupeFills(fills)), txCount: sigs.length, positionAccounts: pdas, failed };
}

// Re-derive a set of API fills from chain data and compare. Returns per-fill result.
export async function verifyFills(apiFills, rpc, { signal, onProgress, txCache, limit = Infinity } = {}) {
  const bySig = new Map();
  for (const f of apiFills) { if (!bySig.has(f.sig)) bySig.set(f.sig, []); bySig.get(f.sig).push(f); }
  const sigs = [...bySig.keys()].slice(0, limit);
  const results = [];
  let done = 0;
  await pool(sigs, rpc.concurrency, async (sig) => {
    const owner = bySig.get(sig)[0].owner;
    let chain = txCache ? await txCache.get(sig) : undefined;
    if (chain === undefined) {
      const tx = await rpc.transaction(sig, signal);
      chain = tx ? eventsToFills(tx, owner) : null;
      if (tx && txCache) await txCache.put(sig, chain);
    }
    for (const a of bySig.get(sig)) {
      const c = chain && chain.find((x) => x.positionKey === a.positionKey && x.action === a.action && Math.abs(x.sizeUsd - a.sizeUsd) < 0.02);
      const ok = !!c && Math.abs(c.pnl - a.pnl) < 0.02 && Math.abs(c.fee - a.fee) < 0.02;
      results.push({ sig, api: a, chain: c || null, ok, missing: chain === null });
    }
    onProgress?.({ done: ++done, total: sigs.length });
  });
  return results;
}

export { decodeTransactionEvents };
