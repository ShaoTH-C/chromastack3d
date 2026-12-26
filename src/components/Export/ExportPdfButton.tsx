import { FileText, Loader2 } from 'lucide-react';
import { useT } from '../../i18n';
import { exportInWorker } from '../../lib/export/exportClient';
import { downloadBytes, type ExportRunner } from './exportActions';
import type { Sheet } from './recipeSheet';

interface Props {
  sheet: (lib: typeof import('./recipeSheet')) => Sheet | null | Promise<Sheet | null>;
  name: string;
  runner: ExportRunner;
  disabled?: boolean;
  className?: string;
}

export function ExportPdfButton({ sheet, name, runner, disabled, className = 'btn' }: Props) {
  const t = useT();
  const busy = runner.busy === 'pdf';
  const onClick = () =>
    runner.run('pdf', async () => {
      const lib = await import('./recipeSheet');
      const now = await sheet(lib);
      if (!now) return;
      const { pages, title } = lib.sheetPages(now, t);
      const transfer = pages.map((p) => p.rgba.buffer);
      downloadBytes(await exportInWorker({ kind: 'pdf', pages, title }, { transfer }), name, 'application/pdf');
    });

  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      disabled={disabled || runner.busy !== null}
      title={t('export.pdfTip')}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
      {t(busy ? 'export.working' : 'export.pdf')}
    </button>
  );
}
