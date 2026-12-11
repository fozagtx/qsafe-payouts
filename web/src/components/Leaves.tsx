/** The 16 one-time keys of the current tree: used, available, and the one reserved for rotation. */
export function Leaves({ nextLeaf, total = 16 }: { nextLeaf: number; total?: number }) {
  return (
    <div className="leaves" role="img" aria-label={`${total - nextLeaf} of ${total} one-time keys left`}>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`leaf ${i < nextLeaf ? "used" : i === total - 1 ? "reserved" : ""}`}
          title={i < nextLeaf ? `Key #${i}: used` : i === total - 1 ? `Key #${i}: reserved for key rotation` : `Key #${i}: available`}
        />
      ))}
    </div>
  );
}
