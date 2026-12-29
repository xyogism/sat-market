import qrcode from "qrcode-generator";

/**
 * A QR code as inline SVG, drawn on the server (no image request, no
 * JavaScript, same size on every render). White modules on a dark card would
 * be unreadable to some phones, so it is always dark-on-white with a quiet zone.
 */
export function QrCode({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  }
  const size = n + quiet * 2;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className={className} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
