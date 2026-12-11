import type { Address, Hex } from "viem";
import { tusd8Domain } from "./contracts";

/** EIP-712 types of tUSD8's ReceiveWithAuthorization (EIP-3009). QSafeTreasury.depositWithAuthorization uses it. */
export const receiveWithAuthorizationTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export interface ReceiveAuthorization {
  from: Address;
  /** Must be the contract that calls receiveWithAuthorization (the treasury). */
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  /** Random 32 bytes chosen by `from`; each nonce can be used once. */
  nonce: Hex;
}

/**
 * Typed data for `signTypedData` (viem / wagmi). Pass the result straight to the wallet.
 *
 *   const sig = await walletClient.signTypedData({ account, ...receiveAuthTypedData(...) })
 */
export function receiveAuthTypedData(chainId: number, token: Address, message: ReceiveAuthorization) {
  return {
    domain: tusd8Domain(chainId, token),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization" as const,
    message,
  };
}

/** A signature window that is valid at once (validAfter = 0, so clock drift can't reject it) and lasts `seconds`. */
export function authorizationWindow(seconds = 600, nowMs = Date.now()) {
  const now = BigInt(Math.floor(nowMs / 1000));
  return { validAfter: 0n, validBefore: now + BigInt(seconds) };
}
