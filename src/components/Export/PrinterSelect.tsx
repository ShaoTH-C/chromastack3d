import { useId } from 'react';
import { OTHER_PRINTER, PRINTERS } from '../../lib/export/bambuProject';
import { DEFAULT_NOZZLE, MATERIALS, NOZZLES, type Material } from '../../lib/slicer';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';

export function PrinterSelect() {
  const t = useT();
  const printer = useAppStore((s) => s.printer);
  const setPrinter = useAppStore((s) => s.setPrinter);
  const nozzle = useAppStore((s) => s.settings.nozzle ?? DEFAULT_NOZZLE);
  const setNozzle = useAppStore((s) => s.setNozzle);
  const material = useAppStore((s) => s.material);
  const setMaterial = useAppStore((s) => s.setMaterial);
  return (
    <div className="space-y-2">
      <Row
        label={t('print.printer')}
        value={printer}
        options={[...PRINTERS.map((p) => [p.id, p.id]), [OTHER_PRINTER, t('print.printer.other')]]}
        onChange={setPrinter}
      />
      <Row
        label={t('print.nozzle')}
        value={String(nozzle)}
        options={NOZZLES.map((n) => [String(n), `${n} mm`])}
        onChange={(v) => setNozzle(Number(v))}
      />
      {printer !== OTHER_PRINTER && (
        <Row
          label={t('print.material')}
          value={material}
          options={MATERIALS.map((m) => [m, m])}
          onChange={(v) => setMaterial(v as Material)}
        />
      )}
    </div>
  );
}

function Row(props: { label: string; value: string; options: string[][]; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <label htmlFor={id} className="text-ink-300">
        {props.label}
      </label>
      <select
        id={id}
        className="input !py-1.5 !px-2.5 !text-[13px] min-w-0"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      >
        {props.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}
