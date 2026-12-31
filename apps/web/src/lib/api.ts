import type {
  ActiveScope,
  AiGenerationOutput,
  AiSettings,
  FeedWindow,
  GroupTier,
  ScoringConfig,
  TokenKind,
  TvTopLimit,
} from '@group-trend-radar/shared';
import type { CollectorStatusInfo } from './format.js';

export interface AuthUser {
  id: string;
  email: string;
  role: 'admin' | 'member';
}

export interface AuthMeResponse {
  user: AuthUser | null;
  hasUsers: boolean;
  collector: CollectorStatusInfo | null;
}

export interface GroupItem {
  id: string;
  fbUrl: string;
  name: string;
  tags: string[];
  tier: GroupTier;
  active: boolean;
  status: 'active' | 'paused' | 'error' | 'archived';
  lastScannedAt: string | null;
  nextScanAt: string | null;
  failCount: number;
  medianEngagement: number;
  lastScanError?: string | null;
  isPrivate?: boolean;
}

export interface GroupListItem {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  groupIds: string[];
  memberCount: number;
  scannedCount: number;
  groups: Array<{
    id: string;
    name: string;
    fbUrl: string;
    lastScannedAt: string | null;
  }>;
}

export interface ScopedGroupSummary {
  id: string;
  fbUrl: string;
  name: string;
  lastScannedAt: string | null;
  scanCount: number;
  isScanning: boolean;
  scanned: boolean;
}

export interface ScopeProgressInfo {
  mode: 'all' | 'list' | 'group';
  listId: string | null;
  groupId: string | null;
  scopeName: string;
  activatedAt: string | null;
  totalGroups: number;
  scannedGroups: number;
  scannedInCurrentRound: number;
  currentRound: number;
  progressPct: number;
  isInitialLoading: boolean;
  etaSeconds: number;
  avgSecondsPerGroup: number;
  maxPostAgeDays: number;
  postsInScanWindow?: number;
  currentGroupId: string | null;
  currentGroupName: string | null;
  currentGroupPostsCount?: number;
  collectorStatus: string;
  groups: ScopedGroupSummary[];
}

export interface RankedPostItem {
  id: string;
  fbPostId: string;
  groupId: string;
  groupName: string;
  groupTags: string[];
  url: string;
  authorName: string | null;
  text: string;
  textHash: string | null;
  type: 'text' | 'image' | 'video' | 'link';
  postedAt: string | null;
  reactions: number | null;
  comments: number | null;
  shares: number | null;
  hotScore: number;
  totalEngagement?: number;
  engagementGrowth?: number;
  firstSeenAt: string;
  lastSeenAt: string;
  pinned: boolean;
  hidden: boolean;
  repostGroupCount: number;
  images: string[];
}

export interface TvFeedResponse {
  window: FeedWindow;
  windowDays?: number;
  topLimit?: TvTopLimit;
  intervalSeconds: number;
  updatedAt: string;
  scope?: ActiveScope;
  progress?: ScopeProgressInfo;
  collector: CollectorStatusInfo | null;
  posts: RankedPostItem[];
}

export interface ApiTokenItem {
  id: string;
  kind: TokenKind;
  revokedAt: string | null;
}

export interface SettingsPayload {
  scoring?: ScoringConfig;
  tv?: { intervalSeconds: number; window: FeedWindow; topLimit?: TvTopLimit };
  ai?: AiSettings;
  openrouterKeyConfigured?: boolean;
}

export interface OpenRouterModelItem {
  id: string;
  name: string;
  contextLength: number | null;
  promptPricePer1M: number | null;
  completionPricePer1M: number | null;
  supportsVision: boolean;
}

export interface AiGenerationItem {
  id: string;
  postId: string;
  model: string;
  promptVersion: string;
  output: AiGenerationOutput | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  createdAt: string;
}

export interface AiUsageResponse {
  dailyLimit: number;
  today: { count: number; tokensIn: number; tokensOut: number; costUsd: number };
  last30Days: { count: number; tokensIn: number; tokensOut: number; costUsd: number };
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData) && !new Headers(init.headers).has('Content-Type')
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { error?: string };
      if (errBody.error) {
        message = errBody.error;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export const api = {
  getMe: () => apiFetch<AuthMeResponse>('/api/auth/me'),

  login: (email: string, password: string) =>
    apiFetch<{ ok: boolean; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  setupAdmin: (email: string, password: string, bootstrapToken: string) =>
    apiFetch<{ ok: boolean; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      headers: bootstrapToken ? { Authorization: `Bearer ${bootstrapToken}` } : undefined,
      body: JSON.stringify({ email, password }),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getPosts: (params: {
    window: FeedWindow;
    listId?: string;
    tag?: string;
    group?: string;
    type?: string;
    q?: string;
    sort?: string;
    includeHidden?: boolean;
  }) => {
    const qs = new URLSearchParams();
    qs.set('window', params.window);
    if (params.listId) qs.set('listId', params.listId);
    if (params.tag) qs.set('tag', params.tag);
    if (params.group) qs.set('group', params.group);
    if (params.type) qs.set('type', params.type);
    if (params.q) qs.set('q', params.q);
    if (params.sort) qs.set('sort', params.sort);
    if (params.includeHidden) qs.set('includeHidden', 'true');
    return apiFetch<{
      window: FeedWindow;
      windowDays: number;
      sort: string;
      updatedAt: string;
      scope?: ActiveScope;
      progress?: ScopeProgressInfo;
      posts: RankedPostItem[];
    }>(`/api/posts?${qs.toString()}`);
  },

  patchPost: (id: string, body: { pinned?: boolean; hidden?: boolean }) =>
    apiFetch<{ ok: boolean; id: string; pinned: boolean; hidden: boolean }>(`/api/posts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  getGroups: () => apiFetch<{ groups: GroupItem[] }>('/api/groups'),

  getGroupLists: () =>
    apiFetch<{
      lists: GroupListItem[];
      activeScope: ActiveScope;
      progress: ScopeProgressInfo;
    }>('/api/group-lists'),

  createGroupList: (body: {
    name: string;
    description?: string;
    groupIds?: string[];
    text?: string;
    tier?: GroupTier;
  }) =>
    apiFetch<{ ok: boolean; list: { id: string; name: string; memberCount: number } }>(
      '/api/group-lists',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),

  updateGroupList: (
    id: string,
    body: {
      name?: string;
      description?: string;
      groupIds?: string[];
      addGroupIds?: string[];
      text?: string;
      tier?: GroupTier;
    },
  ) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/group-lists/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteGroupList: (id: string) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/group-lists/${id}`, {
      method: 'DELETE',
    }),

  activateScope: (body: { mode: 'all' | 'list' | 'group'; listId?: string | null; groupId?: string | null }) =>
    apiFetch<{ ok: boolean; activeScope: ActiveScope; progress: ScopeProgressInfo }>(
      '/api/group-lists/activate',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),

  createGroup: (body: { fbUrl: string; name: string; tags: string[]; tier: GroupTier }) =>
    apiFetch<{ group: GroupItem }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateGroup: (
    id: string,
    body: { name?: string; tags?: string[]; tier?: GroupTier; active?: boolean; status?: string },
  ) =>
    apiFetch<{ group: GroupItem }>(`/api/groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  importGroupsBulk: (body: { text: string; tier: GroupTier; tags: string[] }) =>
    apiFetch<{
      ok: boolean;
      totalDetected: number;
      uniqueInInput: number;
      created: number;
      alreadyExists: number;
      duplicatesRemovedInInput: number;
      suffixesCleaned: number;
      ignoredLines: number;
    }>('/api/groups/import', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  scanGroupNow: (id: string) =>
    apiFetch<{ ok: boolean; id: string; nextScanAt: string }>(`/api/groups/${id}/scan`, {
      method: 'POST',
    }),

  getSettings: () => apiFetch<{ settings: SettingsPayload }>('/api/settings'),

  putSettings: (body: {
    scoring?: ScoringConfig;
    tv?: { intervalSeconds: number; window: FeedWindow; topLimit?: TvTopLimit };
    ai?: AiSettings;
    openrouterApiKey?: string;
  }) =>
    apiFetch<{ ok: boolean; settings: SettingsPayload }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  getAiModels: () => apiFetch<{ models: OpenRouterModelItem[] }>('/api/ai/models'),

  getAiUsage: () => apiFetch<AiUsageResponse>('/api/ai/usage'),

  getPostGenerations: (postId: string) =>
    apiFetch<{ generations: AiGenerationItem[] }>(`/api/posts/${postId}/generations`),

  generatePostContent: (
    postId: string,
    overrides?: { model?: string; audience?: string; brandVoice?: string },
  ) =>
    apiFetch<{
      ok: boolean;
      repaired: boolean;
      generation: AiGenerationItem;
      usage: { usedToday: number; dailyLimit: number };
    }>(`/api/posts/${postId}/generate`, {
      method: 'POST',
      body: JSON.stringify(overrides ?? {}),
    }),

  getTokens: () => apiFetch<{ tokens: ApiTokenItem[] }>('/api/tokens'),

  createToken: (kind: TokenKind) =>
    apiFetch<{ id: string; kind: TokenKind; token: string }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify({ kind }),
    }),

  revokeToken: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/tokens/${id}`, { method: 'DELETE' }),

  getTvFeed: (
    tvToken?: string,
    options?: { limit?: TvTopLimit; window?: FeedWindow; signal?: AbortSignal },
  ) => {
    const qs = new URLSearchParams();
    if (tvToken) qs.set('token', tvToken);
    if (options?.limit) qs.set('limit', String(options.limit));
    if (options?.window) qs.set('window', options.window);
    const queryStr = qs.toString();
    return apiFetch<TvFeedResponse>(queryStr ? `/api/tv/feed?${queryStr}` : '/api/tv/feed', {
      credentials: 'omit',
      signal: options?.signal,
    });
  },
};
