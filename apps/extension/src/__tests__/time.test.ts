import { describe, expect, it } from 'vitest';
import { parseFacebookTimestamp } from '../parser/time.js';

describe('parseFacebookTimestamp', () => {
  // 2026-12-30 10:00:00 Asia/Ho_Chi_Minh = 2026-12-30T03:00:00.000Z
  const fixedNow = new Date('2026-12-30T03:00:00.000Z');

  it('parses Vietnamese and English relative times to UTC ISO-8601', () => {
    expect(parseFacebookTimestamp('Vừa xong', fixedNow)).toBe('2026-12-30T03:00:00.000Z');
    expect(parseFacebookTimestamp('Just now', fixedNow)).toBe('2026-12-30T03:00:00.000Z');
    expect(parseFacebookTimestamp('15 phút trước', fixedNow)).toBe('2026-12-30T02:45:00.000Z');
    expect(parseFacebookTimestamp('2 giờ', fixedNow)).toBe('2026-12-30T01:00:00.000Z');
    expect(parseFacebookTimestamp('3d', fixedNow)).toBe('2026-12-27T03:00:00.000Z');
    expect(parseFacebookTimestamp('1 tuần', fixedNow)).toBe('2026-12-23T03:00:00.000Z');
  });

  it('parses wall-clock Asia/Ho_Chi_Minh dates into UTC', () => {
    // 2026-12-29 14:30 ICT -> 2026-12-29 07:30 UTC
    expect(parseFacebookTimestamp('Hôm qua lúc 14:30', fixedNow)).toBe('2026-12-29T07:30:00.000Z');
    expect(parseFacebookTimestamp('Yesterday at 2:30 PM', fixedNow)).toBe('2026-12-29T07:30:00.000Z');
    // 2026-12-29 18:45 ICT -> 2026-12-29 11:45 UTC
    expect(parseFacebookTimestamp('29 tháng 12 lúc 18:45', fixedNow)).toBe('2026-12-29T11:45:00.000Z');
    expect(parseFacebookTimestamp('Thứ Tư, 30 Tháng 12, 2026 lúc 10:49', fixedNow)).toBe(
      '2026-12-30T03:49:00.000Z',
    );
    expect(parseFacebookTimestamp('Thứ Ba, 29 Tháng 12, 2026 lúc 22:20', fixedNow)).toBe(
      '2026-12-29T15:20:00.000Z',
    );
    expect(parseFacebookTimestamp('17 phút, 17 phút trước, xem bài viết', fixedNow)).toBe(
      '2026-12-30T02:43:00.000Z',
    );
    expect(parseFacebookTimestamp('December 29, 2026 at 6:45 PM', fixedNow)).toBe(
      '2026-12-29T11:45:00.000Z',
    );
  });

  it('parses unix seconds and ISO strings', () => {
    expect(parseFacebookTimestamp('1767063600', fixedNow)).toBe('2025-12-30T03:00:00.000Z');
    expect(parseFacebookTimestamp('2026-12-30T03:00:00+07:00', fixedNow)).toBe(
      '2025-12-30T20:00:00.000Z'.replace('2025', '2026').replace('30', '29'),
    );
  });

  it('returns null for unreadable strings', () => {
    expect(parseFacebookTimestamp('', fixedNow)).toBeNull();
    expect(parseFacebookTimestamp('Xem thêm', fixedNow)).toBeNull();
    expect(parseFacebookTimestamp('Sponsored', fixedNow)).toBeNull();
  });
});
