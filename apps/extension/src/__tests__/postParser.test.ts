import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseGroupFeed } from '../parser/postParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');

function loadFixtureDocument(filename: string): Document {
  const html = readFileSync(path.join(fixturesDir, filename), 'utf8');
  const parser = new DOMParser();
  return parser.parseFromString(html, 'text/html');
}

describe('parseGroupFeed against sanitized HTML fixtures', () => {
  const fixedNow = new Date('2026-12-30T03:00:00.000Z');

  it('parses Vietnamese public group feed, ignores nested comments, and computes 80% parseHealth', () => {
    const doc = loadFixtureDocument('vi-group-feed.html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/marketingvn/', fixedNow);

    expect(result.sessionState).toBe('logged_in');
    expect(result.stopReason).toBeNull();
    expect(result.groupKey).toBe('marketingvn');
    expect(result.groupName).toBe('Cộng đồng Digital Marketing Việt Nam');
    // 5 top-level posts (nested comment article excluded)
    expect(result.totalArticlesSeen).toBe(5);
    expect(result.capturedPosts).toHaveLength(5);
    expect(result.healthyPostsCount).toBe(4);
    expect(result.parseHealth).toBe(0.8);
    expect(result.meetsThreshold).toBe(true);

    const p1 = result.capturedPosts.find((p) => p.fbPostId === '1001001001');
    expect(p1).toBeDefined();
    expect(p1?.type).toBe('image');
    expect(p1?.imageUrls).toHaveLength(2);
    expect(p1?.reactions).toBe(1200);
    expect(p1?.comments).toBe(34);
    expect(p1?.shares).toBe(12);
    expect(p1?.postedAt).toBe('2026-12-30T01:00:00.000Z');
    // Nested comment text must not leak into post body
    expect(p1?.text).not.toContain('999 bình luận');

    const p2 = result.capturedPosts.find((p) => p.fbPostId === '1001001002');
    expect(p2?.type).toBe('video');
    expect(p2?.reactions).toBe(3_000_000);
    expect(p2?.comments).toBe(450);
    expect(p2?.shares).toBeNull();
    expect(p2?.postedAt).toBe('2026-12-29T07:30:00.000Z');

    const p3 = result.capturedPosts.find((p) => p.fbPostId === '1001001003');
    expect(p3?.type).toBe('link');
    expect(p3?.reactions).toBe(105);
    expect(p3?.comments).toBe(10);
    expect(p3?.shares).toBe(3);

    const p4 = result.capturedPosts.find((p) => p.fbPostId === '1001001004');
    expect(p4?.type).toBe('text');
    expect(p4?.text.endsWith('Xem thêm')).toBe(false);
    expect(p4?.reactions).toBe(15);
    expect(p4?.comments).toBeNull();
    expect(p4?.shares).toBeNull();

    // Post 5 has unreadable/absent metrics -> all null, NOT invented as 0
    const p5 = result.capturedPosts.find((p) => p.fbPostId === '1001001005');
    expect(p5?.reactions).toBeNull();
    expect(p5?.comments).toBeNull();
    expect(p5?.shares).toBeNull();
    expect(p5?.parseFlags.isHealthy).toBe(false);
  });

  it('parses English public group feed and filters non-FB CDN images', () => {
    const doc = loadFixtureDocument('en-group-feed.html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/growthglobal/', fixedNow);

    expect(result.sessionState).toBe('logged_in');
    expect(result.totalArticlesSeen).toBe(2);
    expect(result.parseHealth).toBe(1);

    const p1 = result.capturedPosts.find((p) => p.fbPostId === '2002002001');
    expect(p1?.imageUrls).toEqual(['https://scontent.fhan2-1.fna.fbcdn.net/v/t39.30808-6/test-a.jpg']);
    expect(p1?.reactions).toBe(2400);
    expect(p1?.comments).toBe(180);
    expect(p1?.shares).toBe(45);

    const p2 = result.capturedPosts.find((p) => p.fbPostId === '2002002002');
    expect(p2?.reactions).toBe(121); // "You and 120 others"
    expect(p2?.comments).toBe(15);
    expect(p2?.shares).toBeNull();
    expect(p2?.text).toBe('Anyone seeing higher CPMs this week?');
  });

  it('detects logged-out state while still parsing visible public group posts', () => {
    const doc = loadFixtureDocument('logged-out-group.html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/reviewcongnghe/', fixedNow);

    expect(result.sessionState).toBe('logged_out');
    expect(result.stopReason).toBeNull();
    expect(result.capturedPosts).toHaveLength(2);
    expect(result.parseHealth).toBe(1);
  });

  it('detects CAPTCHA / checkpoint block and reports blocked state', () => {
    const doc = loadFixtureDocument('checkpoint-blocked.html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/marketingvn/', fixedNow);

    expect(result.sessionState).toBe('blocked');
    expect(result.stopReason).toBe('captcha_detected');
    expect(result.capturedPosts).toHaveLength(0);
  });

  it('handles real 2026 Facebook group DOM: skips loading skeletons, reads [role=story_message] h3, bare comment/share counts, and Video player aria-label', () => {
    const doc = loadFixtureDocument('real-2026-vn-groups.html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/2457381621252720/', fixedNow);

    expect(result.sessionState).toBe('logged_out');
    // 3 real posts (2 trailing loading skeletons + 1 nested comment excluded)
    expect(result.totalArticlesSeen).toBe(3);
    expect(result.capturedPosts).toHaveLength(3);
    expect(result.parseHealth).toBe(1);

    const p1 = result.capturedPosts.find((p) => p.fbPostId === '4832875833703275');
    expect(p1?.authorName).toBe('Thành viên A');
    expect(p1?.text).toBe('Bộ sừng hay bộ trưởng vậy mn');
    expect(p1?.type).toBe('image');
    expect(p1?.imageUrls).toEqual(['https://scontent.fhph3-1.fna.fbcdn.net/v/t39.30808-6/photo-a.jpg']);
    expect(p1?.reactions).toBe(103);
    expect(p1?.comments).toBe(40);
    expect(p1?.shares).toBe(1);

    const p2 = result.capturedPosts.find((p) => p.fbPostId === '4832875833703276');
    expect(p2?.type).toBe('video');
    expect(p2?.imageUrls).toEqual([]); // static.xx.fbcdn.net UI image excluded
    expect(p2?.reactions).toBe(1);
    expect(p2?.comments).toBe(1);
    expect(p2?.shares).toBeNull();

    const p3 = result.capturedPosts.find((p) => p.fbPostId === '4830754757248716');
    expect(p3?.reactions).toBeNull();
    expect(p3?.comments).toBe(2);
    expect(p3?.shares).toBeNull();
    expect(p3?.postedAt).toBe('2026-12-21T19:38:00.000Z');
  });

  it('handles logged-in Facebook Comet SPA feeds where top-level posts omit role=article and a stale empty feed exists', () => {
    const doc = loadFixtureDocument('logged-in-comet-no-article.html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/1104252506349687/', fixedNow);

    expect(result.sessionState).toBe('logged_in');
    expect(result.totalArticlesSeen).toBe(2);
    expect(result.capturedPosts).toHaveLength(2);
    expect(result.parseHealth).toBe(1);

    const p1 = result.capturedPosts.find((p) => p.fbPostId === '29658999947114895');
    expect(p1?.authorName).toBe('Trung tâm đào tạo lái xe Bắc Ninh');
    expect(p1?.type).toBe('video');
    expect(p1?.reactions).toBe(42);
    expect(p1?.comments).toBe(18);
    expect(p1?.shares).toBe(5);
    expect(p1?.text).not.toContain('Học phí năm 2027');

    const p2 = result.capturedPosts.find((p) => p.fbPostId === '29658999947114900');
    expect(p2?.authorName).toBe('Tuyển dụng KCN Yên Phong');
    expect(p2?.type).toBe('image');
    expect(p2?.reactions).toBe(125);
    expect(p2?.comments).toBe(60);
    expect(p2?.shares).toBe(9);
  });

  it('extracts aria-describedby timestamps, Vietnamese comment aria-labels, and parent post ID from comment links when top permalink is obfuscated', () => {
    const html = `
      <!doctype html>
      <html lang="vi">
        <body>
          <nav aria-label="Tài khoản"></nav>
          <main role="main">
            <h1>VIỆC LÀM BẮC NINH</h1>
            <div role="feed">
              <div aria-posinset="1">
                <div data-ad-rendering-role="profile_name"><h2>Nguyễn Minh Ngọc</h2></div>
                <div id="ts-label">17 phút, 17 phút trước, xem bài viết</div>
                <div id="ts-desc">Thứ Tư, 30 Tháng 12, 2026 lúc 10:49</div>
                <a aria-labelledby="ts-label" aria-describedby="ts-desc" href="?__cft__[0]=obfuscated"></a>
                <div data-ad-rendering-role="story_message">Làm ngồi, phòng thường chuyên ca ngày</div>
                <div role="button" aria-label="Bày tỏ cảm xúc Thích về bài viết của Nguyễn Minh Ngọc">42</div>
                <div role="button" aria-label="Bình luận về bài viết của Nguyễn Minh Ngọc, 27 bình luận">27</div>
                <div role="article" aria-label="Bình luận dưới tên Ẩn danh vào 9 phút trước">
                  <a href="https://www.facebook.com/groups/1104252506349687/posts/29653947377620152/?comment_id=29654555084226048">9 phút</a>
                </div>
              </div>
            </div>
          </main>
        </body>
      </html>
    `;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/1104252506349687/', fixedNow);

    expect(result.totalArticlesSeen).toBe(1);
    expect(result.capturedPosts).toHaveLength(1);
    expect(result.parseHealth).toBe(1);

    const post = result.capturedPosts[0];
    expect(post?.fbPostId).toBe('29653947377620152');
    expect(post?.url).toBe('https://www.facebook.com/groups/1104252506349687/posts/29653947377620152/');
    expect(post?.authorName).toBe('Nguyễn Minh Ngọc');
    expect(post?.postedAt).toBe('2026-12-30T03:49:00.000Z');
    expect(post?.reactions).toBe(42);
    expect(post?.comments).toBe(27);
  });

  it('does not leak digits from pseudonymous author names into metrics and deduplicates doubled colored-bg text', () => {
    const html = `
      <!doctype html>
      <html lang="vi">
        <body>
          <nav aria-label="Tài khoản"></nav>
          <main role="main">
            <h1>VIỆC LÀM BẮC NINH</h1>
            <div role="feed">
              <div aria-posinset="1">
                <div data-ad-rendering-role="profile_name"><h2>SpeedyParsnip7922</h2></div>
                <a href="/groups/1104252506349687/posts/29658818080466415/" aria-label="2 giờ">2 giờ</a>
                <div data-ad-rendering-role="story_message">
                  <div>Tìm lương ngày vs 3n ạ ai có gt với ạ</div>
                  <div> Tìm lương ngày vs 3n ạ ai có gt với ạ</div>
                </div>
                <div role="button" aria-label="Bày tỏ cảm xúc Thích về bài viết của SpeedyParsnip7922"></div>
                <div role="button" aria-label="Bình luận về bài viết của SpeedyParsnip7922"></div>
                <div role="button" aria-label="Chia sẻ bài viết của SpeedyParsnip7922"></div>
              </div>
              <div aria-posinset="2">
                <div data-ad-rendering-role="profile_name"><h2>YellowChestnut6645</h2></div>
                <a href="/groups/1104252506349687/posts/29654187684262788/" aria-label="1 giờ">1 giờ</a>
                <div data-ad-rendering-role="story_message">
                  <span>Anh chị ơi có ai có việc gì làm không ạ</span><span>Anh chị ơi có ai có việc gì làm không ạ</span>
                </div>
                <div role="button" aria-label="Bày tỏ cảm xúc Thích về bài viết của YellowChestnut6645">8</div>
                <div role="button" aria-label="Bình luận về bài viết của YellowChestnut6645, 17 bình luận">17</div>
                <div role="button" aria-label="Chia sẻ bài viết của YellowChestnut6645"></div>
              </div>
            </div>
          </main>
        </body>
      </html>
    `;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/1104252506349687/', fixedNow);

    const p1 = result.capturedPosts.find((p) => p.fbPostId === '29658818080466415');
    expect(p1?.authorName).toBe('SpeedyParsnip7922');
    expect(p1?.text).toBe('Tìm lương ngày vs 3n ạ ai có gt với ạ');
    expect(p1?.reactions).toBeNull();
    expect(p1?.comments).toBeNull();
    expect(p1?.shares).toBeNull();

    const p2 = result.capturedPosts.find((p) => p.fbPostId === '29654187684262788');
    expect(p2?.authorName).toBe('YellowChestnut6645');
    expect(p2?.text).toBe('Anh chị ơi có ai có việc gì làm không ạ');
    expect(p2?.reactions).toBe(8);
    expect(p2?.comments).toBe(17);
    expect(p2?.shares).toBeNull();
  });

  it('ignores Facebook decoy meta/description gibberish on image-only posts without captions', () => {
    const html = `
      <!doctype html>
      <html lang="vi">
        <body>
          <nav aria-label="Tài khoản"></nav>
          <main role="main">
            <h1>VIỆC LÀM BẮC NINH</h1>
            <div role="feed">
              <div aria-posinset="1">
                <div data-ad-rendering-role="profile_name"><h2>Dụng Yonz Tuyển</h2></div>
                <a href="/groups/1104252506349687/posts/29659247133756843/" aria-label="30 phút">30 phút</a>
                <img src="https://scontent.fhph3-1.fna.fbcdn.net/v/t39.30808-6/img1.jpg" width="800" height="600" alt="Job">
                <div dir="auto">Facebook</div>
                <div data-ad-rendering-role="meta"><div dir="auto">Lq8Ed5hXb7.com</div></div>
                <div data-ad-rendering-role="title"><span dir="auto">Ảnh từ bài viết</span></div>
                <div data-ad-rendering-role="description"><span dir="auto">NDv9s6xOrkv6uO2mpMzQAdEb8d</span></div>
                <div role="button" aria-label="Bình luận về bài viết của Dụng Yonz Tuyển, 4 bình luận">4</div>
              </div>
            </div>
          </main>
        </body>
      </html>
    `;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const result = parseGroupFeed(doc, 'https://www.facebook.com/groups/1104252506349687/', fixedNow);

    expect(result.capturedPosts).toHaveLength(1);
    const post = result.capturedPosts[0];
    expect(post?.text).toBe('');
    expect(post?.type).toBe('image');
    expect(post?.imageUrls).toHaveLength(1);
    expect(post?.comments).toBe(4);
    expect(post?.parseFlags.hasContent).toBe(true);
    expect(post?.parseFlags.isHealthy).toBe(true);
  });
});
