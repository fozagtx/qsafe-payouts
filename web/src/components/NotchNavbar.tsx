"use client";

// Notch navbar from Tranchflow (same author), restyled with plain CSS.
import Link from "next/link";
import { useState } from "react";

import { Mark } from "@/components/Mark";
import { OpenAppButton } from "@/components/OpenAppButton";

const LINKS = [
  { label: "How it works", href: "/#how" },
  { label: "Attack drill", href: "/drill" },
  { label: "Docs", href: "/docs" },
  { label: "FAQs", href: "/#faq" },
];

const Hair = () => (
  <svg className="nn-hair" preserveAspectRatio="none" aria-hidden>
    <line x1="0" y1="0.5" x2="100%" y2="0.5" stroke="currentColor" strokeOpacity={0.09} strokeWidth={1} />
  </svg>
);

export function NotchNavbar() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <header className="nn">
        <div className="nn-side">
          <Hair />
        </div>
        <div className="nn-notch">
          <div className="nn-curve">
            <div className="nn-fill" style={{ clipPath: "path('M0 0 H40 V56 C20 56 20 36 0 36 Z')" }} />
            <svg viewBox="0 0 40 56" aria-hidden>
              <path d="M0 35.5 C20 35.5 20 55.5 40 55.5" fill="none" stroke="currentColor" strokeOpacity={0.09} />
            </svg>
          </div>
          <div className="nn-body">
            <div className="nn-fill">
              <Hair />
            </div>
            <div className="nn-row">
              <div className="nn-left">
                <Link href="/" className="nn-brand" aria-label="QSafe Payouts home">
                  <Mark size={22} />
                  <span>QSafe Payouts</span>
                </Link>
                <nav className="nn-links">
                  {LINKS.map((l) => (
                    <Link key={l.label} href={l.href}>
                      {l.label}
                    </Link>
                  ))}
                </nav>
              </div>
              <OpenAppButton className="nn-cta" />
              <button className="nn-burger" onClick={() => setOpen(!open)} aria-label="Toggle menu" aria-expanded={open}>
                {open ? "✕" : "☰"}
              </button>
            </div>
          </div>
          <div className="nn-curve">
            <div className="nn-fill" style={{ clipPath: "path('M0 0 H40 V36 C20 36 20 56 0 56 Z')" }} />
            <svg viewBox="0 0 40 56" aria-hidden>
              <path d="M0 55.5 C20 55.5 20 35.5 40 35.5" fill="none" stroke="currentColor" strokeOpacity={0.09} />
            </svg>
          </div>
        </div>
        <div className="nn-side">
          <Hair />
        </div>
      </header>
      {open && (
        <nav className="nn-menu">
          {LINKS.map((l) => (
            <Link key={l.label} href={l.href} onClick={() => setOpen(false)}>
              {l.label}
            </Link>
          ))}
          <OpenAppButton className="nn-cta" onClick={() => setOpen(false)} />
        </nav>
      )}
    </>
  );
}
