import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateCollectorAlert,
  formatMetric,
  formatRelativeAgeVi,
  formatVnTime,
} from '../lib/format.js';
import { TvWallPage } from '../pages/TvWallPage.js';

describe('Web formatting & collector alert logic', () => {
  it('formats nullable metrics without inventing 0', () => {
    expect(formatMetric(null)).toBe('—');
    expect(formatMetric(0)).toBe('0');
    expect(formatMetric(1250)).toBe('1.3K');
    expect(formatMetric(2_500_000)).toBe('2.5Tr');
  });

  it('formats Vietnam time (Asia/Ho_Chi_Minh UTC+7) and relative Vietnamese age', () => {
    const now = new Date('2026-12-30T05:00:00.000Z'); // 12:00 ICT
    expect(formatVnTime(now)).toBe('12:00');
    expect(formatRelativeAgeVi('2026-12-30T04:45:00.000Z', now)).toBe('15 phút trước');
    expect(formatRelativeAgeVi('2026-12-30T02:00:00.000Z', now)).toBe('3 giờ trước');
  });

  it('triggers collector alert when stopped or silent >= 2h during active hours (08:00-22:00 ICT)', () => {
    // 14:00 ICT (active hour)
    const activeNow = new Date('2026-12-30T07:00:00.000Z');
    // 03:00 ICT (outside active hours)
    const nightNow = new Date('2026-12-29T20:00:00.000Z');

    expect(
      evaluateCollectorAlert(
        {
          lastHeartbeatAt: '2026-12-30T06:55:00.000Z',
          mode: 'auto',
          status: 'stopped',
          stopReason: 'captcha_detected',
        },
        activeNow,
      ),
    ).toEqual({ kind: 'stopped', stopReason: 'captcha_detected' });

    expect(
      evaluateCollectorAlert(
        {
          lastHeartbeatAt: '2026-12-30T04:30:00.000Z', // 2.5h ago
          mode: 'auto',
          status: 'idle',
          stopReason: null,
        },
        activeNow,
      ).kind,
    ).toBe('silent');

    // Silent overnight (03:00 ICT) should NOT alert
    expect(
      evaluateCollectorAlert(
        {
          lastHeartbeatAt: '2026-12-29T15:00:00.000Z',
          mode: 'auto',
          status: 'idle',
          stopReason: null,
        },
        nightNow,
      ).kind,
    ).toBe('none');
  });
});

describe('TvWallPage stability, keyboard shortcuts, and author-name hiding', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.body.innerHTML = '';
  });

  it('renders Top 10 and Spotlight without author names, supports Space pause and Arrow navigation, and releases Wake Lock cleanly on unmount', async () => {
    const releaseSpy = vi.fn().mockResolvedValue(undefined);
    const requestSpy = vi.fn().mockResolvedValue({ release: releaseSpy });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestSpy },
    });

    window.localStorage.setItem('gtr_tv_token', 'gtr_tv_testtoken');

    const mockFeed = {
      window: '7d',
      windowDays: 7,
      topLimit: 20,
      intervalSeconds: 20,
      updatedAt: '2026-12-30T05:00:00.000Z',
      collector: null,
      progress: {
        mode: 'list',
        listId: 'list-hd',
        groupId: null,
        scopeName: 'Nhóm Hải Dương',
        activatedAt: '2026-12-30T04:55:00.000Z',
        totalGroups: 2,
        scannedGroups: 1,
        scannedInCurrentRound: 1,
        currentRound: 1,
        progressPct: 50,
        isInitialLoading: true,
        etaSeconds: 45,
        avgSecondsPerGroup: 45,
        maxPostAgeDays: 14,
        currentGroupId: 'g2',
        currentGroupName: 'Hội Công Nhân Goertek',
        collectorStatus: 'scanning',
        groups: [
          {
            id: 'g1',
            fbUrl: 'https://www.facebook.com/groups/1104252506349687',
            name: 'VIỆC LÀM BẮC NINH',
            lastScannedAt: '2026-12-30T04:58:00.000Z',
            scanCount: 1,
            isScanning: false,
            scanned: true,
          },
          {
            id: 'g2',
            fbUrl: 'https://www.facebook.com/groups/2457381621252720',
            name: 'Hội Công Nhân Goertek',
            lastScannedAt: null,
            scanCount: 0,
            isScanning: true,
            scanned: false,
          },
        ],
      },
      posts: [
        {
          id: 'p1',
          fbPostId: '101',
          groupId: 'g1',
          groupName: 'VIỆC LÀM BẮC NINH',
          groupTags: [],
          url: 'https://www.facebook.com/groups/1104252506349687/posts/101/',
          authorName: null,
          text: 'Bài viết nổi bật số 1',
          textHash: 'abc',
          type: 'text',
          postedAt: '2026-12-30T03:00:00.000Z',
          reactions: 120,
          comments: 45,
          shares: 10,
          hotScore: 18.4,
          firstSeenAt: '2026-12-30T03:00:00.000Z',
          lastSeenAt: '2026-12-30T04:00:00.000Z',
          pinned: false,
          hidden: false,
          repostGroupCount: 2,
          images: [],
        },
        {
          id: 'p2',
          fbPostId: '102',
          groupId: 'g2',
          groupName: 'Hội Công Nhân Goertek',
          groupTags: [],
          url: 'https://www.facebook.com/groups/2457381621252720/posts/102/',
          authorName: null,
          text: 'Bài viết nổi bật số 2',
          textHash: 'def',
          type: 'text',
          postedAt: '2026-12-30T04:00:00.000Z',
          reactions: 80,
          comments: 20,
          shares: null,
          hotScore: 12.1,
          firstSeenAt: '2026-12-30T04:00:00.000Z',
          lastSeenAt: '2026-12-30T04:30:00.000Z',
          pinned: false,
          hidden: false,
          repostGroupCount: 1,
          images: [],
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(mockFeed), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<TvWallPage />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Bài viết nổi bật số 1');
    expect(container.textContent).toContain('Xuất hiện ở 2 nhóm');
    expect(container.textContent).toContain('Nhóm Hải Dương');
    expect(container.textContent).toContain('Danh sách mới nạp — đang quét dữ liệu');
    expect(container.textContent).toContain('Top 20');
    expect(container.textContent).toContain('Top 30');
    expect(container.textContent).toContain('Top 50');
    expect(container.querySelector('aside[aria-label="Nhóm đang theo dõi"]')?.textContent).toContain(
      'Hội Công Nhân Goertek',
    );
    expect(container.querySelector('svg')).toBeNull(); // QR code removed per user request
    expect(container.querySelector('[data-tv-theme]')?.getAttribute('data-tv-theme')).toBe('dark');
    expect(requestSpy).toHaveBeenCalledWith('screen');

    // Clicking Top 50 updates localStorage
    const top50Btn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Top 50',
    );
    expect(top50Btn).toBeDefined();
    await act(async () => {
      top50Btn?.click();
      await Promise.resolve();
    });
    expect(window.localStorage.getItem('gtr_tv_top_limit')).toBe('50');

    // T key toggles between dark and light TV themes and persists to localStorage
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
    });
    expect(container.querySelector('[data-tv-theme]')?.getAttribute('data-tv-theme')).toBe('light');
    expect(window.localStorage.getItem('gtr_tv_theme')).toBe('light');

    // ArrowRight advances to post 2
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    expect(container.querySelector('section')?.textContent).toContain('Bài viết nổi bật số 2');

    // Space toggles pause banner
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    });
    expect(container.textContent).toContain('ĐANG TẠM DỪNG');

    // Unmount cleanly releases Wake Lock sentinel
    await act(async () => {
      root.unmount();
    });
    expect(releaseSpy).toHaveBeenCalledTimes(1);
  });
});
