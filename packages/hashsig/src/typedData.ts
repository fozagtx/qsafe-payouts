import { encodeAbiParameters, hashTypedData, keccak256, toHex, type Address, type Hex } from "viem";

/** EIP-712 domain of QSafeTreasury. */
export function treasuryDomain(chainId: number, treasury: Address) {
  return { name: "QSafe Payouts", version: "1", chainId, verifyingContract: treasury } as const;
}

export interface Payout {
  payoutId: Hex;
  payee: Address;
  amount: bigint;
  nonce: bigint;
  deadline: bigint;
}

export interface Policy {
  action: Hex;
  data: Hex;
  nonce: bigint;
  deadline: bigint;
}

export const payoutTypes = {
  Payout: [
    { name: "payoutId", type: "bytes32" },
    { name: "payee", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export const policyTypes = {
  Policy: [
    { name: "action", type: "bytes32" },
    { name: "data", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export const ACTIONS = {
  SET_PAYEE: keccak256(toHex("SET_PAYEE")),
  SET_LIMITS: keccak256(toHex("SET_LIMITS")),
  ROTATE_ROOT: keccak256(toHex("ROTATE_ROOT")),
} as const;

/** Typed data for the wallet (`signTypedData`). The digest of this is what WOTS+ signs too. */
export function payoutTypedData(chainId: number, treasury: Address, payout: Payout) {
  return { domain: treasuryDomain(chainId, treasury), types: payoutTypes, primaryType: "Payout", message: payout } as const;
}

export function policyTypedData(chainId: number, treasury: Address, policy: Policy) {
  return { domain: treasuryDomain(chainId, treasury), types: policyTypes, primaryType: "Policy", message: policy } as const;
}

export function payoutDigest(chainId: number, treasury: Address, payout: Payout): Hex {
  return hashTypedData(payoutTypedData(chainId, treasury, payout));
}

export function policyDigest(chainId: number, treasury: Address, policy: Policy): Hex {
  return hashTypedData(policyTypedData(chainId, treasury, policy));
}

/** `data` field for each policy action: keccak256(abi.encode(new values)), as the contract computes it. */
export const policyData = {
  setPayee: (payee: Address, allowed: boolean): Hex =>
    keccak256(encodeAbiParameters([{ type: "address" }, { type: "bool" }], [payee, allowed])),
  setLimits: (perPayoutCap: bigint, dailyCap: bigint, expiresAt: bigint): Hex =>
    keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint64" }], [perPayoutCap, dailyCap, expiresAt])),
  rotateRoot: (newRoot: Hex, newPubSeed: Hex): Hex =>
    keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [newRoot, newPubSeed])),
};
