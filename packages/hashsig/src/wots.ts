import { bytesToHex, hexToBytes, keccak256, type Hex } from "viem";

/**
 * WOTS+ one-time signatures over keccak256, byte-for-byte compatible with
 * contracts/src/lib/WotsPlus.sol.
 *
 * Parameters: n = 32 bytes, w = 16, len1 = 64 message nibbles, len2 = 3 checksum nibbles, len = 67.
 *
 * A key pair may sign exactly ONE message. Signing two different digests with the same
 * leaf lets anyone combine the two signatures and forge a third. Callers must enforce that.
 */
export const W = 16;
export const LEN1 = 64;
export const LEN2 = 3;
export const LEN = LEN1 + LEN2;
export const MAX_STEP = W - 1;

export type Bytes32 = Uint8Array;

export interface WotsKeyPair {
  leafIndex: number;
  sk: Bytes32[];
  pk: Bytes32[];
}

const kec = (data: Uint8Array): Uint8Array => keccak256(data, "bytes");

function u32be(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, false);
  return b;
}

/** keccak256(abi.encodePacked(pubSeed, uint32 leaf, uint8 chain, uint8 step, bytes1 domain)) */
function prf(pubSeed: Bytes32, leaf: number, chainIdx: number, step: number, domain: number): Uint8Array {
  const buf = new Uint8Array(39);
  buf.set(pubSeed, 0);
  buf.set(u32be(leaf), 32);
  buf[36] = chainIdx;
  buf[37] = step;
  buf[38] = domain;
  return kec(buf);
}

/** Applies `steps` chain steps to `x`, starting at position `start` of chain `chainIdx`. */
export function chain(x: Bytes32, chainIdx: number, start: number, steps: number, pubSeed: Bytes32, leaf: number): Bytes32 {
  let cur = x;
  const buf = new Uint8Array(64);
  for (let j = start; j < start + steps; j++) {
    const key = prf(pubSeed, leaf, chainIdx, j, 0x01);
    const mask = prf(pubSeed, leaf, chainIdx, j, 0x02);
    buf.set(key, 0);
    for (let b = 0; b < 32; b++) buf[32 + b] = cur[b] ^ mask[b];
    cur = kec(buf);
  }
  return cur;
}

/** 64 message nibbles (high nibble first) followed by 3 checksum nibbles. */
export function baseW(digest: Hex | Bytes32): number[] {
  const d = typeof digest === "string" ? hexToBytes(digest) : digest;
  if (d.length !== 32) throw new Error("digest must be 32 bytes");
  const out: number[] = [];
  for (const byte of d) out.push(byte >> 4, byte & 0x0f);
  let csum = 0;
  for (let i = 0; i < LEN1; i++) csum += MAX_STEP - out[i];
  out.push((csum >> 8) & 0x0f, (csum >> 4) & 0x0f, csum & 0x0f);
  return out;
}

/** sk[k][i] = keccak256(abi.encodePacked(masterSeed, uint32 k, uint8 i)) */
export function secretKey(masterSeed: Bytes32, leaf: number, chainIdx: number): Bytes32 {
  const buf = new Uint8Array(37);
  buf.set(masterSeed, 0);
  buf.set(u32be(leaf), 32);
  buf[36] = chainIdx;
  return kec(buf);
}

export function deriveKeyPair(masterSeed: Bytes32, pubSeed: Bytes32, leafIndex: number): WotsKeyPair {
  const sk: Bytes32[] = [];
  const pk: Bytes32[] = [];
  for (let i = 0; i < LEN; i++) {
    sk.push(secretKey(masterSeed, leafIndex, i));
    pk.push(chain(sk[i], i, 0, MAX_STEP, pubSeed, leafIndex));
  }
  return { leafIndex, sk, pk };
}

/** Compressed leaf public key: keccak256 over the 67 concatenated chain ends. */
export function compressPk(pk: Bytes32[]): Hex {
  const buf = new Uint8Array(LEN * 32);
  pk.forEach((p, i) => buf.set(p, i * 32));
  return keccak256(buf);
}

/** Signs `digest`. Only the secret chain starts are needed, so pk need not be computed. */
export function sign(digest: Hex, masterSeed: Bytes32, pubSeed: Bytes32, leafIndex: number): Hex[] {
  const b = baseW(digest);
  const sig: Hex[] = [];
  for (let i = 0; i < LEN; i++) {
    sig.push(bytesToHex(chain(secretKey(masterSeed, leafIndex, i), i, 0, b[i], pubSeed, leafIndex)));
  }
  return sig;
}

/** Recomputes the compressed leaf public key from a signature, as the contract does. */
export function publicKeyFromSignature(digest: Hex, sig: Hex[], pubSeed: Bytes32, leafIndex: number): Hex {
  if (sig.length !== LEN) throw new Error(`signature must have ${LEN} values`);
  const b = baseW(digest);
  const pk = sig.map((s, i) => chain(hexToBytes(s), i, b[i], MAX_STEP - b[i], pubSeed, leafIndex));
  return compressPk(pk);
}
