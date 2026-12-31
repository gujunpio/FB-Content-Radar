import {
  DEFAULT_SCORING_CONFIG,
  type AiSettings,
  type FeedWindow,
  type ScoringConfig,
  type TokenKind,
  type TvTopLimit,
} from '@group-trend-radar/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api,
  type AiUsageResponse,
  type ApiTokenItem,
  type AuthUser,
  type OpenRouterModelItem,
} from '../lib/api.js';
import { VI } from '../vi.js';

interface SettingsPageProps {
  user: AuthUser;
}

const FALLBACK_AI_SETTINGS: AiSettings = {
  model: 'google/gemini-3.1-flash-lite',
  audience: 'Người lao động, cộng đồng địa phương và người quan tâm xu hướng tại Việt Nam',
  brandVoice: 'Tự nhiên, gần gũi, dễ hiểu, ngắn gọn, có giá trị thực tế và không phóng đại',
  dailyLimit: 50,
};

export function SettingsPage({ user }: SettingsPageProps) {
  const [scoring, setScoring] = useState<ScoringConfig>(DEFAULT_SCORING_CONFIG);
  const [tvInterval, setTvInterval] = useState(20);
  const [tvWindow, setTvWindow] = useState<FeedWindow>('7d');
  const [tvTopLimit, setTvTopLimit] = useState<TvTopLimit>(20);
  const [ai, setAi] = useState<AiSettings>(FALLBACK_AI_SETTINGS);
  const [openrouterKeyConfigured, setOpenrouterKeyConfigured] = useState(false);
  const [openrouterApiKey, setOpenrouterApiKey] = useState('');
  const [availableModels, setAvailableModels] = useState<OpenRouterModelItem[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageResponse | null>(null);
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [newlyIssued, setNewlyIssued] = useState<{ kind: TokenKind; token: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (user.role !== 'admin') return;
    setError(null);
    try {
      const [settingsRes, tokensRes, usageRes] = await Promise.all([
        api.getSettings(),
        api.getTokens(),
        api.getAiUsage().catch(() => null),
      ]);
      if (settingsRes.settings.scoring) {
        setScoring(settingsRes.settings.scoring);
      }
      if (settingsRes.settings.tv) {
        setTvInterval(settingsRes.settings.tv.intervalSeconds);
        setTvWindow(settingsRes.settings.tv.window);
        if (settingsRes.settings.tv.topLimit) {
          setTvTopLimit(settingsRes.settings.tv.topLimit);
        }
      }
      if (settingsRes.settings.ai) {
        setAi(settingsRes.settings.ai);
      }
      setOpenrouterKeyConfigured(Boolean(settingsRes.settings.openrouterKeyConfigured));
      setTokens(tokensRes.tokens);
      setAiUsage(usageRes);
    } catch {
      setError(VI.common.errorGeneric);
    }
  }, [user.role]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  if (user.role !== 'admin') {
    return (
      <div role="alert" className="rounded-[24px] border border-meta-attention/40 bg-meta-warning/20 p-6 text-[14px] font-bold text-meta-ink-deep">
        {VI.settings.adminOnly}
      </div>
    );
  }

  const handleSaveScoring = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMessage('');
    setError(null);
    try {
      await api.putSettings({ scoring });
      setStatusMessage(VI.settings.saved);
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  const handleSaveTv = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMessage('');
    setError(null);
    try {
      await api.putSettings({
        tv: { intervalSeconds: tvInterval, window: tvWindow, topLimit: tvTopLimit },
      });
      setStatusMessage(VI.settings.saved);
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  const handleSaveAi = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMessage('');
    setError(null);
    try {
      const payload: { ai: AiSettings; openrouterApiKey?: string } = { ai };
      const trimmedKey = openrouterApiKey.trim();
      if (trimmedKey) {
        payload.openrouterApiKey = trimmedKey;
      }
      const res = await api.putSettings(payload);
      setOpenrouterApiKey('');
      setOpenrouterKeyConfigured(Boolean(res.settings.openrouterKeyConfigured));
      if (res.settings.ai) {
        setAi(res.settings.ai);
      }
      const usageRes = await api.getAiUsage().catch(() => null);
      if (usageRes) setAiUsage(usageRes);
      setStatusMessage(VI.settings.saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : VI.common.errorGeneric);
    }
  };

  const handleLoadModels = async () => {
    setLoadingModels(true);
    setError(null);
    try {
      const res = await api.getAiModels();
      setAvailableModels(res.models);
    } catch (err) {
      setError(err instanceof Error ? err.message : VI.common.errorGeneric);
    } finally {
      setLoadingModels(false);
    }
  };

  const handleIssueToken = async (kind: TokenKind) => {
    setError(null);
    try {
      const created = await api.createToken(kind);
      setNewlyIssued({ kind: created.kind, token: created.token });
      await loadAll();
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  const handleRevoke = async (id: string) => {
    setError(null);
    try {
      await api.revokeToken(id);
      await loadAll();
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-[28px] font-medium leading-[1.21] text-meta-ink-deep">
        {VI.settings.title}
      </h1>

      {statusMessage && (
        <p role="status" className="rounded-[16px] border border-meta-success/30 bg-meta-success/10 px-4 py-3 text-[14px] font-bold text-meta-success">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-[16px] border border-meta-critical/30 bg-meta-critical/10 px-4 py-3 text-[14px] font-bold text-meta-critical">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Scoring config */}
        <form
          onSubmit={handleSaveScoring}
          className="space-y-5 rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-6 sm:p-8"
        >
          <h2 className="text-[18px] font-bold text-meta-ink-deep">{VI.settings.scoringTitle}</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {(
              [
                ['reactionWeight', VI.settings.reactionWeight],
                ['commentWeight', VI.settings.commentWeight],
                ['shareWeight', VI.settings.shareWeight],
                ['halfLifeHours', VI.settings.halfLifeHours],
                ['minMedianFloor', VI.settings.minMedianFloor],
                ['maxOutlierMultiplier', VI.settings.maxOutlierMultiplier],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label htmlFor={`sc-${key}`} className="block text-[12px] font-bold text-meta-charcoal">
                  {label}
                </label>
                <input
                  id={`sc-${key}`}
                  type="number"
                  step="any"
                  min={key === 'halfLifeHours' || key === 'minMedianFloor' ? 1 : 0}
                  value={scoring[key]}
                  onChange={(e) =>
                    setScoring((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                  }
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
                />
              </div>
            ))}
          </div>
          <button
            type="submit"
            className="min-h-11 rounded-[100px] bg-meta-primary px-7 py-2.5 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-primary-deep cursor-pointer"
          >
            {VI.settings.saveScoring}
          </button>
        </form>

        {/* TV wall config */}
        <form
          onSubmit={handleSaveTv}
          className="space-y-5 rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-6 sm:p-8"
        >
          <h2 className="text-[18px] font-bold text-meta-ink-deep">{VI.settings.tvTitle}</h2>
          <div>
            <label htmlFor="tv-interval" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.settings.tvInterval}
            </label>
            <input
              id="tv-interval"
              type="number"
              min={5}
              max={120}
              value={tvInterval}
              onChange={(e) => setTvInterval(Number(e.target.value))}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
            />
          </div>
          <div>
            <label htmlFor="tv-window" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.settings.tvWindow}
            </label>
            <select
              id="tv-window"
              value={tvWindow}
              onChange={(e) => setTvWindow(e.target.value as FeedWindow)}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
            >
              <option value="24h">{VI.explore.windows['24h']}</option>
              <option value="3d">{VI.explore.windows['3d']}</option>
              <option value="7d">{VI.explore.windows['7d']}</option>
              <option value="14d">{VI.explore.windows['14d']}</option>
              <option value="30d">{VI.explore.windows['30d']}</option>
            </select>
          </div>
          <div>
            <label htmlFor="tv-top-limit" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.settings.tvTopLimit}
            </label>
            <select
              id="tv-top-limit"
              value={tvTopLimit}
              onChange={(e) => setTvTopLimit(Number(e.target.value) as TvTopLimit)}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
            >
              <option value={10}>Top 10</option>
              <option value={20}>Top 20</option>
              <option value={30}>Top 30</option>
              <option value={50}>Top 50</option>
            </select>
          </div>
          <button
            type="submit"
            className="min-h-11 rounded-[100px] bg-meta-primary px-7 py-2.5 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-primary-deep cursor-pointer"
          >
            {VI.settings.saveTv}
          </button>
        </form>
      </div>

      {/* OpenRouter AI & Brand Voice */}
      <form
        onSubmit={handleSaveAi}
        className="space-y-5 rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-6 sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[18px] font-bold text-meta-ink-deep">{VI.settings.aiTitle}</h2>
          <span
            className={`rounded-[100px] px-3 py-1 text-[12px] font-bold ${
              openrouterKeyConfigured
                ? 'bg-meta-success text-meta-canvas'
                : 'bg-meta-warning text-meta-ink-deep'
            }`}
          >
            {openrouterKeyConfigured ? VI.settings.aiKeyConfigured : VI.settings.aiKeyMissing}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <label htmlFor="ai-key" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.settings.aiKeyLabel}
            </label>
            <input
              id="ai-key"
              type="password"
              autoComplete="new-password"
              placeholder={VI.settings.aiKeyPlaceholder}
              value={openrouterApiKey}
              onChange={(e) => setOpenrouterApiKey(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ai-model" className="block text-[12px] font-bold text-meta-charcoal">
                {VI.settings.aiModelLabel}
              </label>
              <button
                type="button"
                disabled={loadingModels}
                onClick={() => void handleLoadModels()}
                className="text-[12px] font-bold text-meta-primary hover:underline disabled:opacity-50 cursor-pointer"
              >
                {loadingModels ? VI.settings.aiLoadingModels : VI.settings.aiLoadModels}
              </button>
            </div>
            <input
              id="ai-model"
              type="text"
              list="openrouter-models-list"
              required
              value={ai.model}
              onChange={(e) => setAi((prev) => ({ ...prev, model: e.target.value }))}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 font-mono text-[14px] text-meta-ink"
            />
            <datalist id="openrouter-models-list">
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.supportsVision ? ' (Vision)' : ''}
                </option>
              ))}
            </datalist>
            {availableModels.length > 0 && (
              <p className="mt-1 text-[12px] text-meta-steel">
                {availableModels.length} model sẵn sàng trong danh sách gợi ý.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="ai-audience" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.settings.aiAudienceLabel}
            </label>
            <input
              id="ai-audience"
              type="text"
              value={ai.audience}
              onChange={(e) => setAi((prev) => ({ ...prev, audience: e.target.value }))}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
            />
          </div>

          <div>
            <label htmlFor="ai-daily-limit" className="block text-[12px] font-bold text-meta-charcoal">
              {VI.settings.aiDailyLimitLabel}
            </label>
            <input
              id="ai-daily-limit"
              type="number"
              min={1}
              max={1000}
              value={ai.dailyLimit}
              onChange={(e) =>
                setAi((prev) => ({ ...prev, dailyLimit: Math.max(1, Number(e.target.value) || 1) }))
              }
              className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
            />
          </div>
        </div>

        <div>
          <label htmlFor="ai-brand-voice" className="block text-[12px] font-bold text-meta-charcoal">
            {VI.settings.aiBrandVoiceLabel}
          </label>
          <textarea
            id="ai-brand-voice"
            rows={3}
            value={ai.brandVoice}
            onChange={(e) => setAi((prev) => ({ ...prev, brandVoice: e.target.value }))}
            className="mt-1.5 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas p-3 text-[14px] text-meta-ink"
          />
        </div>

        {aiUsage && (
          <div className="space-y-1 rounded-[16px] bg-meta-surface-soft p-4 text-[13px] text-meta-ink">
            <p className="font-bold text-meta-ink-deep">{VI.settings.aiUsageTitle}</p>
            <p>{VI.settings.aiUsageToday(aiUsage.today.count, aiUsage.dailyLimit, aiUsage.today.costUsd)}</p>
            <p className="text-meta-steel">
              {VI.settings.aiUsageMonth(
                aiUsage.last30Days.count,
                aiUsage.last30Days.tokensIn,
                aiUsage.last30Days.tokensOut,
                aiUsage.last30Days.costUsd,
              )}
            </p>
          </div>
        )}

        <button
          type="submit"
          className="min-h-11 rounded-[100px] bg-meta-primary px-7 py-2.5 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-primary-deep cursor-pointer"
        >
          {VI.settings.saveAi}
        </button>
      </form>

      {/* API Tokens */}
      <section className="space-y-5 rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[18px] font-bold text-meta-ink-deep">{VI.settings.tokensTitle}</h2>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => void handleIssueToken('ingest')}
              className="min-h-10 rounded-[100px] bg-meta-primary px-5 py-2 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-primary-deep cursor-pointer"
            >
              {VI.settings.issueIngest}
            </button>
            <button
              type="button"
              onClick={() => void handleIssueToken('tv')}
              className="min-h-10 rounded-[100px] bg-meta-ink-button px-5 py-2 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-charcoal cursor-pointer"
            >
              {VI.settings.issueTv}
            </button>
          </div>
        </div>

        {newlyIssued && (
          <div className="space-y-3 rounded-[16px] border border-meta-primary/30 bg-meta-primary-soft/10 p-4 text-[13px]">
            <p className="font-bold text-meta-primary">{VI.settings.newTokenBanner}</p>
            <code className="block break-all rounded-[8px] border border-meta-hairline-soft bg-meta-canvas p-3 font-mono text-meta-ink">
              {newlyIssued.token}
            </code>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(newlyIssued.token)}
                className="min-h-9 rounded-[100px] border border-meta-hairline bg-meta-canvas px-4 py-1.5 font-bold text-meta-ink hover:bg-meta-surface-soft cursor-pointer"
              >
                {VI.settings.copyToken}
              </button>
              {newlyIssued.kind === 'tv' && (
                <a
                  href={`/tv?token=${encodeURIComponent(newlyIssued.token)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-9 inline-flex items-center rounded-[100px] bg-meta-primary px-4 py-1.5 font-bold text-meta-canvas hover:bg-meta-primary-deep"
                >
                  {VI.settings.openTvLink}
                </a>
              )}
            </div>
          </div>
        )}

        <ul className="divide-y divide-meta-hairline-soft text-[13px]">
          {tokens.map((tok) => (
            <li key={tok.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <span className="rounded-[100px] bg-meta-surface-soft px-3 py-1 font-mono text-[12px] font-bold uppercase text-meta-ink-deep">
                  {tok.kind}
                </span>{' '}
                <span className="font-mono text-meta-steel">{tok.id}</span>
              </div>
              {tok.revokedAt ? (
                <span className="text-meta-stone">{VI.settings.revoked}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleRevoke(tok.id)}
                  className="min-h-8 rounded-[100px] border border-meta-critical px-3.5 py-1 text-[12px] font-bold text-meta-critical hover:bg-meta-critical/10 cursor-pointer"
                >
                  {VI.settings.revoke}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
