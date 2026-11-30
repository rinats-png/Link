import { useMemo } from 'react';
import QRCode from 'qrcode';

/**
 * QR code as SVG. Colors come from the CSS variables --qr-bg and --qr-fg (set from tokens in remote.css), so it follows
 * the theme but always stays dark-on-light, which phone cameras read reliably.
 */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = useMemo(() => {
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    let path = '';
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        if (!qr.modules.get(y, x)) {
          x++;
          continue;
        }
        let run = 1;
        while (x + run < n && qr.modules.get(y, x + run)) run++;
        path += `M${x + 2} ${y + 2}h${run}v1h-${run}z`;
        x += run;
      }
    }
    return { size: n + 4, d: path };
  }, [text]);
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="var(--qr-bg)" />
      <path d={d} fill="var(--qr-fg)" />
    </svg>
  );
}
