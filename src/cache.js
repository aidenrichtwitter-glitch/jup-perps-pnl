// IndexedDB cache (browser only). Falls back to in-memory if IndexedDB is unavailable.
const DB = "jup-perps-pnl", VER = 1;
let dbp = null;
function open() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbp) dbp = new Promise((res) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => { const db = r.result; db.createObjectStore("tx"); db.createObjectStore("wallet"); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
  });
  return dbp;
}
const mem = { tx: new Map(), wallet: new Map() };
async function get(store, k) {
  const db = await open();
  if (!db) return mem[store].get(k);
  return new Promise((res) => { const q = db.transaction(store).objectStore(store).get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); });
}
async function put(store, k, v) {
  const db = await open();
  if (!db) { mem[store].set(k, v); return; }
  return new Promise((res) => { const t = db.transaction(store, "readwrite"); t.objectStore(store).put(v, k); t.oncomplete = () => res(); t.onerror = () => res(); });
}
export async function clearAll() {
  const db = await open();
  mem.tx.clear(); mem.wallet.clear();
  if (!db) return;
  await new Promise((res) => { const t = db.transaction(["tx", "wallet"], "readwrite"); t.objectStore("tx").clear(); t.objectStore("wallet").clear(); t.oncomplete = res; t.onerror = res; });
}
// decoded fills per signature (immutable once confirmed)
export const txCache = { get: (s) => get("tx", s), put: (s, v) => put("tx", s, v) };
// per-wallet record: { apiFills, apiCount, chainFills, chainFrom, updated }
export const walletCache = { get: (w) => get("wallet", w), put: (w, v) => put("wallet", w, v) };
