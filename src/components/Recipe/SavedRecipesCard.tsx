import { useState, type ReactNode } from 'react';
import { Bookmark, BookmarkPlus, Check, Pencil, Trash2, X } from 'lucide-react';
import { readySwatchLayers, useAppStore, type SavedRecipe } from '../../store/useAppStore';
import { openSavedImage } from '../../hooks/useImagePipeline';
import { useT } from '../../i18n';
import { stillWorking } from '../../lib/image/pending';
import { fill } from '../Export/planView';
import { toast } from '../Layout/Toast';

export function SavedRecipesCard() {
  const t = useT();
  const saved = useAppStore((s) => s.savedRecipes);
  const save = useAppStore((s) => s.saveCurrentRecipe);
  const load = useAppStore((s) => s.loadRecipe);
  const canSave = useAppStore((s) =>
    s.mode === 'image'
      ? !!s.batch && !!s.quantized && s.amsSlots.some(Boolean) && !stillWorking(s)
      : !!readySwatchLayers(s)?.length,
  );

  const saveCurrent = () => {
    const { mode, targetHex, sourceImage } = useAppStore.getState();
    const file = sourceImage?.name?.replace(/\.[^.]+$/, '');
    save(mode === 'image' ? file || t('upload.unnamed') : targetHex.toUpperCase());
  };
  const open = async (r: SavedRecipe) => {
    if (r.mode !== 'image') load(r.id);
    else if (!(await openSavedImage(r.id))) toast(t('saved.noPicture'));
  };

  return (
    <div className="card">
      <div className="flex items-center gap-2.5 mb-3">
        <Bookmark className="h-4 w-4 text-accent-c" />
        <h2 className="h-section mr-auto">{t('saved.header')}</h2>
        <button
          type="button"
          className="btn !py-1 !px-2 !text-[11px]"
          disabled={!canSave}
          // once per double click
          onClick={(e) => e.detail < 2 && saveCurrent()}
          title={canSave ? undefined : t('saved.saveDisabled')}
        >
          <BookmarkPlus className="h-3.5 w-3.5" />
          {t('saved.save')}
        </button>
      </div>
      {saved.length === 0 ? (
        <p className="text-xs text-ink-400">{t('saved.empty')}</p>
      ) : (
        <ul className="-mx-2 max-h-[280px] overflow-y-auto scrollbar-thin">
          {saved.map((r) => (
            <SavedRow key={r.id} recipe={r} onOpen={() => void open(r)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SavedRow({ recipe: r, onOpen }: { recipe: SavedRecipe; onOpen: () => void }) {
  const t = useT();
  const lang = useAppStore((s) => s.lang);
  const remove = useAppStore((s) => s.removeRecipe);
  const rename = useAppStore((s) => s.renameRecipe);
  const [draft, setDraft] = useState<string | null>(null);
  const bins = r.imageSnapshot?.bins ?? [];
  const colors = bins.length > 0 ? bins.slice(0, 4).map((b) => b.hex) : [r.targetHex];
  const details = fill(t(r.mode === 'image' ? 'saved.image' : 'saved.swatch'), {
    n: bins.length,
    de: r.deltaE.toFixed(1),
    date: new Date(r.createdAt).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US'),
  });
  const commit = () => {
    if (draft !== null) rename(r.id, draft);
    setDraft(null);
  };

  return (
    <li className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-white/5 transition">
      <button
        type="button"
        onClick={onOpen}
        aria-label={fill(t('saved.load'), { name: r.name })}
        title={fill(t('saved.load'), { name: r.name })}
        className={`h-8 w-8 shrink-0 overflow-hidden rounded-md ring-1 ring-white/10 grid ${colors.length > 1 ? 'grid-cols-2' : ''}`}
      >
        {colors.map((hex, i) => (
          <span key={i} style={{ background: hex }} />
        ))}
      </button>
      {draft === null ? (
        <button type="button" onClick={onOpen} tabIndex={-1} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-xs text-ink-50">{r.name}</span>
          <span className="block truncate text-[11px] text-ink-400 tabular-nums">{details}</span>
        </button>
      ) : (
        <input
          autoFocus
          aria-label={t('saved.rename')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(null);
          }}
          className="input min-w-0 flex-1 !py-1 !px-2 !text-xs"
        />
      )}
      <div className="flex shrink-0">
        {draft === null ? (
          <>
            <RowButton label={t('saved.rename')} onClick={() => setDraft(r.name)}>
              <Pencil className="h-3.5 w-3.5" />
            </RowButton>
            <RowButton
              label={t('saved.delete')}
              onClick={() => {
                if (confirm(fill(t('saved.deleteConfirm'), { name: r.name }))) remove(r.id);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </RowButton>
          </>
        ) : (
          <>
            <RowButton label={t('common.save')} onClick={commit}>
              <Check className="h-3.5 w-3.5" />
            </RowButton>
            <RowButton label={t('common.cancel')} onClick={() => setDraft(null)}>
              <X className="h-3.5 w-3.5" />
            </RowButton>
          </>
        )}
      </div>
    </li>
  );
}

function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="h-7 w-7 rounded-md flex items-center justify-center text-ink-400 hover:text-ink-100 hover:bg-white/10 transition"
    >
      {children}
    </button>
  );
}
