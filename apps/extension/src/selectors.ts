/**
 * Centralised DOM selectors, ARIA matchers, URL patterns, CDN allowlists,
 * and Vietnamese/English text patterns for Facebook public group parsing.
 *
 * Rule (Section 2 & 5.4):
 * - No selector strings may be hardcoded outside this file.
 * - Rely on semantic roles, ARIA labels, data attributes, and permalink patterns.
 * - Do NOT depend on Facebook's obfuscated/generated CSS class names.
 */

export const SELECTORS = {
  /** Main landmark container (prevents picking stale/sidebar feeds in Facebook SPA) */
  mainContainer: '[role="main"], main',

  /** Feed container inside a Facebook Group page */
  feedContainer: '[role="feed"]',

  /** Post or comment card containers */
  article: '[role="article"]',

  /** Logged-in Facebook Comet feed items often use aria-posinset or direct feed children instead of role="article" */
  posinsetItem: '[aria-posinset]',
  directChildDiv: ':scope > div',

  /** Loading skeleton indicator inside trailing placeholder articles */
  loadingStatus: '[role="status"]',

  /** Group heading / title candidates */
  groupTitleCandidates: [
    'h1 a[href*="/groups/"]',
    'main h1',
    '[role="main"] h1',
    'h1',
  ],

  /** Explicit post body containers (Facebook semantic attributes & story_message wrapper) */
  postMessageContainers: [
    '[data-ad-preview="message"]',
    '[data-ad-comet-preview="message"]',
    '[data-ad-rendering-role="story_message"]',
    '[data-testid="post_message"]',
    '[role="story_message"]',
  ],

  /** Explicit story_message wrapper selector for author heading exclusion */
  storyMessageWrapper: '[role="story_message"], [data-ad-rendering-role="story_message"]',

  /** Fallback directional text blocks inside a post article */
  directionalTextBlock: '[dir="auto"]',

  /** Links inside a post that may carry permalink / timestamp */
  anchorWithHref: 'a[href]',

  /** Logged-in Facebook lazy-hydrated timestamp links whose href starts with ?__cft__ until hovered */
  obfuscatedPostLink:
    'a[aria-describedby][href^="?__cft__"], a[aria-labelledby][href^="?__cft__"], a[aria-describedby][href="#"]',

  /** Author heading inside an article (display name text only, never profile URLs) */
  authorHeadingCandidates: [
    '[data-ad-rendering-role="profile_name"] h2',
    '[data-ad-rendering-role="profile_name"] h3',
    '[data-ad-rendering-role="profile_name"] strong',
    '[data-ad-rendering-role="profile_name"] a',
    '[data-ad-rendering-role="profile_name"]',
    '[role="profile_name"] h2',
    '[role="profile_name"] strong',
    '[role="profile_name"] a',
    '[role="profile_name"]',
    'h2 strong',
    'h2 a',
    'h3 strong',
    'h4 strong',
    'h3 a',
    'h4 a',
    'strong a',
  ],

  /** Media elements inside a post */
  image: 'img[src]',
  video:
    'video, [aria-label="Video player"], [aria-label="Play Video"], [aria-label="Trình phát video"], [aria-label="Phát video"]',
  videoLink: 'a[href*="/videos/"], a[href*="/reel/"], a[href*="/watch/"]',
  externalLink: 'a[href^="https://l.facebook.com/l.php"], a[target="_blank"][rel*="noopener"]',

  /** Engagement / reaction / comment / share summary elements */
  toolbar: '[role="toolbar"]',
  buttonOrLinkWithLabel: '[role="button"][aria-label], button[aria-label], a[aria-label], span[aria-label]',
  roleButton: '[role="button"], button',
  interactiveMetricElement: '[role="button"], button, a, span',

  /** Login wall / checkpoint / CAPTCHA visible DOM indicators (no cookie inspection) */
  loginForm: 'form[action*="login"], input[name="email"][type="text"], input[name="pass"][type="password"]',
  captchaFrame: 'iframe[src*="captcha"], iframe[src*="recaptcha"], iframe[src*="arkose"], [data-testid="captcha"]',
  loggedInNavCues: [
    '[aria-label="Account"], [aria-label="Tài khoản"], [aria-label="Your profile"], [aria-label="Trang cá nhân của bạn"]',
    '[aria-label="Messenger"], [aria-label="Notifications"], [aria-label="Thông báo"]',
  ],

  /** Fallback timestamp element candidates inside an article */
  timeCandidates: 'time, [data-utime], abbr[title], a[aria-label]',

  /** Signals that a feed child div represents a real post unit when role="article" is omitted in logged-in Comet */
  postUnitSignals:
    '[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"], [role="story_message"], a[href*="/posts/"], a[href*="/permalink/"], a[href*="multi_permalinks"], a[href*="/photo/"], a[href*="/reel/"], a[href*="/videos/"], [role="toolbar"]',

  /** Ancestor selector for elements that should not be treated as post body text */
  nonMessageAncestors:
    '[role="profile_name"], [data-ad-rendering-role="profile_name"], [data-ad-rendering-role="meta"], [data-ad-rendering-role="title"], [data-ad-rendering-role="description"], h1, h2, [role="toolbar"], button',

  /** Ancestor selector for images that belong to author headers or toolbars */
  nonContentImageAncestors: '[role="profile_name"], [data-ad-rendering-role="profile_name"], h2, [role="toolbar"]',

  /** Elements stripped during HTML fixture sanitization */
  sanitizeRemove: 'script, style, noscript, iframe, link[rel="preload"], link[rel="stylesheet"]',
} as const;

/**
 * Attribute names inspected by the parser (kept here to avoid scattered DOM literals).
 */
export const ATTRIBUTES = {
  ariaLabel: 'aria-label',
  ariaDescribedBy: 'aria-describedby',
  ariaLabelledBy: 'aria-labelledby',
  role: 'role',
  href: 'href',
  src: 'src',
  alt: 'alt',
  title: 'title',
  datetime: 'datetime',
  dataUtime: 'data-utime',
  tabIndex: 'tabindex',
} as const;

/**
 * ARIA labels indicating nested comment articles rather than top-level group posts.
 */
export const COMMENT_ARTICLE_LABEL_PATTERNS: readonly RegExp[] = [
  /\bcomment\b/i,
  /\breply\b/i,
  /bình luận/i,
  /phản hồi/i,
];

/**
 * Known Facebook CDN image host suffixes (Section 8).
 */
export const ALLOWED_FB_CDN_HOST_SUFFIXES: readonly string[] = [
  '.fbcdn.net',
  'fbcdn.net',
];

/**
 * Substrings inside image URLs that indicate UI sprites, emoji, or tiny icons rather than post photos.
 */
export const IGNORED_IMAGE_URL_PATTERNS: readonly RegExp[] = [
  /\/emoji\.php/i,
  /static\.xx\.fbcdn\.net/i,
  /\/safe_image\.php\?.*w=16\b/i,
  /\/p(?:24|32|36|40|48|50|60)x(?:24|32|36|40|48|50|60)\//i,
];

/**
 * Supported Facebook desktop web hostnames.
 */
export const FACEBOOK_HOSTS: readonly string[] = [
  'www.facebook.com',
  'web.facebook.com',
  'facebook.com',
];

/**
 * Permalink URL patterns for Facebook Group posts.
 */
export const PERMALINK_PATTERNS = {
  /** Matches /groups/{groupKey} */
  groupPath: /^\/groups\/([^/?#]+)/i,

  /** Matches /groups/{groupKey}/posts/{postId} or /groups/{groupKey}/permalink/{postId} */
  groupPostPath: /^\/groups\/([^/?#]+)\/(?:posts|permalink)\/(\d+)/i,

  /** Matches /permalink.php?story_fbid={postId}&id={groupId} */
  legacyPermalinkPath: /^\/permalink\.php$/i,

  /** Matches /groups/{groupKey}/?multi_permalinks={postId} */
  multiPermalinkParam: 'multi_permalinks',

  /** Matches /photo/?fbid={photoId}&set=gm.{postId} or pcb.{postId} */
  photoSetGroupPost: /^(?:gm|pcb)\.(\d+)$/i,

  /** Matches /reel/{reelId} */
  reelPath: /^\/reel\/(\d+)/i,

  /** Matches /groups/{groupKey}/videos/{videoId} or /{page}/videos/{videoId} or /videos/{videoId} */
  videoPath: /\/videos\/(?:[^/?#]+\/)?(\d+)/i,

  /** Profile URLs that must NEVER be stored or kept in sanitized fixtures (Section 2) */
  profilePath: /^\/(?:user\/\d+|profile\.php|people\/|groups\/[^/]+\/user\/\d+)/i,
} as const;

/**
 * Engagement label patterns (Vietnamese & English).
 */
export const METRIC_PATTERNS = {
  /** Reaction aria-label or text e.g. "Like: 1.2K people", "Tất cả cảm xúc: 1,2K", "120 lượt thích" */
  reactionLabel:
    /(?<![\p{L}\p{N}])(?:all\s+reactions?|reactions?|likes?|like|love|care|haha|wow|sad|angry|tất cả cảm xúc|cảm xúc|lượt thích|yêu thích|thích)(?![\p{L}\p{N}])/iu,

  /** Comment text e.g. "34 comments", "1,2K bình luận", "5 bình luận" */
  commentLabel: /(?<![\p{L}\p{N}])(?:comments?|bình luận)(?![\p{L}\p{N}])/iu,

  /** Share text e.g. "12 shares", "12 lượt chia sẻ", "5 chia sẻ" */
  shareLabel: /(?<![\p{L}\p{N}])(?:shares?|lượt chia sẻ|chia sẻ)(?![\p{L}\p{N}])/iu,

  /** Bare compact count string used on Facebook's compact comment/share counter buttons (e.g. "34", "1,2K", "2.4M"). Avoids matching lowercase duration tokens like "2m". */
  bareCompactCount:
    /^(?:\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(?:\s*(?:[KMBN]|tỷ|ty|triệu|trieu|nghìn|nghin|ngàn|ngan|tr))?$/u,

  /** Action buttons that carry no counts and must not be mistaken for counters */
  actionButtonOnly:
    /^(?:like|comment|share|send|message|thích|bình luận|chia sẻ|gửi|nhắn tin|xem thêm|see more|write a comment|viết bình luận)$/i,

  /** "See more" / "Xem thêm" truncation tokens stripped from post text */
  seeMoreTokens: /\s*(?:…|\.\.\.)?\s*(?:xem thêm|see more)\s*$/i,
} as const;

/**
 * Block / checkpoint / CAPTCHA visible page cues (Section 5.3).
 */
export const STOP_CUE_PATTERNS: ReadonlyArray<{ reason: string; pattern: RegExp }> = [
  {
    reason: 'checkpoint_url',
    pattern: /\/(?:checkpoint|login\/device-based|recover\/initiate)/i,
  },
  {
    reason: 'captcha_detected',
    pattern: /(?:security check|kiểm tra bảo mật|confirm you(?:'|’)?re human|xác nhận bạn không phải người máy|captcha)/i,
  },
  {
    reason: 'account_restricted_or_blocked',
    pattern:
      /(?:you(?:'|’)?re temporarily blocked|bạn tạm thời bị chặn|tài khoản của bạn đã bị khóa|your account has been locked|we suspended your account|chúng tôi đã đình chỉ tài khoản|something went wrong.*try again later)/i,
  },
  {
    reason: 'login_required_wall',
    pattern:
      /(?:you must log in to continue|bạn phải đăng nhập để tiếp tục|log in to facebook|đăng nhập vào facebook để xem thêm)/i,
  },
];
