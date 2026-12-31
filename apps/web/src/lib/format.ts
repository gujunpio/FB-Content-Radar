const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
const ACTIVE_START_HOUR = 8;
const ACTIVE_END_HOUR = 22;
const SILENT_THRESHOLD_MS = 2 * 60 * 60 * 1000; // 2 hours (Section 10)

export interface CollectorStatusInfo {
  lastHeartbeatAt: string;
  mode: string;
  status: string;
  stopReason: string | null;
}

/**
 * Format an ISO-8601 UTC timestamp in Asia/Ho_Chi_Minh (dd/MM HH:mm).
 */
export function formatVnDateTime(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * Format HH:mm in Asia/Ho_Chi_Minh for TV wall "last updated".
 */
export function formatVnTime(iso: string | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * Format Vietnamese relative post age (e.g. "15 phút trước", "3 giờ trước", "2 ngày trước").
 */
export function formatRelativeAgeVi(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) {
    return '—';
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return '—';
  }
  const diffMin = Math.max(0, Math.floor((now.getTime() - ms) / 60_000));
  if (diffMin < 1) {
    return 'Vừa xong';
  }
  if (diffMin < 60) {
    return `${diffMin} phút trước`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours} giờ trước`;
  }
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} ngày trước`;
}

/**
 * Format estimated remaining seconds into concise Vietnamese ETA text.
 */
export function formatEtaVi(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) {
    return `~${Math.max(10, safe)} giây`;
  }
  const mins = Math.ceil(safe / 60);
  if (mins < 60) {
    return `~${mins} phút`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `~${hours} giờ ${remMins} phút` : `~${hours} giờ`;
}

/**
 * Format nullable engagement metric cleanly (never invents 0 for null).
 */
export function formatMetric(value: number | null): string {
  if (value === null) {
    return '—';
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}Tr`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(value);
}

/**
 * Get current hour (0-23) in Asia/Ho_Chi_Minh timezone.
 */
export function getVnHour(now: Date = new Date()): number {
  const vnShifted = new Date(now.getTime() + 7 * 3_600_000);
  return vnShifted.getUTCHours();
}

/**
 * Evaluate whether the collector warning banner should be shown (Section 10):
 * - Collector status is 'stopped' or 'error', OR
 * - Silent for >= 2 hours during active hours (08:00-22:00 Asia/Ho_Chi_Minh).
 */
export function evaluateCollectorAlert(
  collector: CollectorStatusInfo | null,
  now: Date = new Date(),
): { kind: 'none' | 'stopped' | 'silent' | 'missing'; stopReason?: string | null; lastSeen?: string } {
  const vnHour = getVnHour(now);
  const inActiveHours = vnHour >= ACTIVE_START_HOUR && vnHour < ACTIVE_END_HOUR;

  if (!collector) {
    return inActiveHours ? { kind: 'missing' } : { kind: 'none' };
  }

  if (collector.status === 'stopped' || collector.status === 'error') {
    return { kind: 'stopped', stopReason: collector.stopReason };
  }

  if (inActiveHours) {
    const lastMs = Date.parse(collector.lastHeartbeatAt);
    if (Number.isFinite(lastMs) && now.getTime() - lastMs >= SILENT_THRESHOLD_MS) {
      return { kind: 'silent', lastSeen: formatVnDateTime(collector.lastHeartbeatAt) };
    }
  }

  return { kind: 'none' };
}
