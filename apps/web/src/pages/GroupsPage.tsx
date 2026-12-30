import { parseBulkGroupText, type GroupTier } from '@group-trend-radar/shared';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type GroupItem } from '../lib/api.js';
import { formatVnDateTime } from '../lib/format.js';
import { VI } from '../vi.js';

export function GroupsPage() {
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkTier, setBulkTier] = useState<GroupTier>('B');
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // Inline bulk paste box state (no modal dialogs)
  const [pasteText, setPasteText] = useState('');
  const [pasteTier, setPasteTier] = useState<GroupTier>('B');
  const [pasteTags, setPasteTags] = useState('');
  const [saving, setSaving] = useState(false);

  const pastePreview = useMemo(() => {
    if (!pasteText.trim()) return null;
    const tags = pasteTags
      .split(/[,;|]/)
      .map((t) => t.trim())
      .filter(Boolean);
    return parseBulkGroupText(pasteText, { defaultTier: pasteTier, defaultTags: tags });
  }, [pasteText, pasteTier, pasteTags]);

  const loadGroups = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getGroups();
      setGroups(res.groups);
    } catch {
      setError(VI.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkAction = async (patch: { active?: boolean; status?: string; tier?: GroupTier }) => {
    if (selectedIds.size === 0) return;
    setError(null);
    try {
      await Promise.all(Array.from(selectedIds).map((id) => api.updateGroup(id, patch)));
      setSelectedIds(new Set());
      await loadGroups();
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  const handleScanNow = async (id: string) => {
    setError(null);
    try {
      await api.scanGroupNow(id);
      setStatusMessage(VI.groups.scanQueued);
      await loadGroups();
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  const handleTogglePause = async (group: GroupItem) => {
    const nextActive = !group.active;
    try {
      await api.updateGroup(group.id, {
        active: nextActive,
        status: nextActive ? 'active' : 'paused',
      });
      await loadGroups();
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  const handleSavePastedGroups = async (e: FormEvent) => {
    e.preventDefault();
    if (!pastePreview || pastePreview.entries.length === 0) return;
    setSaving(true);
    setError(null);
    setStatusMessage('');
    try {
      const tags = pasteTags
        .split(/[,;|]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await api.importGroupsBulk({ text: pasteText, tier: pasteTier, tags });
      setStatusMessage(
        VI.groups.pasteBox.result(
          res.created,
          res.alreadyExists,
          res.duplicatesRemovedInInput,
          res.suffixesCleaned,
        ),
      );
      setPasteText('');
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : VI.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const canSubmit = !saving && Boolean(pastePreview && pastePreview.entries.length > 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-medium leading-[1.21] text-meta-ink-deep">
          {VI.groups.title}
        </h1>
        <p className="mt-1.5 text-[14px] leading-[1.43] tracking-[-0.14px] text-meta-steel">
          {VI.groups.subtitle}
        </p>
      </div>

      {/* DESIGN.md card-product-feature: white canvas, rounded-[24px], flat 1px hairline-soft border */}
      <form
        onSubmit={handleSavePastedGroups}
        className="space-y-4 rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-6 sm:p-8"
      >
        <div>
          <label
            htmlFor="groups-paste-textarea"
            className="block text-[14px] font-bold tracking-[-0.14px] text-meta-ink-deep"
          >
            {VI.groups.pasteBox.label}
          </label>
          <textarea
            id="groups-paste-textarea"
            rows={7}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={VI.groups.pasteBox.placeholder}
            className="mt-2.5 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas p-3.5 font-mono text-[14px] leading-[1.5] text-meta-ink placeholder:text-meta-stone"
          />
          <p className="mt-2 text-[12px] text-meta-steel">{VI.groups.pasteBox.helper}</p>
        </div>

        {pastePreview && (
          <div className="rounded-[16px] border border-meta-hairline-soft bg-meta-surface-soft px-4 py-3 text-[13px]">
            {pastePreview.entries.length > 0 ? (
              <p className="font-bold text-meta-primary">
                {VI.groups.pasteBox.previewSummary(
                  pastePreview.entries.length,
                  pastePreview.duplicatesRemoved,
                  pastePreview.suffixesCleaned,
                )}
              </p>
            ) : (
              <p className="font-semibold text-meta-attention">{VI.groups.pasteBox.previewEmpty}</p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={!canSubmit}
            className="min-h-11 rounded-[100px] bg-meta-primary px-7 py-3 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas transition-colors hover:bg-meta-primary-deep cursor-pointer disabled:cursor-not-allowed disabled:bg-meta-disabled disabled:text-meta-canvas"
          >
            {saving ? VI.groups.pasteBox.saving : VI.groups.pasteBox.submit}
          </button>

          <div className="ml-auto flex flex-wrap items-center gap-2.5">
            <label htmlFor="paste-tier" className="sr-only">
              {VI.groups.pasteBox.tierLabel}
            </label>
            <select
              id="paste-tier"
              value={pasteTier}
              onChange={(e) => setPasteTier(e.target.value as GroupTier)}
              className="h-11 rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
            >
              <option value="A">{VI.groups.tiers.A}</option>
              <option value="B">{VI.groups.tiers.B}</option>
              <option value="C">{VI.groups.tiers.C}</option>
            </select>

            <label htmlFor="paste-tags" className="sr-only">
              {VI.groups.pasteBox.tagsLabel}
            </label>
            <input
              id="paste-tags"
              type="text"
              value={pasteTags}
              onChange={(e) => setPasteTags(e.target.value)}
              placeholder={VI.groups.pasteBox.tagsLabel}
              className="h-11 w-48 rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink placeholder:text-meta-stone"
            />
          </div>
        </div>
      </form>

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

      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2.5 rounded-[16px] border border-meta-primary/30 bg-meta-primary-soft/10 p-3.5 text-[14px]">
          <strong className="text-meta-primary">{VI.groups.bulkSelected(selectedIds.size)}</strong>
          <button
            type="button"
            onClick={() => void handleBulkAction({ active: false, status: 'paused' })}
            className="min-h-9 rounded-[100px] border border-meta-hairline bg-meta-canvas px-4 py-1.5 text-[13px] font-bold text-meta-ink hover:bg-meta-surface-soft cursor-pointer"
          >
            {VI.groups.bulkPause}
          </button>
          <button
            type="button"
            onClick={() => void handleBulkAction({ active: true, status: 'active' })}
            className="min-h-9 rounded-[100px] border border-meta-success bg-meta-canvas px-4 py-1.5 text-[13px] font-bold text-meta-success hover:bg-meta-success/10 cursor-pointer"
          >
            {VI.groups.bulkResume}
          </button>
          <label htmlFor="bulk-tier" className="sr-only">
            {VI.groups.bulkTierLabel}
          </label>
          <select
            id="bulk-tier"
            value={bulkTier}
            onChange={(e) => setBulkTier(e.target.value as GroupTier)}
            className="h-9 rounded-[8px] border border-meta-hairline bg-meta-canvas px-2.5 text-[13px] text-meta-ink"
          >
            <option value="A">Tier A</option>
            <option value="B">Tier B</option>
            <option value="C">Tier C</option>
          </select>
          <button
            type="button"
            onClick={() => void handleBulkAction({ tier: bulkTier })}
            className="min-h-9 rounded-[100px] bg-meta-primary px-4 py-1.5 text-[13px] font-bold text-meta-canvas hover:bg-meta-primary-deep cursor-pointer"
          >
            {VI.groups.bulkApplyTier}
          </button>
        </div>
      )}

      {loading ? (
        <p className="py-10 text-center text-[14px] text-meta-steel">{VI.groups.loading}</p>
      ) : groups.length === 0 ? (
        <p className="rounded-[24px] border border-meta-hairline-soft bg-meta-canvas py-12 text-center text-[14px] text-meta-steel">
          {VI.groups.empty}
        </p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="groups-table-caption"
          className="gtr-table-wrapper rounded-[24px] border border-meta-hairline-soft bg-meta-canvas"
        >
          <table className="text-left text-[14px]">
            <caption id="groups-table-caption" className="sr-only">
              {VI.groups.title}
            </caption>
            <thead className="border-b border-meta-hairline-soft bg-meta-surface-soft text-[12px] text-meta-steel">
              <tr>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.select}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.name}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.tags}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.tier}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.status}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.lastScanned}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.health}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.actions}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-meta-hairline-soft text-[13px]">
              {groups.map((group) => (
                <tr key={group.id} className="hover:bg-meta-surface-soft/60">
                  <td data-label={VI.groups.cols.select} className="p-3.5">
                    <input
                      type="checkbox"
                      aria-label={`Chọn ${group.name}`}
                      checked={selectedIds.has(group.id)}
                      onChange={() => toggleSelect(group.id)}
                      className="h-4 w-4 accent-meta-fb-blue"
                    />
                  </td>
                  <th scope="row" className="p-3.5 font-bold text-meta-ink">
                    <a
                      href={group.fbUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-meta-link hover:text-meta-primary hover:underline"
                    >
                      {group.name}
                    </a>
                    <div className="mt-0.5 max-w-xs truncate font-normal text-[12px] text-meta-steel">
                      {group.fbUrl}
                    </div>
                  </th>
                  <td data-label={VI.groups.cols.tags} className="p-3.5">
                    <div className="flex flex-wrap gap-1">
                      {group.tags.map((t) => (
                        <span
                          key={t}
                          className="rounded-[100px] bg-meta-surface-soft px-2.5 py-0.5 text-[12px] font-medium text-meta-charcoal"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td data-label={VI.groups.cols.tier} className="p-3.5 font-bold text-meta-ink-deep">
                    {group.tier}
                  </td>
                  <td data-label={VI.groups.cols.status} className="p-3.5">
                    <span
                      className={
                        group.active
                          ? 'rounded-[100px] bg-meta-success px-2.5 py-1 text-[12px] font-bold text-meta-canvas'
                          : 'rounded-[100px] bg-meta-surface-soft px-2.5 py-1 text-[12px] font-bold text-meta-steel'
                      }
                    >
                      {group.active ? VI.groups.statuses.active : VI.groups.statuses.paused}
                    </span>
                  </td>
                  <td data-label={VI.groups.cols.lastScanned} className="p-3.5 text-meta-charcoal">
                    {group.lastScannedAt ? formatVnDateTime(group.lastScannedAt) : VI.groups.neverScanned}
                  </td>
                  <td data-label={VI.groups.cols.health} className="p-3.5 text-meta-charcoal">
                    Lỗi: {group.failCount} · TV: {Math.round(group.medianEngagement)}
                  </td>
                  <td data-label={VI.groups.cols.actions} className="p-3.5">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleScanNow(group.id)}
                        className="min-h-8 rounded-[100px] bg-meta-primary px-3.5 py-1 text-[12px] font-bold text-meta-canvas hover:bg-meta-primary-deep transition-colors cursor-pointer"
                      >
                        {VI.groups.scanNow}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTogglePause(group)}
                        className="min-h-8 rounded-[100px] border border-meta-hairline bg-meta-canvas px-3.5 py-1 text-[12px] font-bold text-meta-ink hover:bg-meta-surface-soft cursor-pointer"
                      >
                        {group.active ? VI.groups.pause : VI.groups.resume}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
