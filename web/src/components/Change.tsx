import { formatPct } from "@/lib/format";

/**
 * A percentage, green when up and red when down.
 * `invert` flips the colours, for prices you PAY: cheaper (down) is good news.
 */
export function Change({
  value,
  className = "",
  invert = false,
}: {
  value: number | null;
  className?: string;
  invert?: boolean;
}) {
  if (value === null || !Number.isFinite(value)) return <span className={`text-muted ${className}`}>n/a</span>;
  const good = invert ? value < 0 : value > 0;
  const bad = invert ? value > 0 : value < 0;
  const color = good ? "text-up" : bad ? "text-down" : "text-muted";
  return <span className={`${color} ${className}`}>{formatPct(value)}</span>;
}
