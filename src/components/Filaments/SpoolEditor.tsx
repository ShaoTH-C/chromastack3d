import { useId, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { parseHex } from '../../lib/color/conversion';
import type { Filament } from '../../lib/color/mixing';
import { builtIn, resetPatch } from '../../lib/filaments/status';
import { StatusPill } from '../Calibration/StatusPill';
import { Dialog } from '../ui/Dialog';

export const TD_SLIDER_MAX = 8;

export function SpoolEditor({
  filament,
  onClose,
  onCalibrate,
}: {
  filament: Filament;
  onClose: () => void;
  onCalibrate?: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const [name, setName] = useState(filament.name);
  const [brand, setBrand] = useState(filament.brand);
  const [hexText, setHexText] = useState(filament.hex);
  const [td, setTd] = useState(filament.td);
  const [data, setData] = useState<Pick<Filament, 'hex' | 'km' | 'calibratedAt'>>(filament);

  const typed = parseHex(hexText);
  const recoloured = !!typed && typed !== data.hex.toLowerCase();
  const after: Filament = {
    ...filament,
    hex: (recoloured && typed) || data.hex,
    td,
    km: recoloured ? undefined : data.km,
    calibratedAt: recoloured ? undefined : data.calibratedAt,
  };
  const back = resetPatch(after);

  const reset = () => {
    if (!back) return;
    setData(back);
    setHexText(back.hex);
    setTd(back.td);
  };
  const ready = !!typed && !!name.trim();
  const save = () => {
    if (!ready) return;
    const { hex, km, calibratedAt } = after;
    useAppStore
      .getState()
      .updateFilament(filament.id, { name: name.trim(), brand: brand.trim(), hex, td, km, calibratedAt });
    onClose();
  };

  return (
    <Dialog labelledBy={titleId} onClose={onClose} className="w-full max-w-[420px] p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h3 id={titleId} className="text-sm font-semibold mb-4">
          {t('ams.editor.title')}
        </h3>
        <div className="space-y-3">
          <label className="block">
            <span className="label block mb-1.5">{t('ams.editor.name')}</span>
            <input className="input w-full" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block">
            <span className="label block mb-1.5">{t('ams.editor.brand')}</span>
            <input className="input w-full" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </label>
          <div>
            <div className="label mb-1.5">{t('ams.editor.hex')}</div>
            <div className="flex gap-2">
              <input
                type="color"
                value={typed ?? data.hex.toLowerCase()}
                onChange={(e) => setHexText(e.target.value)}
                className="h-9 w-12 rounded-lg bg-transparent border border-white/10 cursor-pointer shrink-0"
                aria-label={t('ams.editor.hex')}
              />
              <input
                className={`input flex-1 min-w-0 num ${typed ? '' : '!border-rose-400/70'}`}
                value={hexText}
                onChange={(e) => setHexText(e.target.value)}
                aria-label="HEX"
                aria-invalid={!typed}
                spellCheck={false}
                autoCapitalize="off"
              />
            </div>
          </div>
          {!after.km && (
            <label className="block">
              <span className="label block mb-1.5">{t('ams.editor.td').replace('{v}', td.toFixed(2))}</span>
              <input
                type="range"
                min={0.1}
                max={Math.max(TD_SLIDER_MAX, Math.ceil(filament.td))}
                step={0.05}
                value={td}
                onChange={(e) => setTd(parseFloat(e.target.value))}
                className="w-full accent-accent-c"
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-white/5 ring-1 ring-white/5 px-2.5 py-2">
            <StatusPill filament={after} />
            {back ? (
              <button type="button" className="btn !py-1 !px-2 !text-[11px] ml-auto shrink-0" onClick={reset}>
                {t(builtIn(filament.id) ? 'cal.resetLibrary' : 'cal.clear')}
              </button>
            ) : (
              !after.km &&
              onCalibrate && (
                <button
                  type="button"
                  className="btn !py-1 !px-2 !text-[11px] ml-auto shrink-0"
                  disabled={!ready}
                  onClick={() => {
                    save();
                    onCalibrate();
                  }}
                >
                  {t('cal.open')}
                </button>
              )
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={!ready}>
            {t('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
