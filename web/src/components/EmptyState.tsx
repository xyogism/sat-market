/** Friendly message shown when the database has no data (yet). */
export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-card/50 p-8 text-center">
      <p className="text-lg font-medium">{title}</p>
      <div className="mt-2 text-sm text-muted">
        {children ?? (
          <>
            The worker hasn&apos;t stored any prices for this yet. Start it with{" "}
            <code className="text-btc">docker compose up -d worker</code> or run a backfill:{" "}
            <code className="text-btc">npm run backfill</code> in <code>/worker</code>.
          </>
        )}
      </div>
    </div>
  );
}
