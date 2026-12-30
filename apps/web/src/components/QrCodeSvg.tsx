import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

interface QrCodeSvgProps {
  value: string;
  label: string;
  className?: string;
}

/**
 * Pure SVG QR code renderer (no canvas/blob URLs, zero memory accumulation across 8h+ TV runs).
 */
export function QrCodeSvg({ value, label, className }: QrCodeSvgProps) {
  const [svgMarkup, setSvgMarkup] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const svg = await QRCode.toString(value, {
          type: 'svg',
          margin: 1,
          errorCorrectionLevel: 'M',
          color: {
            dark: '#0f172a',
            light: '#ffffff',
          },
        });
        if (!cancelled) {
          setSvgMarkup(svg);
        }
      } catch {
        if (!cancelled) {
          setSvgMarkup('');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [value]);

  return (
    <div
      role="img"
      aria-label={label}
      className={className}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}
