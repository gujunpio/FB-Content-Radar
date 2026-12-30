import { describe, expect, it } from 'vitest';
import { sanitizeFeedHtml } from '../parser/sanitizer.js';

describe('sanitizeFeedHtml', () => {
  it('strips scripts, inline handlers, profile URLs, emails, and Vietnamese phone numbers', () => {
    const rawHtml = `
      <!doctype html>
      <html>
        <body>
          <h1>Test Group</h1>
          <div role="feed">
            <script>alert('xss')</script>
            <div role="article" onclick="evil()">
              <a href="https://www.facebook.com/profile.php?id=100012345">Author</a>
              <a href="/groups/testgroup/user/998877/">Member</a>
              <a href="/groups/testgroup/posts/555666/">2 giờ</a>
              <p>Liên hệ test.user@example.com hoặc gọi 0912 345 678 / +84 988-777-666</p>
            </div>
          </div>
        </body>
      </html>
    `;
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    const sanitized = sanitizeFeedHtml(doc);

    expect(sanitized).not.toContain('<script>');
    expect(sanitized).not.toContain('onclick');
    expect(sanitized).not.toContain('profile.php');
    expect(sanitized).not.toContain('/user/998877');
    expect(sanitized).not.toContain('test.user@example.com');
    expect(sanitized).not.toContain('0912 345 678');
    expect(sanitized).not.toContain('+84 988-777-666');
    expect(sanitized).toContain('#redacted-profile');
    expect(sanitized).toContain('[redacted-email]');
    expect(sanitized).toContain('[redacted-phone]');
    // Preserves post permalink structure for parser fixture debugging
    expect(sanitized).toContain('/groups/testgroup/posts/555666/');
  });
});
