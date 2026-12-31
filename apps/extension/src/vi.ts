/**
 * Centralised Vietnamese UI strings for the Group Trend Radar Chrome extension popup.
 * Rule (Section 2): All UI text in Vietnamese (vi.ts); code/comments/docs in English.
 */

export const VI = {
  appTitle: 'Group Trend Radar',
  phaseBadge: 'Collector',
  assistModeLabel: 'Ghi nhận tự động khi bạn lướt nhóm',
  assistModeOn: 'Đang bật',
  assistModeOff: 'Đang tắt',
  modeSection: {
    heading: 'Chế độ thu thập',
    assist: 'Hỗ trợ (Assist)',
    auto: 'Tự động (Auto)',
    statusLabel: 'Trạng thái',
    statuses: {
      idle: 'Sẵn sàng',
      scanning: 'Đang quét nhóm...',
      paused: 'Tạm dừng',
      stopped: 'ĐÃ DỪNG AN TOÀN',
      error: 'Có lỗi',
    },
    todayProgress: (done: number, cap: number, continuous: boolean) =>
      continuous || cap === 0
        ? `Hôm nay: ${done} nhóm (chạy liên tục · không giới hạn)`
        : `Hôm nay: ${done}/${cap} nhóm`,
    sessionProgress: (done: number, limit: number, continuous: boolean) =>
      continuous ? 'Không nghỉ giữa phiên (hết công suất)' : `Phiên hiện tại: ${done}/${limit}`,
    continuousToggleLabel: 'Chạy liên tục không dừng (mặc định · tắt nghỉ giữa phiên & khung giờ)',
    queuePending: (count: number) => `Hàng đợi gửi lên máy chủ: ${count} gói`,
    breakUntil: (timeStr: string) => `Đang nghỉ giữa phiên đến ${timeStr}`,
    manualResume: 'Tiếp tục thủ công',
    manualStop: 'Dừng khẩn cấp',
    uploadNow: 'Gửi hàng đợi ngay',
    stoppedNotice: (reason: string | null) =>
      `Đã dừng toàn bộ thu thập theo luật an toàn${reason ? ` (${reason})` : ''}. Chỉ tiếp tục sau khi bạn kiểm tra và bấm nút thủ công.`,
  },
  autoSettings: {
    summary: 'Cài đặt máy chủ & tốc độ (Auto)',
    workerUrlLabel: 'Địa chỉ Cloudflare Worker (URL)',
    workerUrlPlaceholder: 'https://group-trend-radar.<subdomain>.workers.dev',
    ingestTokenLabel: 'Ingest Token (tạo trong trang Cài đặt web)',
    activeHoursLabel: 'Khung giờ hoạt động (giờ VN)',
    dailyCapLabel: 'Giới hạn nhóm/ngày (khi tắt chạy liên tục; 0 = không giới hạn)',
    sessionLimitLabel: 'Số nhóm mỗi phiên trước khi nghỉ (khi bật nghỉ)',
    breakMinLabel: 'Nghỉ tối thiểu (phút, khi bật nghỉ)',
    breakMaxLabel: 'Nghỉ tối đa (phút, khi bật nghỉ)',
    maxPostsLabel: 'Tối đa bài/nhóm',
    maxDurationLabel: 'Thời gian tối đa/nhóm (giây)',
    maxPostAgeDaysLabel: 'Chỉ quét bài trong vòng (ngày, 1–30)',
    saveBtn: 'Lưu cài đặt',
    saved: 'Đã lưu cài đặt bộ thu thập.',
    invalidUrl: 'Địa chỉ Worker phải bắt đầu bằng https:// hoặc http://127.0.0.1 / localhost.',
  },
  currentTabHeading: 'Trang hiện tại',
  notOnGroupPage: 'Hãy mở một trang Nhóm Facebook công khai (/groups/...) để thu thập.',
  sessionStates: {
    logged_in: 'Đã đăng nhập',
    logged_out: 'Chưa đăng nhập',
    blocked: 'Phát hiện chặn / checkpoint',
    unknown: 'Chưa xác định',
  },
  actions: {
    scanNow: 'Quét màn hình hiện tại',
    scanning: 'Đang quét...',
    exportJson: 'Xuất báo cáo JSON',
    exportFixture: 'Lưu mẫu HTML đã làm sạch',
    clearData: 'Xóa dữ liệu tạm',
    confirmClear: 'Nhấn lần nữa để xác nhận xóa toàn bộ dữ liệu tạm',
  },
  summary: {
    sectionLabel: 'Tóm tắt kết quả quét',
    groups: 'Nhóm đã quét',
    posts: 'Bài viết đã lưu',
    health: 'Tỷ lệ đọc đạt chuẩn',
    thresholdNote: 'Mục tiêu đọc đạt chuẩn: ≥ 80% bài có liên kết, nội dung và tương tác.',
    lowHealthWarning: 'Cảnh báo: Tỷ lệ đọc đạt chuẩn dưới 80%. Hãy xuất mẫu HTML để kiểm tra bộ chọn.',
    blockedWarning: 'Đã phát hiện tường đăng nhập, checkpoint hoặc chặn. Hệ thống đã dừng và lưu trạng thái.',
  },
  groupsTable: {
    heading: 'Báo cáo từng nhóm (cục bộ)',
    empty: 'Chưa có bài viết nào được ghi nhận. Mở một nhóm công khai rồi lướt hoặc nhấn "Quét màn hình hiện tại".',
    colGroup: 'Nhóm',
    colState: 'Trạng thái',
    colPosts: 'Bài',
    colHealth: 'Đạt chuẩn',
    detailBreakdown: (permalinkPct: number, contentPct: number, metricsPct: number) =>
      `Link ${permalinkPct}% · Nội dung ${contentPct}% · Tương tác ${metricsPct}%`,
  },
  statusMessages: {
    scanDone: (captured: number, totalArticles: number, healthPct: number) =>
      `Đã quét ${totalArticles} khung bài: lưu ${captured} bài (đạt chuẩn ${healthPct}%).`,
    scanNoGroup: 'Tab hiện tại không phải trang Nhóm Facebook công khai.',
    scanError: 'Không thể kết nối tới trang Facebook. Hãy tải lại tab nhóm rồi thử lại.',
    exportJsonDone: (count: number) => `Đã xuất báo cáo JSON gồm ${count} bài viết.`,
    exportJsonEmpty: 'Chưa có dữ liệu để xuất JSON.',
    exportFixtureDone: 'Đã lưu mẫu HTML đã làm sạch (không chứa thông tin cá nhân).',
    exportFixtureError: 'Không thể xuất mẫu HTML từ tab hiện tại.',
    cleared: 'Đã xóa toàn bộ dữ liệu tạm trên trình duyệt.',
    resumed: 'Đã mở khóa thủ công. Bộ thu thập sẵn sàng hoạt động.',
    stopped: 'Đã dừng bộ thu thập theo yêu cầu.',
    uploaded: (count: number, remaining: number) =>
      `Đã gửi ${count} gói lên máy chủ (còn ${remaining} gói trong hàng đợi).`,
  },
  notifications: {
    stoppedTitle: 'Group Trend Radar đã DỪNG',
    stoppedBody: (reason: string) =>
      `Bộ thu thập đã tự dừng theo luật an toàn (${reason}). Mở popup extension để kiểm tra và tiếp tục thủ công.`,
  },
} as const;
