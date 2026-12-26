import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { HexColorPicker } from 'react-colorful';
import { COLOR_LAYERS_MAX, COLOR_LAYERS_MIN, SURFACES } from '../../store/defaults';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import type { RGB } from '../../lib/color/conversion';
import { hexToRgb, rgbToHex } from '../../lib/color/conversion';
import { DEFAULT_COLOR_LAYERS } from '../../lib/optimizer/stackTable';
import { layerSteps } from '../../lib/slicer';
import { Check, Choice, Slider } from '../ui/controls';

const LAMPS: { key: string; rgb: RGB }[] = [
  { key: 'illuminant.d65', rgb: { r: 1, g: 1, b: 1 } },
  { key: 'illuminant.d50', rgb: { r: 1, g: 0.98, b: 0.94 } },
  { key: 'illuminant.warm3000', rgb: { r: 1, g: 0.85, b: 0.7 } },
];

export function PrintSettingsCard() {
  const t = useT();
  const settings = useAppStore((s) => s.settings);
  const setSettings = useAppStore((s) => s.setSettings);
  const threshold = useAppStore((s) => s.feasibilityThreshold);
  const setThreshold = useAppStore((s) => s.setFeasibilityThreshold);
  const mode = useAppStore((s) => s.mode);
  const mesh = mode === 'mesh';
  const backlit = settings.viewingMode === 'transmissive';

  return (
    <div className="card">
      <div className="flex items-center gap-2.5 mb-4">
        <SlidersHorizontal className="h-4 w-4 text-accent-c" />
        <h2 className="h-section">{t('settings.header')}</h2>
      </div>
      <div className="space-y-4 text-xs">
        {!mesh && (
          <Choice
            label={t('settings.layerStep')}
            value={settings.layerStep}
            options={layerSteps(settings.nozzle).map((v) => ({ value: v, text: v.toFixed(2) }))}
            onChange={(layerStep) => setSettings({ layerStep })}
          />
        )}
        <Slider
          label={t('settings.colorLayers')}
          value={settings.colorLayers ?? DEFAULT_COLOR_LAYERS}
          text={String(settings.colorLayers ?? DEFAULT_COLOR_LAYERS)}
          min={COLOR_LAYERS_MIN}
          max={COLOR_LAYERS_MAX}
          step={1}
          onChange={(colorLayers) => setSettings({ colorLayers })}
        />
        {!mesh && (
          <>
            {backlit ? (
              <LampPicker />
            ) : (
              <Choice
                label={t('settings.surface')}
                value={settings.base.g > 0.5 ? 'light' : 'dark'}
                options={[
                  { value: 'light', text: t('settings.surface.light') },
                  { value: 'dark', text: t('settings.surface.dark') },
                ]}
                onChange={(v) => setSettings({ base: SURFACES[v] })}
              />
            )}
            <Check
              label={t('settings.flip.label')}
              checked={!!settings.printFlipped}
              onChange={(on) => setSettings(on ? { printFlipped: true } : { printFlipped: false, addWhiteTop: false })}
            />
            {(settings.printFlipped || settings.addWhiteTop) && (
              <Check
                label={t('settings.whiteTop.label')}
                checked={!!settings.addWhiteTop}
                onChange={(addWhiteTop) => setSettings({ addWhiteTop })}
              />
            )}
            {settings.addWhiteTop && (
              <Slider
                label={t('settings.whiteTop.thickness')}
                value={settings.whiteTopThickness ?? 0.4}
                text={`${(settings.whiteTopThickness ?? 0.4).toFixed(2)} mm`}
                min={settings.layerStep}
                max={2}
                step={settings.layerStep}
                onChange={(whiteTopThickness) => setSettings({ whiteTopThickness })}
              />
            )}
          </>
        )}
        <Choice
          label={t('settings.model.label')}
          value={settings.model ?? 'beerLambert'}
          options={[
            { value: 'kubelkaMunk', text: 'Kubelka-Munk' },
            { value: 'beerLambert', text: 'Beer-Lambert' },
          ]}
          onChange={(model) => setSettings({ model })}
        />
        {mode === 'swatch' && (
          <Slider
            label={t('settings.threshold')}
            value={threshold}
            text={`ΔE ${threshold.toFixed(1)}`}
            min={2}
            max={20}
            step={0.5}
            onChange={setThreshold}
          />
        )}
      </div>
    </div>
  );
}

function LampPicker() {
  const t = useT();
  const lamp = useAppStore((s) => s.settings.illuminant ?? LAMPS[0].rgb);
  const setSettings = useAppStore((s) => s.setSettings);
  const [open, setOpen] = useState(false);
  const same = (a: RGB) =>
    Math.abs(a.r - lamp.r) < 0.005 && Math.abs(a.g - lamp.g) < 0.005 && Math.abs(a.b - lamp.b) < 0.005;
  const custom = !LAMPS.some((l) => same(l.rgb));
  const chip = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] transition border ${
      active
        ? 'bg-white/10 text-white border-white/20'
        : 'bg-ink-900/60 text-ink-300 border-white/5 hover:text-white'
    }`;
  const dot = (rgb: RGB) => (
    <span className="h-3 w-3 rounded-sm ring-1 ring-white/15" style={{ background: rgbToHex(rgb) }} />
  );
  return (
    <div>
      <div className="text-ink-300 mb-1.5">{t('settings.illuminant.label')}</div>
      <div className="flex flex-wrap gap-1.5">
        {LAMPS.map((l) => (
          <button
            key={l.key}
            type="button"
            aria-pressed={same(l.rgb)}
            className={chip(same(l.rgb))}
            onClick={() => {
              setOpen(false);
              setSettings({ illuminant: l.rgb });
            }}
          >
            {dot(l.rgb)}
            {t(l.key)}
          </button>
        ))}
        <button type="button" aria-pressed={custom} className={chip(custom)} onClick={() => setOpen((v) => !v)}>
          {dot(lamp)}
          {t('illuminant.custom')}
        </button>
      </div>
      {(open || custom) && (
        <div className="mt-2 picker-illum-wrap">
          <HexColorPicker
            color={rgbToHex(lamp)}
            onChange={(c) => setSettings({ illuminant: hexToRgb(c) })}
            style={{ width: '100%', height: 110 }}
          />
        </div>
      )}
    </div>
  );
}
