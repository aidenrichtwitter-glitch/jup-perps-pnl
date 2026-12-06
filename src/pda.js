// Program-derived address (PDA) derivation without dependencies.
// Mirrors PublicKey.findProgramAddressSync from @solana/web3.js.
import { b58decode, b58encode } from "./base58.js";
import { PERPS_PROGRAM, CUSTODIES } from "./decoder.js";

const P = 2n ** 255n - 19n;
const D = (-121665n * modInv(121666n)) % P;
function mod(a) { const r = a % P; return r < 0n ? r + P : r; }
function modPow(b, e) { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; } return r; }
function modInv(a) { return modPow(a, P - 2n); }

// Is a 32-byte string a valid compressed ed25519 point? (PDAs must NOT be.)
export function isOnCurve(bytes) {
  const b = Uint8Array.from(bytes);
  b[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i]);
  if (y >= P) return false;
  const y2 = mod(y * y);
  const u = mod(y2 - 1n), v = mod(mod(D * y2) + 1n);
  // x^2 = u/v ; check Euler criterion (u * v^(p-2))^((p-1)/2) in {0,1}
  const x2 = mod(u * modInv(v));
  if (x2 === 0n) return true;
  return modPow(x2, (P - 1n) / 2n) === 1n;
}

const enc = new TextEncoder();
async function sha256(data) {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", data));
}

export async function findProgramAddress(seeds, programId) {
  const prog = b58decode(programId);
  const tail = enc.encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), prog, tail];
    const len = parts.reduce((s, p) => s + p.length, 0);
    const buf = new Uint8Array(len);
    let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
    const h = await sha256(buf);
    if (!isOnCurve(h)) return [b58encode(h), bump];
  }
  throw new Error("no viable bump");
}

export const JLP_POOL = "5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq";
const C = Object.fromEntries(Object.entries(CUSTODIES).map(([k, v]) => [v, k]));
// Every position account a wallet can have on the JLP pool:
// longs use the same asset as collateral; shorts use USDC or USDT.
export const POSITION_COMBOS = [
  ["SOL", "SOL", "long"], ["ETH", "ETH", "long"], ["BTC", "BTC", "long"],
  ["SOL", "USDC", "short"], ["ETH", "USDC", "short"], ["BTC", "USDC", "short"],
  ["SOL", "USDT", "short"], ["ETH", "USDT", "short"], ["BTC", "USDT", "short"],
];
export async function positionPdas(owner) {
  const out = [];
  for (const [m, c, side] of POSITION_COMBOS) {
    const [pda] = await findProgramAddress([enc.encode("position"), b58decode(owner), b58decode(JLP_POOL), b58decode(C[m]), b58decode(C[c]), Uint8Array.of(side === "long" ? 1 : 2)], PERPS_PROGRAM);
    out.push({ market: m, collateral: c, side, address: pda });
  }
  return out;
}
