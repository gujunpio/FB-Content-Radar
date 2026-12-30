/**
 * Parse Vietnamese and English Facebook timestamps into UTC ISO-8601 strings.
 *
 * Rule (Section 2):
 * - Timezone for wall-clock dates without offset: Asia/Ho_Chi_Minh (UTC+7, no DST).
 * - Store UTC ISO-8601.
 * - Never invent a timestamp: return null when unreadable.
 */

const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

const ENGLISH_MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function vnWallClockToUtcIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - VN_UTC_OFFSET_MS;
  const date = new Date(utcMs);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

function getVnNowParts(now: Date): { year: number; month: number; day: number } {
  const vnShifted = new Date(now.getTime() + VN_UTC_OFFSET_MS);
  return {
    year: vnShifted.getUTCFullYear(),
    month: vnShifted.getUTCMonth() + 1,
    day: vnShifted.getUTCDate(),
  };
}

function parseClockTime(hourStr: string, minuteStr: string, meridiem?: string): { hour: number; minute: number } | null {
  let hour = Number.parseInt(hourStr, 10);
  const minute = Number.parseInt(minuteStr, 10);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) {
    return null;
  }

  if (meridiem) {
    const m = meridiem.toUpperCase();
    if (hour < 1 || hour > 12) {
      return null;
    }
    if (m === 'AM') {
      hour = hour === 12 ? 0 : hour;
    } else if (m === 'PM') {
      hour = hour === 12 ? 12 : hour + 12;
    }
  }

  if (hour < 0 || hour > 23) {
    return null;
  }
  return { hour, minute };
}

/**
 * Parse a unix timestamp (seconds) or ISO-8601 string or Vietnamese/English relative/absolute timestamp.
 */
export function parseFacebookTimestamp(
  raw: string | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!raw) {
    return null;
  }

  let text = raw
    .normalize('NFC')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) {
    return null;
  }

  // Strip Facebook's aria-labelledby suffix (e.g. "17 phút, 17 phút trước, xem bài viết" -> "17 phút")
  if (/(?:xem bài viết|view post|xem bình luận|view comment)/i.test(text) && text.includes(',')) {
    text = (text.split(',')[0] ?? '').trim();
  }

  // Strip leading Vietnamese or English weekday prefix (e.g. "Thứ Tư, 30 Tháng 12, 2026 lúc 10:49", "Tuesday, December 29, 2026 at 8:06 PM")
  text = text.replace(
    /^(?:thứ\s+(?:hai|ba|tư|năm|sáu|bảy|\d)|chủ\s+nhật|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\s*,\s*/i,
    '',
  );

  // 1. Unix seconds (e.g. data-utime="1735527600")
  if (/^\d{10}$/.test(text)) {
    const date = new Date(Number.parseInt(text, 10) * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  // 2. ISO-8601 with timezone offset or Z
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  // 3. "Just now" / "Vừa xong"
  if (/^(?:just now|vừa xong|mới đây)$/i.test(text)) {
    return now.toISOString();
  }

  // 4. Relative Vietnamese & English durations:
  // "15 phút", "15 phút trước", "2 giờ", "2 giờ trước", "3 ngày", "1 tuần", "15m", "2h", "3d", "1w", "2 hrs", "5 mins"
  const relativeMatch = text.match(
    /^(\d+)\s*(giây|s|sec|secs|seconds?|phút|phut|m|min|mins|minutes?|giờ|gio|h|hr|hrs|hours?|ngày|ngay|d|days?|tuần|tuan|w|wk|wks|weeks?|tháng|thang|mo|mos|months?|năm|nam|y|yr|yrs|years?)(?:\s+(?:trước|ago))?$/i,
  );
  if (relativeMatch && relativeMatch[1] && relativeMatch[2]) {
    const amount = Number.parseInt(relativeMatch[1], 10);
    const unit = relativeMatch[2].toLowerCase();
    let deltaMs = 0;

    if (unit === 'giây' || unit === 's' || unit.startsWith('sec')) {
      deltaMs = amount * 1_000;
    } else if (unit === 'phút' || unit === 'phut' || unit === 'm' || unit.startsWith('min')) {
      deltaMs = amount * 60_000;
    } else if (unit === 'giờ' || unit === 'gio' || unit === 'h' || unit.startsWith('hr') || unit.startsWith('hour')) {
      deltaMs = amount * 3_600_000;
    } else if (unit === 'ngày' || unit === 'ngay' || unit === 'd' || unit.startsWith('day')) {
      deltaMs = amount * 86_400_000;
    } else if (unit === 'tuần' || unit === 'tuan' || unit === 'w' || unit.startsWith('wk') || unit.startsWith('week')) {
      deltaMs = amount * 7 * 86_400_000;
    } else if (unit === 'tháng' || unit === 'thang' || unit.startsWith('mo')) {
      deltaMs = amount * 30 * 86_400_000;
    } else if (unit === 'năm' || unit === 'nam' || unit === 'y' || unit.startsWith('yr') || unit.startsWith('year')) {
      deltaMs = amount * 365 * 86_400_000;
    }

    if (deltaMs > 0) {
      return new Date(now.getTime() - deltaMs).toISOString();
    }
  }

  const vnNow = getVnNowParts(now);

  // 5. Today / Yesterday in Vietnamese or English
  const dayRelMatch = text.match(
    /^(hôm nay|hôm qua|today|yesterday)(?:\s+(?:lúc|at)\s+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?$/i,
  );
  if (dayRelMatch && dayRelMatch[1]) {
    const keyword = dayRelMatch[1].toLowerCase();
    const isYesterday = keyword === 'hôm qua' || keyword === 'yesterday';
    const baseUtc = new Date(
      Date.UTC(vnNow.year, vnNow.month - 1, vnNow.day - (isYesterday ? 1 : 0)),
    );
    const clock =
      dayRelMatch[2] && dayRelMatch[3]
        ? parseClockTime(dayRelMatch[2], dayRelMatch[3], dayRelMatch[4])
        : { hour: 12, minute: 0 };

    if (!clock) {
      return null;
    }
    return vnWallClockToUtcIso(
      baseUtc.getUTCFullYear(),
      baseUtc.getUTCMonth() + 1,
      baseUtc.getUTCDate(),
      clock.hour,
      clock.minute,
    );
  }

  // 6. Vietnamese absolute date: "29 tháng 12 lúc 18:45", "29 Tháng 12, 2026 lúc 18:45", "29 thg 12", "29/12/2026 18:45"
  const viDateMatch = text.match(
    /^(\d{1,2})\s*(?:tháng|thg)\s*(\d{1,2})(?:[,\s]+(\d{4}))?(?:\s+lúc\s+(\d{1,2}):(\d{2}))?$/i,
  );
  if (viDateMatch && viDateMatch[1] && viDateMatch[2]) {
    const day = Number.parseInt(viDateMatch[1], 10);
    const month = Number.parseInt(viDateMatch[2], 10);
    const year = viDateMatch[3] ? Number.parseInt(viDateMatch[3], 10) : inferYear(vnNow, month, day);
    const clock =
      viDateMatch[4] && viDateMatch[5]
        ? parseClockTime(viDateMatch[4], viDateMatch[5])
        : { hour: 0, minute: 0 };

    if (!clock) {
      return null;
    }
    return vnWallClockToUtcIso(year, month, day, clock.hour, clock.minute);
  }

  // 7. English Month Day[, Year] [at HH:MM AM/PM]
  const enMonthFirst = text.match(
    /^([a-z]+)\s+(\d{1,2})(?:,?\s*(\d{4}))?(?:\s+at\s+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?$/i,
  );
  if (enMonthFirst && enMonthFirst[1] && enMonthFirst[2]) {
    const month = ENGLISH_MONTHS[enMonthFirst[1].toLowerCase()];
    if (month) {
      const day = Number.parseInt(enMonthFirst[2], 10);
      const year = enMonthFirst[3]
        ? Number.parseInt(enMonthFirst[3], 10)
        : inferYear(vnNow, month, day);
      const clock =
        enMonthFirst[4] && enMonthFirst[5]
          ? parseClockTime(enMonthFirst[4], enMonthFirst[5], enMonthFirst[6])
          : { hour: 0, minute: 0 };
      if (!clock) {
        return null;
      }
      return vnWallClockToUtcIso(year, month, day, clock.hour, clock.minute);
    }
  }

  // 8. English Day Month [Year] [at HH:MM AM/PM]
  const enDayFirst = text.match(
    /^(\d{1,2})\s+([a-z]+)(?:,?\s*(\d{4}))?(?:\s+at\s+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?$/i,
  );
  if (enDayFirst && enDayFirst[1] && enDayFirst[2]) {
    const month = ENGLISH_MONTHS[enDayFirst[2].toLowerCase()];
    if (month) {
      const day = Number.parseInt(enDayFirst[1], 10);
      const year = enDayFirst[3]
        ? Number.parseInt(enDayFirst[3], 10)
        : inferYear(vnNow, month, day);
      const clock =
        enDayFirst[4] && enDayFirst[5]
          ? parseClockTime(enDayFirst[4], enDayFirst[5], enDayFirst[6])
          : { hour: 0, minute: 0 };
      if (!clock) {
        return null;
      }
      return vnWallClockToUtcIso(year, month, day, clock.hour, clock.minute);
    }
  }

  return null;
}

function inferYear(
  vnNow: { year: number; month: number; day: number },
  month: number,
  day: number,
): number {
  // If parsed month/day is more than 1 day ahead of current VN date, assume previous year.
  if (month > vnNow.month || (month === vnNow.month && day > vnNow.day + 1)) {
    return vnNow.year - 1;
  }
  return vnNow.year;
}
