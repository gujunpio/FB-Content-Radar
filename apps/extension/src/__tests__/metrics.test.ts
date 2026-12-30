import { describe, expect, it } from 'vitest';
import { parseCompactNumber } from '../parser/metrics.js';

describe('parseCompactNumber', () => {
  it('parses Vietnamese and English compact numbers', () => {
    expect(parseCompactNumber('120')).toBe(120);
    expect(parseCompactNumber('0')).toBe(0);
    expect(parseCompactNumber('1,2K')).toBe(1200);
    expect(parseCompactNumber('1.2K')).toBe(1200);
    expect(parseCompactNumber('1,2 N')).toBe(1200);
    expect(parseCompactNumber('1,2 nghìn')).toBe(1200);
    expect(parseCompactNumber('3 triệu')).toBe(3_000_000);
    expect(parseCompactNumber('1,5 tr')).toBe(1_500_000);
    expect(parseCompactNumber('2.4M')).toBe(2_400_000);
    expect(parseCompactNumber('1,2 tỷ')).toBe(1_200_000_000);
  });

  it('parses thousand-separated integers accurately', () => {
    expect(parseCompactNumber('1.234')).toBe(1234);
    expect(parseCompactNumber('1,234')).toBe(1234);
    expect(parseCompactNumber('12.345.678')).toBe(12_345_678);
  });

  it('extracts counts from metric labels', () => {
    expect(parseCompactNumber('34 bình luận')).toBe(34);
    expect(parseCompactNumber('12 lượt chia sẻ')).toBe(12);
    expect(parseCompactNumber('All reactions: 2.4K')).toBe(2400);
    expect(parseCompactNumber('Tất cả cảm xúc: 1,2K')).toBe(1200);
  });

  it('returns null for unreadable values instead of inventing 0', () => {
    expect(parseCompactNumber('')).toBeNull();
    expect(parseCompactNumber(null)).toBeNull();
    expect(parseCompactNumber('Thích')).toBeNull();
    expect(parseCompactNumber('Bình luận')).toBeNull();
    expect(parseCompactNumber('1.5')).toBeNull();
  });
});
