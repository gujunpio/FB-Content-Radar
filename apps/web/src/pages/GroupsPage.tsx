import { parseBulkGroupText, type ActiveScope, type GroupTier } from '@group-trend-radar/shared';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  api,
  type GroupItem,
  type GroupListItem,
  type ScopeProgressInfo,
} from '../lib/api.js';
import { formatEtaVi, formatVnDateTime } from '../lib/format.js';
import { VI } from '../vi.js';

export function GroupsPage() {
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [groupLists, setGroupLists] = useState<GroupListItem[]>([]);
  const [activeScope, setActiveScope] = useState<ActiveScope>({
    mode: 'all',
    listId: null,
    groupId: null,
    activatedAt: null,
  });
  const [progress, setProgress] = useState<ScopeProgressInfo | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkTier, setBulkTier] = useState<GroupTier>('B');
  const [targetListId, setTargetListId] = useState('');
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // Create new Saved Group List form state
  const [listName, setListName] = useState('');
  const [listDesc, setListDesc] = useState('');
  const [listUrlsText, setListUrlsText] = useState('');
  const [useSelectedInNewList, setUseSelectedInNewList] = useState(true);
  const [creatingList, setCreatingList] = useState(false);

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [groupsRes, listsRes] = await Promise.all([
        api.getGroups(),
        api.getGroupLists(),
      ]);
      setGroups(groupsRes.groups);
      setGroupLists(listsRes.lists);
      setActiveScope(listsRes.activeScope);
      setProgress(listsRes.progress);
    } catch {
      setError(VI.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleActivateScope = async (payload: {
    mode: 'all' | 'list' | 'group';
    listId?: string | null;
    groupId?: string | null;
  }) => {
    setError(null);
    setStatusMessage('');
    try {
      const res = await api.activateScope(payload);
      setActiveScope(res.activeScope);
      setProgress(res.progress);
      setStatusMessage(
        res.progress.isInitialLoading
          ? `Đã nạp "${res.progress.scopeName}" — bộ thu thập đang ưu tiên quét các nhóm mới (${formatEtaVi(res.progress.etaSeconds)}).`
          : `Đã nạp "${res.progress.scopeName}" (${res.progress.scannedGroups}/${res.progress.totalGroups} nhóm đã có sẵn dữ liệu trong bộ nhớ).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : VI.common.errorGeneric);
    }
  };

  const handleCreateList = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = listName.trim();
    if (!trimmedName) return;
    setCreatingList(true);
    setError(null);
    setStatusMessage('');
    try {
      const ids = useSelectedInNewList ? Array.from(selectedIds) : [];
      const res = await api.createGroupList({
        name: trimmedName,
        description: listDesc.trim(),
        groupIds: ids,
        text: listUrlsText.trim() || undefined,
        tier: pasteTier,
      });
      setListName('');
      setListDesc('');
      setListUrlsText('');
      setSelectedIds(new Set());
      setStatusMessage(`Đã tạo danh sách "${res.list.name}" gồm ${res.list.memberCount} nhóm.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : VI.common.errorGeneric);
    } finally {
      setCreatingList(false);
    }
  };

  const handleDeleteList = async (list: GroupListItem) => {
    setError(null);
    setStatusMessage('');
    try {
      await api.deleteGroupList(list.id);
      setStatusMessage(
        `Đã xóa danh sách "${list.name}" (toàn bộ dữ liệu bài viết & nhóm đã quét vẫn được giữ nguyên).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : VI.common.errorGeneric);
    }
  };

  const handleAddSelectedToList = async () => {
    if (!targetListId || selectedIds.size === 0) return;
    setError(null);
    try {
      await api.updateGroupList(targetListId, { addGroupIds: Array.from(selectedIds) });
      const target = groupLists.find((l) => l.id === targetListId);
      setSelectedIds(new Set());
      setStatusMessage(
        `Đã thêm ${selectedIds.size} nhóm vào danh sách "${target?.name ?? ''}".`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : VI.common.errorGeneric);
    }
  };

  const handleBulkAction = async (patch: { active?: boolean; status?: string; tier?: GroupTier }) => {
    if (selectedIds.size === 0) return;
    setError(null);
    try {
      await Promise.all(Array.from(selectedIds).map((id) => api.updateGroup(id, patch)));
      setSelectedIds(new Set());
      await loadAll();
    } catch {
      setError(VI.common.errorGeneric);
    }
  };

  const handleScanNow = async (id: string) => {
    setError(null);
    try {
      await api.scanGroupNow(id);
      setStatusMessage(VI.groups.scanQueued);
      await loadAll();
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
      await loadAll();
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
      await loadAll();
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

      {/* Active Scope & Live Progress Summary */}
      {progress && (
        <section
          aria-label="Danh sách đang nạp trên bảng xếp hạng và TV"
          className="rounded-[24px] border border-meta-primary/25 bg-meta-canvas p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-[100px] bg-meta-primary px-3 py-0.5 text-[12px] font-bold text-meta-canvas">
                  Đang nạp cho TV &amp; Bộ thu thập
                </span>
                <h2 className="text-[18px] font-bold text-meta-ink-deep">{progress.scopeName}</h2>
              </div>
              <p className="text-[13px] text-meta-steel">
                Lượt {progress.currentRound} · Đã quét {progress.scannedInCurrentRound}/{progress.totalGroups} nhóm ({progress.progressPct}%) ·{' '}
                {progress.scannedGroups}/{progress.totalGroups} nhóm đã có dữ liệu lưu trữ
                {progress.currentGroupName ? ` · Đang quét: ${progress.currentGroupName}` : ''}
              </p>
            </div>

            {activeScope.mode !== 'all' && (
              <button
                type="button"
                onClick={() => void handleActivateScope({ mode: 'all' })}
                className="min-h-10 rounded-[100px] border border-meta-hairline bg-meta-canvas px-4 py-2 text-[13px] font-bold text-meta-ink hover:bg-meta-surface-soft cursor-pointer"
              >
                Chuyển về Tất cả nhóm
              </button>
            )}
          </div>

          <div
            role="progressbar"
            aria-valuenow={progress.progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-3 h-2 w-full overflow-hidden rounded-[100px] bg-meta-surface-soft"
          >
            <div
              className="h-full rounded-[100px] bg-meta-primary transition-[width] duration-300"
              style={{ width: `${progress.progressPct}%` }}
            />
          </div>

          {progress.isInitialLoading && (
            <p className="mt-2.5 text-[13px] font-bold text-meta-attention">
              {VI.tv.newListLoading(formatEtaVi(progress.etaSeconds))}
            </p>
          )}
        </section>
      )}

      {/* Saved Group Lists ("Bộ sưu tập / Danh sách nhóm") */}
      <section
        aria-label="Bộ sưu tập danh sách nhóm"
        className="space-y-5 rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-6 sm:p-8"
      >
        <div>
          <h2 className="text-[20px] font-medium text-meta-ink-deep">
            Bộ sưu tập danh sách nhóm (Nạp lên TV &amp; Bảng xếp hạng)
          </h2>
          <p className="mt-1 text-[13px] text-meta-steel">
            Gộp các nhóm theo chủ đề hoặc tỉnh thành (ví dụ: Nhóm dân sinh, Nhóm tuyển dụng, Hải Dương, Hải Phòng...). Khi bấm{' '}
            <strong>Nạp danh sách</strong>, TV và bộ thu thập chỉ tập trung xếp hạng các nhóm trong danh sách đó, nhưng toàn bộ dữ liệu các nhóm khác vẫn được giữ nguyên để quay lại xem ngay không cần quét lại.
          </p>
        </div>

        {/* Saved List Cards */}
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {/* Built-in "All Groups" card */}
          <div
            className={`flex flex-col justify-between rounded-[20px] border p-4 ${
              activeScope.mode === 'all'
                ? 'border-meta-primary bg-meta-primary-soft/10'
                : 'border-meta-hairline-soft bg-meta-surface-soft/50'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-bold text-meta-ink-deep">Tất cả nhóm</h3>
                {activeScope.mode === 'all' && (
                  <span className="rounded-[100px] bg-meta-success px-2.5 py-0.5 text-[11px] font-bold text-meta-canvas">
                    Đang nạp
                  </span>
                )}
              </div>
              <p className="mt-1 text-[12px] text-meta-steel">
                {groups.filter((g) => g.active).length} nhóm đang hoạt động
              </p>
            </div>
            <div className="mt-4">
              <button
                type="button"
                disabled={activeScope.mode === 'all'}
                onClick={() => void handleActivateScope({ mode: 'all' })}
                className="min-h-9 rounded-[100px] bg-meta-ink-button px-4 py-1.5 text-[12px] font-bold text-meta-canvas hover:bg-meta-charcoal disabled:bg-meta-disabled cursor-pointer disabled:cursor-default"
              >
                {activeScope.mode === 'all' ? 'Đang hiển thị' : 'Nạp tất cả nhóm'}
              </button>
            </div>
          </div>

          {groupLists.map((list) => {
            const isActive = activeScope.mode === 'list' && activeScope.listId === list.id;
            return (
              <div
                key={list.id}
                className={`flex flex-col justify-between rounded-[20px] border p-4 ${
                  isActive
                    ? 'border-meta-primary bg-meta-primary-soft/10'
                    : 'border-meta-hairline-soft bg-meta-canvas'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-[15px] font-bold text-meta-ink-deep">{list.name}</h3>
                    {isActive && (
                      <span className="shrink-0 rounded-[100px] bg-meta-success px-2.5 py-0.5 text-[11px] font-bold text-meta-canvas">
                        Đang nạp
                      </span>
                    )}
                  </div>
                  {list.description && (
                    <p className="mt-1 text-[12px] text-meta-charcoal">{list.description}</p>
                  )}
                  <p className="mt-1.5 text-[12px] text-meta-steel">
                    {list.memberCount} nhóm · {list.scannedCount}/{list.memberCount} đã có dữ liệu sẵn
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isActive}
                    onClick={() => void handleActivateScope({ mode: 'list', listId: list.id })}
                    className="min-h-9 rounded-[100px] bg-meta-primary px-4 py-1.5 text-[12px] font-bold text-meta-canvas hover:bg-meta-primary-deep disabled:bg-meta-disabled cursor-pointer disabled:cursor-default"
                  >
                    {isActive ? 'Đang nạp' : 'Nạp danh sách'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteList(list)}
                    className="min-h-9 rounded-[100px] border border-meta-hairline bg-meta-canvas px-3.5 py-1.5 text-[12px] font-bold text-meta-critical hover:bg-meta-critical/10 cursor-pointer"
                  >
                    Xóa danh sách
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Inline Create New List Form */}
        <form
          onSubmit={handleCreateList}
          className="space-y-3.5 rounded-[20px] border border-meta-hairline-soft bg-meta-surface-soft/60 p-4 sm:p-5"
        >
          <p className="text-[14px] font-bold text-meta-ink-deep">Tạo danh sách nhóm mới</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="new-list-name" className="block text-[12px] font-bold text-meta-steel">
                Tên danh sách (bắt buộc)
              </label>
              <input
                id="new-list-name"
                type="text"
                required
                value={listName}
                onChange={(e) => setListName(e.target.value)}
                placeholder="VD: Nhóm tuyển dụng Hải Dương"
                className="mt-1 h-10 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
              />
            </div>
            <div>
              <label htmlFor="new-list-desc" className="block text-[12px] font-bold text-meta-steel">
                Mô tả ngắn (tùy chọn)
              </label>
              <input
                id="new-list-desc"
                type="text"
                value={listDesc}
                onChange={(e) => setListDesc(e.target.value)}
                placeholder="VD: Các nhóm việc làm KCN khu vực Hải Dương"
                className="mt-1 h-10 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
              />
            </div>
          </div>

          <div>
            <label htmlFor="new-list-urls" className="block text-[12px] font-bold text-meta-steel">
              Dán link nhóm muốn cho vào danh sách này (tùy chọn — có thể kết hợp với các nhóm đã tick bên dưới)
            </label>
            <textarea
              id="new-list-urls"
              rows={3}
              value={listUrlsText}
              onChange={(e) => setListUrlsText(e.target.value)}
              placeholder="https://www.facebook.com/groups/..."
              className="mt-1 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas p-2.5 font-mono text-[13px] text-meta-ink"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-[13px] text-meta-charcoal cursor-pointer">
              <input
                type="checkbox"
                checked={useSelectedInNewList}
                onChange={(e) => setUseSelectedInNewList(e.target.checked)}
                className="h-4 w-4 accent-meta-fb-blue"
              />
              Gộp {selectedIds.size} nhóm đang tick trong bảng vào danh sách này
            </label>

            <button
              type="submit"
              disabled={creatingList || !listName.trim()}
              className="min-h-10 rounded-[100px] bg-meta-ink-button px-5 py-2 text-[13px] font-bold text-meta-canvas hover:bg-meta-charcoal disabled:bg-meta-disabled cursor-pointer"
            >
              {creatingList ? 'Đang tạo...' : 'Lưu danh sách nhóm'}
            </button>
          </div>
        </form>
      </section>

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
            rows={5}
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

          {groupLists.length > 0 && (
            <>
              <select
                aria-label="Chọn danh sách để thêm nhóm"
                value={targetListId}
                onChange={(e) => setTargetListId(e.target.value)}
                className="h-9 rounded-[8px] border border-meta-hairline bg-meta-canvas px-2.5 text-[13px] text-meta-ink"
              >
                <option value="">Thêm vào danh sách...</option>
                {groupLists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!targetListId}
                onClick={() => void handleAddSelectedToList()}
                className="min-h-9 rounded-[100px] bg-meta-ink-button px-4 py-1.5 text-[13px] font-bold text-meta-canvas hover:bg-meta-charcoal disabled:bg-meta-disabled cursor-pointer"
              >
                Thêm vào danh sách
              </button>
            </>
          )}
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
                <th scope="col" className="whitespace-nowrap p-3.5 font-bold">
                  {VI.groups.cols.status}
                </th>
                <th scope="col" className="whitespace-nowrap p-3.5 font-bold">
                  {VI.groups.cols.lastScanned}
                </th>
                <th
                  scope="col"
                  title="Số lần quét liên tiếp không đọc được bài"
                  className="whitespace-nowrap p-3.5 font-bold"
                >
                  {VI.groups.cols.health}
                </th>
                <th scope="col" className="p-3.5 font-bold">
                  {VI.groups.cols.actions}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-meta-hairline-soft text-[13px]">
              {groups.map((group) => {
                const isSingleScoped =
                  activeScope.mode === 'group' && activeScope.groupId === group.id;
                return (
                  <tr
                    key={group.id}
                    className={
                      isSingleScoped ? 'bg-meta-primary-soft/10' : 'hover:bg-meta-surface-soft/60'
                    }
                  >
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
                      {group.isPrivate && (
                        <p className="mt-1 text-[11px] font-bold text-meta-attention">
                          Nhóm không công khai — bấm tên nhóm để đăng ký thành viên
                        </p>
                      )}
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
                    <td data-label={VI.groups.cols.status} className="whitespace-nowrap p-3.5">
                      {group.isPrivate ? (
                        <span className="inline-flex items-center whitespace-nowrap rounded-[100px] bg-meta-warning px-3 py-1 text-[12px] font-bold text-meta-ink-deep">
                          Cần tham gia
                        </span>
                      ) : (
                        <span
                          className={
                            group.active
                              ? 'inline-flex items-center whitespace-nowrap rounded-[100px] bg-meta-success px-3 py-1 text-[12px] font-bold text-meta-canvas'
                              : 'inline-flex items-center whitespace-nowrap rounded-[100px] bg-meta-surface-soft px-3 py-1 text-[12px] font-bold text-meta-steel'
                          }
                        >
                          {group.active ? VI.groups.statuses.active : VI.groups.statuses.paused}
                        </span>
                      )}
                    </td>
                    <td data-label={VI.groups.cols.lastScanned} className="whitespace-nowrap p-3.5 text-meta-charcoal">
                      {group.lastScannedAt ? formatVnDateTime(group.lastScannedAt) : VI.groups.neverScanned}
                    </td>
                    <td
                      data-label={VI.groups.cols.health}
                      title="Số lần quét liên tiếp không đọc được bài"
                      className="whitespace-nowrap p-3.5 text-meta-charcoal"
                    >
                      {group.failCount === 0 ? (
                        <span className="font-semibold text-meta-success">Bình thường</span>
                      ) : (
                        <span className="font-bold text-meta-critical">Lỗi: {group.failCount}</span>
                      )}
                    </td>
                    <td data-label={VI.groups.cols.actions} className="p-3.5">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleActivateScope({ mode: 'group', groupId: group.id })
                          }
                          className={`min-h-8 rounded-[100px] px-3 py-1 text-[12px] font-bold transition-colors cursor-pointer ${
                            isSingleScoped
                              ? 'bg-meta-success text-meta-canvas'
                              : 'bg-meta-ink-button text-meta-canvas hover:bg-meta-charcoal'
                          }`}
                        >
                          {isSingleScoped ? 'Đang nạp riêng' : 'Chỉ xem nhóm này'}
                        </button>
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
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
