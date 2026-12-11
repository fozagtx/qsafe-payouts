// QSafe mark: a shield holding a small Merkle tree. The root is solid; the
// leaves are the one-time keys, the last one an outline (kept for rotation).
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2.2 20 5.4v6.2c0 4.9-3.4 8.6-8 10.2-4.6-1.6-8-5.3-8-10.2V5.4z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="12" cy="8" r="1.9" fill="currentColor" />
      <path d="M12 9.9v2.2M9.5 14.4 12 12.1l2.55 2.35" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="8.4" cy="15.4" r="1.5" fill="currentColor" />
      <circle cx="15.6" cy="15.4" r="1.4" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}
