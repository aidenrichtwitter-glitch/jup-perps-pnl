// Minimal base58 (Bitcoin alphabet) encode/decode. No dependencies.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MAP = new Map([...ALPHABET].map((c, i) => [c, i]));

export function b58decode(str) {
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") zeros++;
  const b256 = []; // little-endian
  for (let i = zeros; i < str.length; i++) {
    let carry = MAP.get(str[i]);
    if (carry === undefined) throw new Error("invalid base58 character");
    for (let j = 0; j < b256.length; j++) {
      carry += b256[j] * 58;
      b256[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { b256.push(carry & 0xff); carry >>= 8; }
  }
  const out = new Uint8Array(zeros + b256.length);
  for (let i = 0; i < b256.length; i++) out[out.length - 1 - i] = b256[i];
  return out;
}

export function b58encode(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const b58 = []; // little-endian
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < b58.length; j++) {
      carry += b58[j] << 8;
      b58[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) { b58.push(carry % 58); carry = (carry / 58) | 0; }
  }
  let out = "1".repeat(zeros);
  for (let i = b58.length - 1; i >= 0; i--) out += ALPHABET[b58[i]];
  return out;
}

export function isValidSolanaAddress(s) {
  if (typeof s !== "string" || s.length < 32 || s.length > 44) return false;
  try { return b58decode(s).length === 32; } catch { return false; }
}
