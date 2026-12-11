"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useAccount } from "wagmi";

/** "Open app": go to the dashboard, offering the wallet picker first if no wallet is connected. */
export function OpenAppButton({ className, children = "Open app", onClick }: { className: string; children?: ReactNode; onClick?(): void }) {
  const { isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const router = useRouter();
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        onClick?.();
        router.push("/dashboard");
        if (!isConnected) openConnectModal?.();
      }}
    >
      {children}
    </button>
  );
}
