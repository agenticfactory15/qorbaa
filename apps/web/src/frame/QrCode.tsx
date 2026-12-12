import { useEffect, useState } from 'react';

/** A QR code drawn as SVG (the library's black on white, the best contrast for cameras; no image request). */
export function QrCode({ value, label }: { value: string; label: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => { void import('qrcode').then(m => m.default.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })).then(setSvg, () => setSvg(null)); }, [value]);
  return svg ? <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} /> : null;
}
