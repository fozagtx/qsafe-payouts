"use client";

import Link from "next/link";
import type { ReactNode } from "react";

/** "Open app": always goes straight to the dashboard. The dashboard itself asks for a wallet if none is connected. */
export function OpenAppButton({ className, children = "Open app", onClick }: { className: string; children?: ReactNode; onClick?(): void }) {
  return (
    <Link href="/dashboard" prefetch className={className} onClick={() => onClick?.()}>
      {children}
    </Link>
  );
}
