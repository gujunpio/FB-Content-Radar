import { useEffect, useRef, useState } from 'react';
import { api, type AiGenerationItem, type RankedPostItem } from '../lib/api.js';
import { formatMetric, formatRelativeAgeVi, formatVnDateTime } from '../lib/format.js';
import { VI } from '../vi.js';

interface PostDetailDialogProps {
  post: RankedPostItem | null;
  canManage: boolean;
  onClose: () => void;
  onTogglePin: (post: RankedPostItem) => Promise<void>;
  onToggleHide: (post: RankedPostItem) => Promise<void>;
}

export function PostDetailDialog({
  post,
  canManage,
  onClose,
  onTogglePin,
  onToggleHide,
}: PostDetailDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [copiedMessage, setCopiedMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [generations, setGenerations] = useState<AiGenerationItem[]>([]);
  const [selectedGenId, setSelectedGenId] = useState<string | null>(null);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (post) {
      setCopiedMessage('');
      setAiError(null);
      setGenerations([]);
      setSelectedGenId(null);
      if (!dialog.open) {
        dialog.showModal();
      }
      let cancelled = false;
      if (canManage) {
        void api
          .getPostGenerations(post.id)
          .then((res) => {
            if (!cancelled) {
              setGenerations(res.generations);
              setSelectedGenId(res.generations[0]?.id ?? null);
            }
          })
          .catch(() => {
            // Non-fatal
          });
      }
      return () => {
        cancelled = true;
      };
    } else if (dialog.open) {
      dialog.close();
    }
  }, [post, canManage]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    dialog.addEventListener('close', handleClose);

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        pressedOutside = isOutside(e);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!('closedBy' in HTMLDialogElement.prototype) && pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  const copyToClipboard = async (text: string, label: string = VI.explore.drawer.copied) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessage(label);
    } catch {
      setCopiedMessage('');
    }
  };

  const handleCopy = async () => {
    if (!post) return;
    await copyToClipboard(post.text || post.url);
  };

  const handlePin = async () => {
    if (!post) return;
    setBusy(true);
    try {
      await onTogglePin(post);
    } finally {
      setBusy(false);
    }
  };

  const handleHide = async () => {
    if (!post) return;
    setBusy(true);
    try {
      await onToggleHide(post);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAi = async () => {
    if (!post || generatingAi) return;
    setGeneratingAi(true);
    setAiError(null);
    try {
      const res = await api.generatePostContent(post.id);
      setGenerations((prev) => [res.generation, ...prev]);
      setSelectedGenId(res.generation.id);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : VI.explore.drawer.aiError);
    } finally {
      setGeneratingAi(false);
    }
  };

  const activeGen =
    generations.find((g) => g.id === selectedGenId) ?? generations[0] ?? null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="post-drawer-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-2xl border-l border-meta-hairline-soft bg-meta-canvas p-0 text-meta-ink"
    >
      {post && (
        <div className="flex h-full flex-col">
          <header className="flex items-start justify-between gap-3 border-b border-meta-hairline-soft px-6 py-4">
            <div className="min-w-0">
              <h1 id="post-drawer-title" className="truncate text-[18px] font-bold text-meta-ink-deep">
                {post.groupName}
              </h1>
              <p className="mt-0.5 text-[12px] text-meta-steel">
                {post.authorName ? `${VI.explore.drawer.authorLabel}: ${post.authorName} · ` : ''}
                {VI.explore.drawer.postedAtLabel}: {formatVnDateTime(post.postedAt ?? post.firstSeenAt)}{' '}
                ({formatRelativeAgeVi(post.postedAt ?? post.firstSeenAt)})
              </p>
            </div>
            <button
              type="button"
              autoFocus
              onClick={() => dialogRef.current?.close()}
              className="min-h-9 shrink-0 rounded-[100px] border-2 border-[rgba(10,19,23,0.12)] bg-meta-canvas px-4 py-1.5 text-[13px] font-bold text-meta-ink-deep hover:border-meta-ink-deep cursor-pointer"
            >
              {VI.explore.drawer.close}
            </button>
          </header>

          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="rounded-[100px] bg-meta-primary px-3 py-1 font-bold text-meta-canvas">
                {VI.explore.hotScore}: {formatMetric(post.totalEngagement ?? Math.round(post.hotScore))}
              </span>
              {(post.engagementGrowth ?? 0) > 0 && (
                <span className="rounded-[100px] bg-meta-success px-3 py-1 font-bold text-meta-canvas">
                  ▲ +{formatMetric(post.engagementGrowth ?? 0)}
                </span>
              )}
              <span className="rounded-[100px] bg-meta-surface-soft px-3 py-1 font-bold text-meta-ink">
                👍 {VI.explore.metrics.reactions}: {formatMetric(post.reactions)}
              </span>
              <span className="rounded-[100px] bg-meta-surface-soft px-3 py-1 font-bold text-meta-ink">
                💬 {VI.explore.metrics.comments}: {formatMetric(post.comments)}
              </span>
              <span className="rounded-[100px] bg-meta-surface-soft px-3 py-1 font-bold text-meta-ink">
                ↗ {VI.explore.metrics.shares}: {formatMetric(post.shares)}
              </span>
              {post.repostGroupCount > 1 && (
                <span className="rounded-[100px] bg-meta-purple px-3 py-1 font-bold text-meta-canvas">
                  {VI.explore.repostBadge(post.repostGroupCount)}
                </span>
              )}
            </div>

            {post.images.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {post.images.map((src, idx) => (
                  <img
                    key={src}
                    src={src}
                    alt={`${post.groupName} — ảnh ${idx + 1}`}
                    className="max-h-72 w-full rounded-[24px] bg-meta-surface-soft object-cover"
                    loading="lazy"
                  />
                ))}
              </div>
            )}

            <div className="whitespace-pre-wrap rounded-[24px] border border-meta-hairline-soft bg-meta-surface-soft p-5 text-[15px] leading-[1.5] text-meta-ink">
              {post.text.trim() ? post.text : VI.explore.drawer.noText}
            </div>

            {aiError && (
              <p role="alert" className="rounded-[16px] border border-meta-critical/30 bg-meta-critical/10 p-3.5 text-[13px] font-bold text-meta-critical">
                {aiError}
              </p>
            )}

            {activeGen?.output && (
              <section className="space-y-4 rounded-[24px] border border-meta-primary/25 bg-meta-primary-soft/8 p-5 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-meta-hairline-soft pb-3">
                  <span className="font-bold text-meta-primary">
                    {VI.explore.drawer.generateAi}
                  </span>
                  <span className="text-[12px] text-meta-steel">
                    {VI.explore.drawer.aiTokensCost(
                      activeGen.tokensIn,
                      activeGen.tokensOut,
                      activeGen.costUsd,
                      activeGen.model,
                    )}
                  </span>
                </div>

                {generations.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] text-meta-steel">{VI.explore.drawer.aiHistoryTitle}:</span>
                    {generations.map((g, i) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setSelectedGenId(g.id)}
                        className={`rounded-[100px] px-3 py-1 text-[12px] font-bold cursor-pointer ${
                          g.id === activeGen.id
                            ? 'bg-meta-ink-deep text-meta-canvas'
                            : 'bg-meta-canvas border border-meta-hairline text-meta-ink hover:bg-meta-surface-soft'
                        }`}
                      >
                        #{generations.length - i} · {formatRelativeAgeVi(g.createdAt)}
                      </button>
                    ))}
                  </div>
                )}

                <div>
                  <h2 className="font-bold text-meta-ink-deep">{VI.explore.drawer.aiWhyItWorks}</h2>
                  <p className="mt-1 leading-[1.5] text-meta-charcoal">{activeGen.output.why_it_works}</p>
                </div>

                <div>
                  <h2 className="font-bold text-meta-ink-deep">{VI.explore.drawer.aiHookPattern}</h2>
                  <p className="mt-1 rounded-[16px] bg-meta-warning/25 p-3 font-bold text-meta-ink-deep">
                    {activeGen.output.hook_pattern}
                  </p>
                </div>

                <div>
                  <h2 className="font-bold text-meta-ink-deep">{VI.explore.drawer.aiTitles}</h2>
                  <ul className="mt-2 space-y-2">
                    {activeGen.output.titles.map((title, idx) => (
                      <li
                        key={`${idx}-${title.slice(0, 16)}`}
                        className="flex items-start justify-between gap-2 rounded-[16px] border border-meta-hairline-soft bg-meta-canvas px-3.5 py-2.5"
                      >
                        <span className="text-meta-ink">
                          {idx + 1}. {title}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyToClipboard(title)}
                          className="shrink-0 rounded-[100px] border border-meta-hairline bg-meta-canvas px-3 py-0.5 text-[11px] font-bold text-meta-ink hover:bg-meta-surface-soft cursor-pointer"
                        >
                          Sao chép
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h2 className="font-bold text-meta-ink-deep">{VI.explore.drawer.aiDrafts}</h2>
                  <div className="mt-2 space-y-3">
                    {activeGen.output.drafts.map((draft, idx) => (
                      <div
                        key={`${idx}-${draft.angle.slice(0, 16)}`}
                        className="space-y-2 rounded-[16px] border border-meta-hairline-soft bg-meta-canvas p-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-meta-primary">{draft.angle}</span>
                          <button
                            type="button"
                            onClick={() => void copyToClipboard(draft.content)}
                            className="rounded-[100px] border border-meta-hairline bg-meta-canvas px-3 py-1 text-[11px] font-bold text-meta-ink hover:bg-meta-surface-soft cursor-pointer"
                          >
                            {VI.explore.drawer.aiCopyDraft}
                          </button>
                        </div>
                        <p className="whitespace-pre-wrap text-[14px] leading-[1.5] text-meta-ink">
                          {draft.content}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h2 className="font-bold text-meta-ink-deep">{VI.explore.drawer.aiImageIdea}</h2>
                  <p className="mt-1 leading-[1.5] text-meta-charcoal">{activeGen.output.image_idea}</p>
                </div>
              </section>
            )}

            <p aria-live="polite" className="min-h-5 text-[13px] font-bold text-meta-success">
              {copiedMessage}
            </p>
          </div>

          <footer className="flex flex-wrap items-center gap-2 border-t border-meta-hairline-soft bg-meta-canvas px-6 py-3.5">
            <a
              href={post.url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-10 inline-flex items-center rounded-[100px] bg-meta-ink-button px-5 py-2 text-[13px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-charcoal"
            >
              {VI.explore.drawer.openOriginal}
            </a>
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-10 rounded-[100px] border border-meta-hairline bg-meta-canvas px-4 py-2 text-[13px] font-bold text-meta-ink hover:bg-meta-surface-soft cursor-pointer"
            >
              {VI.explore.drawer.copyText}
            </button>
            {canManage && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePin}
                  className="min-h-10 rounded-[100px] border border-meta-hairline bg-meta-canvas px-4 py-2 text-[13px] font-bold text-meta-ink hover:bg-meta-warning/20 cursor-pointer disabled:opacity-50"
                >
                  {post.pinned ? VI.explore.drawer.unpin : VI.explore.drawer.pin}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleHide}
                  className="min-h-10 rounded-[100px] border border-meta-critical/40 bg-meta-canvas px-4 py-2 text-[13px] font-bold text-meta-critical hover:bg-meta-critical/10 cursor-pointer disabled:opacity-50"
                >
                  {post.hidden ? VI.explore.drawer.unhide : VI.explore.drawer.hide}
                </button>
                <button
                  type="button"
                  disabled={generatingAi}
                  onClick={() => void handleGenerateAi()}
                  className="min-h-10 ml-auto rounded-[100px] bg-meta-primary px-5 py-2 text-[13px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-primary-deep cursor-pointer disabled:bg-meta-disabled"
                >
                  {generatingAi ? VI.explore.drawer.generatingAi : VI.explore.drawer.generateAi}
                </button>
              </>
            )}
          </footer>
        </div>
      )}
    </dialog>
  );
}
