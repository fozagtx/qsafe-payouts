import { treasuryAbi, factoryAbi } from "@aevum-kit/aevum";
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, UserRejectedRequestError, type Hex } from "viem";

/**
 * The contract error name behind any revert, however the wallet or RPC wrapped it.
 * Some wallets hand back only the raw 4-byte selector ("custom error 0x3849e562"); this decodes it too.
 */
export function revertName(error: unknown): string | null {
  if (error instanceof BaseError) {
    const rev = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (rev instanceof ContractFunctionRevertedError && rev.data?.errorName) return rev.data.errorName;
  }
  const text = error instanceof Error ? fullMessage(error) : String(error);
  for (const m of text.matchAll(/0x[0-9a-fA-F]{8}(?![0-9a-fA-F])/g)) {
    for (const abi of [treasuryAbi, factoryAbi]) {
      try {
        return decodeErrorResult({ abi, data: m[0] as Hex }).errorName;
      } catch {
        // Not this ABI's error.
      }
    }
  }
  return null;
}

/** Turns wallet / RPC / revert errors into one sentence a user can act on. */
export function explain(error: unknown): string {
  if (!(error instanceof Error)) return "Something went wrong. Try again.";
  // MetaMask won't add a network whose RPC URL another saved network already uses.
  const dup = /same RPC endpoint as existing network for chain \w+ \('([^']*)'\)/.exec(fullMessage(error));
  if (dup) return `Your wallet already has a network ("${dup[1]}") using the same RPC address. Edit or remove that network in your wallet, then try again.`;
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You cancelled the request in your wallet. Nothing was sent.";
    const named = revertName(error);
    if (named && named in CONTRACT_ERRORS) return CONTRACT_ERRORS[named];
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const reason = revert.reason ?? "";
      if (/invalid signature/i.test(reason)) return "The signature doesn't match this payout. Sign again.";
      if (/expired/i.test(reason)) return "Your signature expired before it was submitted. Nothing was charged. Sign again.";
      if (/exceeds balance|insufficient/i.test(reason)) return "Not enough tUSD8 for this.";
      if (/allowance/i.test(reason)) return "The token approval is too low. Approve again.";
      if (reason) return reason;
    }
    if (/insufficient funds/i.test(error.message)) return "Not enough tQDAY for gas. Get some free at faucet.qday.info.";
    return error.shortMessage;
  }
  return error.message;
}

/** QSafeTreasury custom errors in plain words. */
export const CONTRACT_ERRORS: Record<string, string> = {
  BadHashSignature: "Quantum-safe signature invalid: payout blocked.",
  BadEcdsaSignature: "The wallet signature isn't from the treasury owner: blocked.",
  WrongLeaf: "That one-time key was already used, or it isn't the next one. Refresh and sign again.",
  TreeExhausted: "No one-time keys left for payouts. Rotate to a new key tree on Setup.",
  NeedsHybridApproval: "Loosening the policy needs the quantum-safe signature too, not just the wallet.",
  IsPaused: "Payouts are paused.",
  IsRevoked: "The treasury is revoked. Payouts are off for good.",
  Expired: "The payout policy has expired.",
  DeadlinePassed: "The signed request expired before it reached the chain. Sign again.",
  BadNonce: "Another approval landed first. Refresh and sign again.",
  PayoutUsed: "This payout was already made.",
  ZeroAmount: "The amount must be more than zero.",
  PayeeNotAllowed: "This payee isn't on the allowlist.",
  OverPerPayoutCap: "The amount is over the per-payout cap.",
  OverDailyCap: "The amount would go over today's cap.",
  InsufficientBalance: "The treasury doesn't hold enough tUSD8 for this.",
  NotOwner: "Only the treasury owner can do this.",
};

/** Wallet errors often hide the real reason in `cause` or `data.cause`. */
function fullMessage(error: unknown, depth = 0): string {
  if (!error || typeof error !== "object" || depth > 5) return "";
  const e = error as { message?: unknown; details?: unknown; cause?: unknown; data?: { cause?: unknown; message?: unknown } };
  return [e.message, e.details, e.data?.message, fullMessage(e.cause, depth + 1), fullMessage(e.data?.cause, depth + 1)]
    .filter((m) => typeof m === "string" && m)
    .join(" | ");
}
