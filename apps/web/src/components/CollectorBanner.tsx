import { evaluateCollectorAlert, type CollectorStatusInfo } from '../lib/format.js';
import { VI } from '../vi.js';

interface CollectorBannerProps {
  collector: CollectorStatusInfo | null;
}

export function CollectorBanner({ collector }: CollectorBannerProps) {
  const alert = evaluateCollectorAlert(collector);
  if (alert.kind === 'none') {
    return null;
  }

  const isDanger = alert.kind === 'stopped';
  const message =
    alert.kind === 'stopped'
      ? VI.collectorBanner.stopped(alert.stopReason ?? null)
      : alert.kind === 'silent'
        ? VI.collectorBanner.silent(alert.lastSeen ?? '—')
        : VI.collectorBanner.noHeartbeat;

  // DESIGN.md promo-banner: full-width high-contrast strip above main content
  return (
    <div
      role={isDanger ? 'alert' : 'status'}
      className={
        isDanger
          ? 'bg-meta-critical px-5 py-3 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas'
          : 'bg-meta-warning px-5 py-3 text-[14px] font-bold tracking-[-0.14px] text-meta-ink-deep'
      }
    >
      <div className="mx-auto max-w-7xl">{message}</div>
    </div>
  );
}
