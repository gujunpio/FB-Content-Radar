import { describe, expect, it } from 'vitest';
import {
  canonicalizeGroupUrl,
  extractGroupKeyFromUrl,
  extractPermalinkFromHref,
  isAllowedFacebookCdnImage,
  isGroupPageUrl,
  isProfileUrl,
} from '../parser/permalink.js';

describe('permalink and URL utilities', () => {
  it('identifies public group pages and excludes Facebook group navigation feeds', () => {
    expect(isGroupPageUrl('https://www.facebook.com/groups/marketingvn/')).toBe(true);
    expect(isGroupPageUrl('https://web.facebook.com/groups/1234567890?sorting_setting=CHRONOLOGICAL')).toBe(
      true,
    );
    expect(isGroupPageUrl('https://www.facebook.com/groups/feed/')).toBe(false);
    expect(isGroupPageUrl('https://www.facebook.com/groups/discover/')).toBe(false);
    expect(extractGroupKeyFromUrl('https://www.facebook.com/groups/marketingvn/posts/999/')).toBe(
      'marketingvn',
    );
    expect(canonicalizeGroupUrl('https://web.facebook.com/groups/marketingvn/?ref=share')).toBe(
      'https://www.facebook.com/groups/marketingvn/',
    );
  });

  it('extracts canonical post permalinks and strips tracking query parameters', () => {
    const base = 'https://www.facebook.com/groups/marketingvn/';

    expect(
      extractPermalinkFromHref('/groups/marketingvn/posts/1001001001/?__cft__[0]=abc&__tn__=def', base),
    ).toEqual({
      fbPostId: '1001001001',
      url: 'https://www.facebook.com/groups/marketingvn/posts/1001001001/',
    });

    expect(
      extractPermalinkFromHref('/groups/marketingvn/permalink/2002002002/', base),
    ).toEqual({
      fbPostId: '2002002002',
      url: 'https://www.facebook.com/groups/marketingvn/posts/2002002002/',
    });

    expect(
      extractPermalinkFromHref('/groups/marketingvn/?multi_permalinks=3003003003&notif_id=1', base),
    ).toEqual({
      fbPostId: '3003003003',
      url: 'https://www.facebook.com/groups/marketingvn/posts/3003003003/',
    });

    expect(
      extractPermalinkFromHref('/photo/?fbid=999&set=gm.4004004004', base, 'marketingvn'),
    ).toEqual({
      fbPostId: '4004004004',
      url: 'https://www.facebook.com/groups/marketingvn/posts/4004004004/',
    });
  });

  it('enforces Facebook CDN host allowlist and filters emoji/sprite URLs', () => {
    expect(
      isAllowedFacebookCdnImage('https://scontent.fsgn5-2.fna.fbcdn.net/v/t39.30808-6/photo1.jpg'),
    ).toBe(true);
    expect(isAllowedFacebookCdnImage('https://cdn.example.com/photo.jpg')).toBe(false);
    expect(
      isAllowedFacebookCdnImage('https://static.xx.fbcdn.net/images/emoji.php/v9/t1/1/16/1f525.png'),
    ).toBe(false);
  });

  it('detects profile URLs so they can be redacted', () => {
    expect(isProfileUrl('https://www.facebook.com/user/123456')).toBe(true);
    expect(isProfileUrl('/profile.php?id=100012345')).toBe(true);
    expect(isProfileUrl('/groups/marketingvn/user/100012345/')).toBe(true);
    expect(isProfileUrl('/groups/marketingvn/posts/1001001001/')).toBe(false);
  });
});
