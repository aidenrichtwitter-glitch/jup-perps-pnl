import { isValidSolanaAddress } from "./base58.js";
import { computeStats, rangeBounds, fillsCsv, tripsCsv, buildTrips, sortFills } from "./pnl.js";
import { fetchApiTrades, fetchApiPositions, Rpc, scanChain, verifyFills, KEYLESS_RPC } from "./sources.js";
import { txCache, clearAll } from "./cache.js";
import { cumulativeChart } from "./chart.js";

const $ = (s) => document.querySelector(s);
const state = { range: "30d", wallets: [], data: new Map(), abort: null, src: "api" };
const LS_RPC = "jpp.rpc";

// ---------- formatting ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdShort = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const fmtUsd = (v, short = false) => (short && Math.abs(v) >= 10000 ? usdShort : usdFmt).format(v || 0);
const signed = (v) => `<span class="${v > 0.004 ? "pos" : v < -0.004 ? "neg" : "mute"}">${v > 0.004 ? "+" : ""}${fmtUsd(v)}</span>`;
const pct = (v) => (v == null ? "–" : `${(v * 100).toFixed(1)}%`);
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dt = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const dshort = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const fmtTime = (t) => dt.format(new Date(t * 1000));
const dtc = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const fmtTimeC = (t) => { const d = new Date(t * 1000); return d.getFullYear() === new Date().getFullYear() ? dtc.format(d) : dt.format(d); };
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const solscanTx = (s) => `https://solscan.io/tx/${s}`;
const solscanAcct = (a) => `https://solscan.io/account/${a}`;
const price = (p) => (p >= 1000 ? p.toLocaleString(undefined, { maximumFractionDigits: 0 }) : p.toFixed(p < 10 ? 4 : 2));

function setStatus(html, frac = null) {
  $("#status").innerHTML = html + (frac == null ? "" : `<div class="bar"><i style="width:${Math.round(frac * 100)}%"></i></div>`);
}

// ---------- URL state ----------
function parseAddrs(text) {
  return [...new Set(text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
}
function readUrl() {
  const q = new URLSearchParams(location.search);
  const a = q.get("a") || q.get("address") || q.get("wallet");
  if (a) $("#addrs").value = parseAddrs(a).join("\n");
  const r = q.get("r");
  if (r && ["24h", "7d", "30d", "90d", "all", "custom"].includes(r)) setRange(r);
  if (q.get("from")) $("#from").value = q.get("from");
  if (q.get("to")) $("#to").value = q.get("to");
  if (q.get("src") === "chain") { state.src = "chain"; document.querySelector('input[name=src][value=chain]').checked = true; }
  return !!a;
}
function writeUrl() {
  const q = new URLSearchParams();
  q.set("a", state.wallets.join(","));
  q.set("r", state.range);
  if (state.range === "custom") { if ($("#from").value) q.set("from", $("#from").value); if ($("#to").value) q.set("to", $("#to").value); }
  if (state.src === "chain") q.set("src", "chain");
  history.replaceState(null, "", `${location.pathname}?${q}`);
}
function setRange(r) {
  state.range = r;
  document.querySelectorAll(".ranges button").forEach((b) => b.classList.toggle("on", b.dataset.r === r));
  $("#customRow").hidden = r !== "custom";
}
function bounds() {
  const custom = {};
  if ($("#from").value) custom.from = Math.floor(new Date($("#from").value + "T00:00:00").getTime() / 1000);
  if ($("#to").value) custom.to = Math.floor(new Date($("#to").value + "T00:00:00").getTime() / 1000) + 86400; // inclusive end date
  return rangeBounds(state.range, Math.floor(Date.now() / 1000), custom);
}
function rangeLabel() {
  const b = bounds();
  if (state.range === "all") return "All time";
  if (state.range === "custom") return `${b.from ? dshort.format(new Date(b.from * 1000)) : "start"} – ${b.to ? dshort.format(new Date((b.to - 86400) * 1000)) : "now"}`;
  return `Last ${state.range}`;
}
function rpcUrl() { return localStorage.getItem(LS_RPC) || ""; }
function makeRpc() {
  const u = rpcUrl();
  return u ? new Rpc(u, { concurrency: 6 }) : new Rpc(KEYLESS_RPC, { concurrency: 3 });
}

// ---------- loading ----------
async function load() {
  const addrs = parseAddrs($("#addrs").value);
  const bad = addrs.filter((a) => !isValidSolanaAddress(a));
  if (!addrs.length) { setStatus(`<span class="err">Paste at least one Solana wallet address.</span>`); return; }
  if (bad.length) { setStatus(`<span class="err">Not a valid Solana address: ${bad.map(esc).join(", ")}</span>`); return; }
  if (addrs.length > 10) { setStatus(`<span class="err">Up to 10 wallets at once.</span>`); return; }
  state.abort?.abort();
  const ac = new AbortController(); state.abort = ac;
  state.wallets = addrs;
  state.src = document.querySelector("input[name=src]:checked").value;
  writeUrl();
  $("#share").hidden = false;
  $("#go").disabled = true;
  try {
    for (const [i, w] of addrs.entries()) {
      const tag = addrs.length > 1 ? ` (${i + 1}/${addrs.length})` : "";
      let rec = { fills: [], positions: [], source: state.src, errors: [] };
      if (state.src === "api") {
        setStatus(`Loading trade history for ${short(w)}${tag}…`, 0);
        const r = await fetchApiTrades(w, { signal: ac.signal, onProgress: (p) => setStatus(`Loading trade history for ${short(w)}${tag}… ${p.done}/${p.total} fills`, p.total ? p.done / p.total : 0) });
        rec.fills = r.fills;
      } else {
        const b = state.range === "all" ? { from: null, to: null } : bounds();
        if (!rpcUrl()) rec.errors.push("No RPC URL set: using a free public RPC that only keeps recent history. Older trades will be missing. Add your own RPC in Settings for full history.");
        const r = await scanChain(w, makeRpc(), { from: b.from, to: b.to, signal: ac.signal, txCache,
          onProgress: (p) => setStatus(`${short(w)}${tag}: ${p.phase}… ${p.done}${p.total ? "/" + p.total : ""}`, p.total ? p.done / p.total : null) });
        rec.fills = r.fills; rec.txCount = r.txCount; rec.chainFrom = b.from;
        if (r.failed.length) rec.errors.push(`${r.failed.length} of ${r.txCount} perps transactions could not be read from the RPC, so totals may be incomplete. Try again or use another RPC.`);
      }
      try { rec.positions = await fetchApiPositions(w, { signal: ac.signal }); }
      catch (e) { rec.errors.push(`Open positions unavailable: ${e.message}`); }
      state.data.set(w, rec);
    }
    setStatus(`Updated ${fmtTime(Date.now() / 1000)} · times in ${esc(tz)}`);
    render();
  } catch (e) {
    if (e.name === "AbortError") return;
    console.error(e);
    setStatus(`<span class="err">Couldn't load: ${esc(e.message)}.</span> ${state.src === "api" ? "Jupiter's API may be down or rate-limiting. Try again shortly, or switch to On-chain in Settings." : "Your RPC may be rate-limiting or missing history. Try another RPC URL in Settings."}`);
  } finally {
    $("#go").disabled = false;
  }
}

// ---------- rendering ----------
function render() {
  const { from, to } = bounds();
  const all = state.wallets.flatMap((w) => (state.data.get(w)?.fills || []));
  const stats = computeStats(all, from, to);
  const positions = state.wallets.flatMap((w) => state.data.get(w)?.positions || []);
  const multi = state.wallets.length > 1;
  const t = stats.total;
  const errs = state.wallets.flatMap((w) => (state.data.get(w)?.errors || []).map((e) => `${short(w)}: ${e}`));
  const unreal = positions.reduce((s, p) => s + p.pnlAfterFeesUsd, 0);

  let h = "";
  if (errs.length) h += `<p class="warn">${errs.map(esc).join("<br>")}</p>`;
  if (!selCount(all, from, to) && all.length) h += `<p class="note" id="emptyRange">No Jupiter perps trades in this range (${esc(rangeLabel())}). This wallet has ${all.length} fills in total${all.length ? `, the latest ${fmtTime(Math.max(...all.map((f) => f.time)))}` : ""}. Pick a wider range to see them.</p>`;
  else if (!all.length) h += `<p class="note" id="emptyRange">No Jupiter perps trades found for ${multi ? "these wallets" : "this wallet"}.</p>`;
  h += `<h2>${esc(rangeLabel())}${multi ? ` · ${state.wallets.length} wallets combined` : ` · <a class="mono" href="${solscanAcct(state.wallets[0])}" target="_blank" rel="noopener">${short(state.wallets[0])}</a>`}</h2>`;
  h += `<div class="cards">
    <div class="card big"><div class="k">Realized PnL (after fees)</div><div class="v">${signed(t.realized)}</div></div>
    <div class="card"><div class="k">Gross PnL (before fees)</div><div class="v">${signed(t.grossPnl)}</div></div>
    <div class="card"><div class="k">Fees paid</div><div class="v">${fmtUsd(t.fees)}</div><div class="k">borrow ${fmtUsd(t.borrowFees)}${t.liquidationFees ? ` · liq ${fmtUsd(t.liquidationFees)}` : ""}</div></div>
    <div class="card"><div class="k">Volume</div><div class="v">${fmtUsd(t.volume, true)}</div><div class="k">${t.fills} fills</div></div>
    <div class="card"><div class="k">Closed trades</div><div class="v">${stats.tripCount}</div><div class="k">${stats.wins}W / ${stats.losses}L · win rate ${pct(stats.winRate)}</div><div class="k">${t.closes} close fills incl. partial</div></div>
    <div class="card"><div class="k">Liquidations</div><div class="v ${t.liquidations ? "neg" : ""}">${t.liquidations}</div></div>
    <div class="card"><div class="k">Open positions · unrealized</div><div class="v">${positions.length ? signed(unreal) : '<span class="mute">none</span>'}</div><div class="k">${positions.length} open, after est. close fees</div></div>
  </div>`;

  // all ranges quick table
  const quick = ["24h", "7d", "30d", "90d", "all"].map((r) => { const b = rangeBounds(r); const s = computeStats(all, b.from, b.to); return { r, s }; });
  h += `<h2>Every range</h2><div class="tablewrap"><table><thead><tr><th>Range</th><th>Realized</th><th class="hide-sm">Gross</th><th>Fees</th><th>Trades</th><th>Win rate</th><th class="hide-sm">Liqs</th><th class="hide-sm">Volume</th></tr></thead><tbody>
  ${quick.map(({ r, s }) => notScanned(r) ? `<tr><td><a href="#" data-jump="${r}">${r === "all" ? "All time" : r}</a></td><td colspan="7" class="l mute">not scanned on-chain yet – tap to scan</td></tr>` : `<tr><td><a href="#" data-jump="${r}">${r === "all" ? "All time" : r}</a></td><td>${signed(s.total.realized)}</td><td class="hide-sm">${signed(s.total.grossPnl)}</td><td>${fmtUsd(s.total.fees)}</td><td>${s.tripCount}</td><td>${pct(s.winRate)}</td><td class="hide-sm">${s.total.liquidations}</td><td class="hide-sm">${fmtUsd(s.total.volume, true)}</td></tr>`).join("")}
  </tbody></table></div>`;

  if (multi) {
    h += `<h2>By wallet</h2><div class="tablewrap"><table><thead><tr><th>Wallet</th><th>Realized</th><th>Fees</th><th>Trades</th><th>Win rate</th><th>Liqs</th><th>Unrealized</th></tr></thead><tbody>
    ${state.wallets.map((w) => { const d = state.data.get(w); const s = computeStats(d.fills, from, to); const u = d.positions.reduce((a, p) => a + p.pnlAfterFeesUsd, 0);
      return `<tr><td class="mono"><a href="?a=${w}&r=${state.range}">${short(w)}</a></td><td>${signed(s.total.realized)}</td><td>${fmtUsd(s.total.fees)}</td><td>${s.tripCount}</td><td>${pct(s.winRate)}</td><td>${s.total.liquidations}</td><td>${d.positions.length ? signed(u) : "–"}</td></tr>`; }).join("")}
    </tbody></table></div>`;
  }

  const cw = Math.min(1080, document.querySelector("main").clientWidth) - 18;
  h += `<h2>Cumulative realized PnL</h2><div class="chart">${cumulativeChart(stats.series, { fmtTime: (x) => dshort.format(new Date(x * 1000)), fmtUsd, width: cw })}</div>`;

  const mk = Object.entries(stats.byMarket).sort((a, b) => b[1].volume - a[1].volume);
  h += `<h2>By market</h2>${mk.length ? `<div class="tablewrap"><table><thead><tr><th>Market</th><th>Realized</th><th class="hide-sm">Gross</th><th>Fees</th><th class="hide-sm">Borrow</th><th>Fills</th><th>Liqs</th><th class="hide-sm">Volume</th></tr></thead><tbody>
  ${mk.map(([k, a]) => `<tr><td>${esc(k)}</td><td>${signed(a.realized)}</td><td class="hide-sm">${signed(a.grossPnl)}</td><td>${fmtUsd(a.fees)}</td><td class="hide-sm">${fmtUsd(a.borrowFees)}</td><td>${a.fills}</td><td>${a.liquidations}</td><td class="hide-sm">${fmtUsd(a.volume, true)}</td></tr>`).join("")}
  </tbody></table></div>` : `<p class="mute">No Jupiter perps fills in this range.</p>`}`;

  if (positions.length) {
    h += `<h2>Open positions</h2><div class="tablewrap"><table><thead><tr>${multi ? "<th>Wallet</th>" : ""}<th class="l">Market</th><th>Unrealized</th><th>Size</th><th>Collateral</th><th>Lev</th><th>Entry</th><th>Mark</th><th>Liq price</th></tr></thead><tbody>
    ${positions.map((p) => `<tr>${multi ? `<td class="mono">${short(p.owner)}</td>` : ""}<td class="l"><a href="${solscanAcct(p.positionKey)}" target="_blank" rel="noopener">${esc(p.market)} ${esc(p.side)}</a></td><td>${signed(p.pnlAfterFeesUsd)}</td><td>${fmtUsd(p.sizeUsd)}</td><td>${fmtUsd(p.collateralUsd)}</td><td>${p.leverage.toFixed(1)}x</td><td>${price(p.entryPrice)}</td><td>${price(p.markPrice)}</td><td>${price(p.liquidationPrice)}</td></tr>`).join("")}
    </tbody></table></div>`;
  }

  const trips = [...stats.trips].sort((a, b) => b.closeTime - a.closeTime);
  const SHOW = 200;
  h += `<h2>Closed trades (${trips.length})</h2>
  <div class="toolbar">
    <button class="ghost small" id="csvTrips">Download trades CSV</button>
    <button class="ghost small" id="csvFills">Download all fills CSV</button>
    ${state.src === "api" ? `<button class="ghost small" id="verify">Verify this range on-chain</button>` : ""}
    <span id="verifyOut" class="mute"></span>
  </div>`;
  if (trips.length) {
    h += `<div class="tablewrap"><table><thead><tr><th class="l">Closed</th><th class="l">Market</th><th>Net</th><th>Fees</th><th>Max size</th>${multi ? "<th>Wallet</th>" : ""}<th class="hide-sm">Hold</th><th class="hide-sm">Entry → exit</th><th class="l">Tx</th></tr></thead><tbody>
    ${trips.slice(0, SHOW).map((t) => `<tr><td class="l">${fmtTimeC(t.closeTime)}</td><td class="l">${esc(t.market)} ${esc(t.side)} ${t.liquidated ? '<span class="pill liq">liq</span>' : ""}</td><td>${signed(t.net)}</td><td>${fmtUsd(t.fees)}</td><td>${fmtUsd(t.maxSize, true)}</td>${multi ? `<td class="mono">${short(t.owner)}</td>` : ""}<td class="hide-sm">${hold(t.closeTime - t.openTime)}</td><td class="hide-sm">${price(t.avgEntry)} → ${price(t.avgExit)}</td><td class="l"><a href="${solscanTx(t.openSig)}" target="_blank" rel="noopener">open</a> · <a href="${solscanTx(t.closeSig)}" target="_blank" rel="noopener">close</a></td></tr>`).join("")}
    </tbody></table></div>${trips.length > SHOW ? `<p class="mute">Showing the latest ${SHOW}. Download the CSV for all ${trips.length}.</p>` : ""}`;
  } else h += `<p class="mute">No closed trades in this range.</p>`;

  const src = state.src === "api" ? "Jupiter perps API" : `on-chain (${rpcUrl() ? "your RPC" : "public RPC, recent history only"})`;
  h += `<p class="mute">Source: ${esc(src)}. ${sortFills(all).length} fills loaded in total. Times in ${esc(tz)}.</p>`;
  $("#results").innerHTML = h;

  $("#csvTrips").onclick = () => download(`jup-perps-trades-${state.range}.csv`, tripsCsv(trips));
  $("#csvFills").onclick = () => download(`jup-perps-fills-${state.range}.csv`, fillsCsv(all.filter((f) => (from == null || f.time >= from) && (to == null || f.time < to))));
  const vb = $("#verify");
  if (vb) vb.onclick = () => verifyRange(all.filter((f) => (from == null || f.time >= from) && (to == null || f.time < to)));
  document.querySelectorAll("[data-jump]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); setRange(a.dataset.jump); if (notScanned(a.dataset.jump)) load(); else { writeUrl(); render(); } }));
}

// In on-chain mode only the scanned window is loaded; wider ranges would be wrong.
function notScanned(r) {
  if (state.src !== "chain") return false;
  const scanned = state.wallets.map((w) => state.data.get(w)?.chainFrom);
  const b = rangeBounds(r);
  return scanned.some((f) => f != null && (b.from == null || b.from < f - 60));
}

function selCount(fills, from, to) { return fills.filter((f) => (from == null || f.time >= from) && (to == null || f.time < to)).length; }

function hold(s) {
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86400).toFixed(1)}d`;
}

async function verifyRange(fills) {
  const out = $("#verifyOut");
  if (!fills.length) { out.textContent = "Nothing to verify."; return; }
  const max = rpcUrl() ? 2000 : 150;
  const uniq = new Set(fills.map((f) => f.sig)).size;
  if (uniq > max) { out.innerHTML = `${uniq} transactions is a lot for ${rpcUrl() ? "one go" : "the free public RPC"}; checking the latest ${max}.`; }
  const subset = sortFills(fills).reverse();
  try {
    const res = await verifyFills(subset, makeRpc(), { txCache, limit: max, onProgress: (p) => (out.textContent = `Verifying on-chain… ${p.done}/${p.total}`) });
    const ok = res.filter((r) => r.ok).length, miss = res.filter((r) => r.missing).length, bad = res.length - ok - miss;
    out.innerHTML = `<span class="pill ${bad ? "bad" : "ok"}">${ok}/${res.length} fills match on-chain</span>${miss ? ` <span class="warn">${miss} tx not returned by RPC${rpcUrl() ? "" : " (public RPC keeps only recent history; add your own RPC in Settings)"}</span>` : ""}${bad ? ` <span class="err">${bad} differ – see browser console</span>` : ""}`;
    if (bad) console.table(res.filter((r) => !r.ok && !r.missing).map((r) => ({ sig: r.sig, apiPnl: r.api.pnl, chainPnl: r.chain?.pnl, apiFee: r.api.fee, chainFee: r.chain?.fee })));
  } catch (e) { out.innerHTML = `<span class="err">Verify failed: ${esc(e.message)}</span>`; }
}

function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- wire up ----------
document.querySelectorAll(".ranges button").forEach((b) => (b.onclick = () => {
  setRange(b.dataset.r);
  if (state.data.size && state.wallets.length) {
    if (state.src === "chain" && (b.dataset.r === "custom" || notScanned(b.dataset.r))) load(); else { writeUrl(); render(); }
  }
}));
["#from", "#to"].forEach((s) => $(s).addEventListener("change", () => { if (state.data.size) { if (state.src === "chain") load(); else { writeUrl(); render(); } } }));
$("#form").addEventListener("submit", (e) => { e.preventDefault(); load(); });
$("#share").onclick = async () => { try { await navigator.clipboard.writeText(location.href); $("#share").textContent = "Link copied"; } catch { prompt("Copy this link", location.href); } setTimeout(() => ($("#share").textContent = "Copy share link"), 1500); };
$("#settingsBtn").onclick = () => { const s = $("#settings"); s.hidden = !s.hidden; $("#settingsBtn").setAttribute("aria-expanded", String(!s.hidden)); };
$("#rpc").value = rpcUrl();
$("#rpc").addEventListener("change", () => { const v = $("#rpc").value.trim(); if (v && !/^https:\/\//.test(v)) { alert("RPC URL must start with https://"); return; } v ? localStorage.setItem(LS_RPC, v) : localStorage.removeItem(LS_RPC); });
$("#clearCache").onclick = async () => { await clearAll(); state.data.clear(); $("#clearCache").textContent = "Cleared"; };
$("#howLink").onclick = (e) => { e.preventDefault(); $("#how").open = true; $("#how").scrollIntoView({ behavior: "smooth" }); };
let rz; let lastW = innerWidth;
addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (Math.abs(innerWidth - lastW) > 40 && state.data.size) { lastW = innerWidth; render(); } }, 250); });
if (readUrl()) load();
