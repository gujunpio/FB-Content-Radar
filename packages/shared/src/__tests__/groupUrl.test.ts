import { describe, expect, it } from 'vitest';
import { canonicalizeFacebookGroupUrl, parseBulkGroupText } from '../groupUrl.js';

describe('Facebook group URL cleaner & bulk paste parser', () => {
  it('strips query parameters, mobile hosts, trailing subpaths, and punctuation', () => {
    expect(
      canonicalizeFacebookGroupUrl('https://www.facebook.com/groups/397322123234101?locale=vi_VN')?.url,
    ).toBe('https://www.facebook.com/groups/397322123234101/');

    expect(
      canonicalizeFacebookGroupUrl('https://www.facebook.com/share/g/1ABWgV6LJy/?mibextid=wwXIfr')?.url,
    ).toBe('https://www.facebook.com/share/g/1ABWgV6LJy/');

    expect(
      canonicalizeFacebookGroupUrl('https://m.facebook.com/groups/1104252506349687/permalink/123456/?ref=share')?.url,
    ).toBe('https://www.facebook.com/groups/1104252506349687/');

    expect(
      canonicalizeFacebookGroupUrl('fb.com/groups/thanhmienquetacomback/about#top,')?.url,
    ).toBe('https://www.facebook.com/groups/thanhmienquetacomback/');

    // Reserved Facebook navigation routes are rejected
    expect(canonicalizeFacebookGroupUrl('https://www.facebook.com/groups/feed/')).toBeNull();
    expect(canonicalizeFacebookGroupUrl('https://example.com/groups/123')).toBeNull();
  });

  it('deduplicates messy pasted text and preserves optional inline group names', () => {
    const pasted = [
      '1. VIỆC LÀM BẮC NINH - https://www.facebook.com/groups/1104252506349687?locale=vi_VN',
      'https://m.facebook.com/groups/1104252506349687/members/',
      'https://www.facebook.com/groups/1104252506349687',
      'https://www.facebook.com/share/g/1ABWgV6LJy/?mibextid=wwXIfr',
      'https://www.facebook.com/share/g/1ABWgV6LJy',
      'Dòng ghi chú không có link nào cả',
      'https://web.facebook.com/groups/thanhmienquetacomback/buy_sell_discussion?ref=share',
    ].join('\n');

    const res = parseBulkGroupText(pasted, { defaultTier: 'A', defaultTags: ['viec-lam'] });

    expect(res.totalDetected).toBe(6);
    expect(res.duplicatesRemoved).toBe(3);
    expect(res.ignoredLines).toBe(1);
    expect(res.entries).toHaveLength(3);
    expect(res.entries[0]).toMatchObject({
      fbUrl: 'https://www.facebook.com/groups/1104252506349687/',
      name: 'VIỆC LÀM BẮC NINH',
      tier: 'A',
      tags: ['viec-lam'],
    });
    expect(res.entries[1]?.fbUrl).toBe('https://www.facebook.com/share/g/1ABWgV6LJy/');
    expect(res.entries[2]?.fbUrl).toBe('https://www.facebook.com/groups/thanhmienquetacomback/');
  });
});
