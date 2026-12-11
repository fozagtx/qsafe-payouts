import { formatUnits } from "viem";

export function short(value: string, head = 6, tail = 4): string {
  return value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
}

/** Short, human-friendly label for a bytes32 payout id. */
export function idLabel(id: string): string {
  return `#${id.slice(2, 6).toUpperCase()}-${id.slice(-4).toUpperCase()}`;
}

/** tUSD8 amount (6 decimals) with thousands separators. */
export function usd(amount: bigint, decimals = 6): string {
  const [i, f = ""] = formatUnits(amount, decimals).split(".");
  const frac = f.replace(/0+$/, "");
  return `${BigInt(i).toLocaleString("en-US")}${frac ? `.${frac.slice(0, 2).padEnd(2, "0")}` : ""}`;
}

export function dateTime(unixSeconds: bigint | number): string {
  return new Date(Number(unixSeconds) * 1000).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function randomId(): `0x${string}` {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}
