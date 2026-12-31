/**
 * Centralised Vietnamese UI strings for the Group Trend Radar Chrome extension popup.
 * Rule (Section 2): All UI text in Vietnamese (vi.ts); code/comments/docs in English.
 */

export const VI = {
  appTitle: 'Group Trend Radar',
  phaseBadge: 'Bộ thu thập',
  modeSection: {
    heading: 'Điều khiển & Trạng thái quét',
    assist: 'Hỗ trợ (quét khi bạn tự lướt)',
    auto: 'Tự động (Auto chạy nền)',
    statusLabel: 'Trạng thái',
    statuses: {
      idle: 'Đang chạy · Sẵn sàng',
      scanning: 'Đang quét nhóm...',
      paused: 'Tạm dừng',
      stopped: 'Đã dừng',
      error: 'Có lỗi',
    },
    startBtn: '▶ Bắt đầu quét',
    stopBtn: '⏹ Dừng lại',
    scanningGroup: (name: string) => `Đang quét: ${name}`,
    idleHintAuto: 'Đang trực chờ quét nhóm tiếp theo theo danh sách đã nạp.',
    idleHintAssist: 'Đang bật chế độ Hỗ trợ — hãy mở nhóm Facebook và lướt để thu thập.',
    stoppedHint: 'Bộ thu thập đang dừng. Bấm "Bắt đầu quét" để tiếp tục.',
    roundProgress: (scopeName: string, round: number, done: number, total: number, pct: number) =>
      `${scopeName} · Lượt ${round} (${done}/${total} nhóm · ${pct}%)`,
    speedSummary: (ageDays: number) =>
      `Phạm vi quét: tất cả bài trong ${ageDays} ngày trở lại (quét sâu hết thời gian)`,
    todayProgress: (done: number, cap: number, continuous: boolean) =>
      continuous || cap === 0
        ? `Hôm nay: ${done} nhóm (chạy liên tục)`
        : `Hôm nay: ${done}/${cap} nhóm`,
    queuePending: (count: number) => `Hàng đợi gửi máy chủ: ${count} gói`,
    continuousToggleLabel: 'Chạy liên tục không dừng (mặc định · tắt nghỉ giữa phiên)',
    breakUntil: (timeStr: string) => `Đang nghỉ giữa phiên đến ${timeStr}`,
    manualResume: 'Tiếp tục quét lại',
    uploadNow: 'Đẩy hàng đợi lên máy chủ',
    stoppedNotice: (reason: string | null) =>
      `Bộ thu thập đang dừng${reason ? ` (lý do: ${reason})` : ''}. Kiểm tra Facebook rồi bấm "Tiếp tục quét lại".`,
  },
  autoSettings: {
    summary: 'Cài đặt máy chủ & phạm vi quét',
    workerUrlLabel: 'Địa chỉ Cloudflare Worker (URL)',
    workerUrlPlaceholder: 'https://group-trend-radar.<subdomain>.workers.dev',
    ingestTokenLabel: 'Ingest Token (tạo trong trang Cài đặt web)',
    maxPostAgeDaysLabel: 'Quét bài trong vòng (ngày, 1–30 · mặc định 30)',
    saveBtn: 'Lưu cài đặt',
    saved: 'Đã lưu cài đặt bộ thu thập.',
    invalidUrl: 'Địa chỉ Worker phải bắt đầu bằng https:// hoặc http://127.0.0.1 / localhost.',
  },
  pacingSettings: {
    summary: 'Chế độ nghỉ bảo vệ tài khoản (tùy chọn)',
    note: 'Chỉ áp dụng khi bạn BỎ tick "Chạy liên tục không dừng" ở trên để giới hạn tần suất quét bảo vệ tài khoản chính.',
    dailyCapLabel: 'Giới hạn nhóm/ngày (0 = không giới hạn)',
    sessionLimitLabel: 'Số nhóm mỗi phiên trước khi nghỉ',
    breakMinLabel: 'Nghỉ tối thiểu (phút)',
    breakMaxLabel: 'Nghỉ tối đa (phút)',
    saveBtn: 'Lưu chế độ nghỉ',
  },
  currentTabHeading: 'Quét nhanh tab đang mở',
  notOnGroupPage: 'Mở 1 nhóm Facebook công khai (/groups/...) nếu muốn quét thủ công tab hiện tại.',
  sessionStates: {
    logged_in: 'Đã đăng nhập',
    logged_out: 'Chưa đăng nhập',
    blocked: 'Phát hiện chặn / checkpoint',
    unknown: 'Chưa xác định',
  },
  actions: {
    scanNow: 'Quét tab hiện tại',
    scanning: 'Đang quét...',
    exportJson: 'Xuất dữ liệu bài viết (JSON)',
    exportFixture: 'Xuất mẫu giao diện (HTML sạch)',
    clearData: 'Xóa bộ nhớ tạm trình duyệt',
    confirmClear: 'Bấm lần nữa để xác nhận xóa bộ nhớ tạm',
  },
  diagnostics: {
    summary: 'Chẩn đoán kỹ thuật (chỉ dùng khi cần kiểm tra)',
    explainHtml:
      '• Mẫu giao diện (HTML sạch): Lưu cấu trúc trang nhóm Facebook đang mở (đã xóa thông tin cá nhân) để kỹ thuật kiểm tra bộ chọn.',
    explainJson:
      '• Dữ liệu bài viết (JSON): Xuất danh sách bài viết & chỉ số cục bộ đã đọc trên máy này để đối chiếu.',
    needFacebookTab:
      'Nút xuất HTML đang khóa vì trình duyệt chưa có tab Nhóm Facebook nào đang mở. Hãy mở 1 trang facebook.com/groups/... rồi bấm lại.',
    readyFromOtherTab: (title: string) =>
      `Sẵn sàng xuất mẫu HTML từ tab Facebook đang mở: ${title}`,
  },
  summary: {
    sectionLabel: 'Tóm tắt kết quả đọc cục bộ',
    groups: 'Nhóm đã đọc',
    posts: 'Bài đã đọc',
    health: 'Bài có tương tác',
    lowHealthWarning:
      'Lưu ý: Nhiều bài mới đăng trong nhóm chưa có lượt thích/bình luận nên tỷ lệ bài có tương tác thấp (không phải lỗi quét). Nếu cả Link & Nội dung thấp, mở "Chẩn đoán kỹ thuật" để xuất HTML.',
  },
  groupsTable: {
    heading: 'Lịch sử quét cục bộ trên trình duyệt',
    empty: 'Chưa có bài viết cục bộ nào được ghi nhận ở phiên này.',
    colGroup: 'Nhóm',
    colState: 'Trạng thái',
    colPosts: 'Bài',
    colHealth: 'Đạt chuẩn',
    detailBreakdown: (permalinkPct: number, contentPct: number, metricsPct: number) =>
      `Link ${permalinkPct}% · Nội dung ${contentPct}% · Có tương tác ${metricsPct}%`,
  },
  statusMessages: {
    started: 'Đã bắt đầu quét! Bộ thu thập đang chạy.',
    stopped: 'Đã dừng bộ thu thập.',
    scanDone: (captured: number, totalArticles: number, healthPct: number) =>
      `Đã quét ${totalArticles} khung bài: lưu ${captured} bài (có tương tác ${healthPct}%).`,
    scanNoGroup: 'Tab hiện tại không phải trang Nhóm Facebook công khai.',
    scanError: 'Không thể kết nối tới trang Facebook. Hãy tải lại tab nhóm rồi thử lại.',
    exportJsonDone: (count: number) => `Đã xuất file JSON gồm ${count} bài viết.`,
    exportJsonEmpty: 'Chưa có dữ liệu cục bộ để xuất JSON.',
    exportFixtureDone: 'Đã lưu mẫu giao diện HTML đã làm sạch (không chứa thông tin cá nhân).',
    exportFixtureError: 'Hãy mở một trang nhóm Facebook (facebook.com/groups/...) và tải lại trang đó trước khi xuất mẫu HTML.',
    cleared: 'Đã xóa bộ nhớ tạm cục bộ trên trình duyệt.',
    resumed: 'Đã tiếp tục quét lại!',
    uploaded: (count: number, remaining: number) =>
      `Đã gửi ${count} gói lên máy chủ (còn ${remaining} gói trong hàng đợi).`,
  },
  notifications: {
    stoppedTitle: 'Group Trend Radar đã DỪNG',
    stoppedBody: (reason: string) =>
      `Bộ thu thập đã tự dừng theo luật an toàn (${reason}). Mở popup extension để kiểm tra và bấm Bắt đầu quét.`,
  },
} as const;
