import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, Braces, Download, FileCode2, ShieldCheck, X } from 'lucide-react';
import { exportTraceHtml, exportTraceJson } from '../core/export';
import type { ExportOptions, RedactionMode } from '../core/export';
import type { Trace } from '../core/types';
import { useI18n } from '../i18n/I18nContext';

export default function ExportDialog({ trace, onClose }: { trace: Trace; onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<RedactionMode>('structure');
  const [omitTiming, setOmitTiming] = useState(false);
  const [omitUsage, setOmitUsage] = useState(false);
  const options = useMemo<ExportOptions>(() => ({ omitTiming, omitUsage }), [omitTiming, omitUsage]);
  const [showPreview, setShowPreview] = useState(false);
  const [status, setStatus] = useState<{ key: 'export.statusSuccessStructure' | 'export.statusSuccessPattern' | 'export.statusError'; vars?: Record<string, string> } | null>(null);
  const urls = useRef(new Set<string>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const el = dialog.current!;
    const previous = document.activeElement as HTMLElement | null;
    const activeUrls = urls.current;
    const activeTimers = timers.current;
    el.showModal();
    return () => {
      el.close();
      previous?.focus();
      activeTimers.forEach(clearTimeout);
      activeUrls.forEach((url) => URL.revokeObjectURL(url));
      activeTimers.clear();
      activeUrls.clear();
    };
  }, []);
  const preview = useMemo(() => showPreview ? exportTraceJson(trace, mode, options) : '', [trace, mode, options, showPreview]);
  const download = (format: 'json' | 'html') => {
    try {
      const content = format === 'json' ? exportTraceJson(trace, mode, options) : exportTraceHtml(trace, mode, options);
      const url = URL.createObjectURL(new Blob([content], { type: format === 'json' ? 'application/json;charset=utf-8' : 'text/html;charset=utf-8' }));
      urls.current.add(url);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `tracecrate-report.${format}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      const timer = setTimeout(() => { URL.revokeObjectURL(url); urls.current.delete(url); timers.current.delete(timer); }, 10000);
      timers.current.add(timer);
      setStatus({ key: mode === 'structure' ? 'export.statusSuccessStructure' : 'export.statusSuccessPattern', vars: { format: format.toUpperCase() } });
    } catch { setStatus({ key: 'export.statusError' }); }
  };
  const wrapFocus = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return;
    // Native modal inertness prevents background interaction, but Chromium can
    // move focus to browser chrome at a boundary. Keep the APG first/last loop.
    const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex="0"]',
    )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    const first = stops[0];
    const last = stops.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  return <dialog className="export-dialog" ref={dialog} aria-labelledby="export-title" aria-describedby="export-description" onKeyDown={wrapFocus} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="dialog-header"><span className="export-symbol"><ShieldCheck size={22} aria-hidden="true" /></span><button type="button" className="icon-button" aria-label={t('export.closeAria')} onClick={onClose}><X size={20} /></button></header><h2 id="export-title">{t('export.title')}</h2><p id="export-description" className="muted">{t('export.description')}</p>
    <fieldset><legend>{t('export.legend')}</legend><label className={`export-option ${mode === 'structure' ? 'active' : ''}`}><input type="radio" name="redaction" value="structure" checked={mode === 'structure'} onChange={() => { setMode('structure'); setStatus(null); }} /><span><strong>{t('export.structureTitle')} <span className="recommended">{t('export.defaultBadge')}</span></strong><span>{t('export.structureDescription')}</span></span></label><label className={`export-option ${mode === 'patterns' ? 'active' : ''}`}><input type="radio" name="redaction" value="patterns" checked={mode === 'patterns'} onChange={() => { setMode('patterns'); setOmitTiming(false); setOmitUsage(false); setStatus(null); }} /><span><strong>{t('export.patternTitle')}</strong><span>{t('export.patternDescription')}</span></span></label></fieldset>
    {mode === 'structure' ? <fieldset className="export-metadata" aria-describedby="export-metadata-description"><legend>{t('export.metadataLegend')}</legend>
      <label><input type="checkbox" checked={omitTiming} onChange={(event) => { setOmitTiming(event.target.checked); setStatus(null); }} />{t('export.omitTiming')}</label>
      <label><input type="checkbox" checked={omitUsage} onChange={(event) => { setOmitUsage(event.target.checked); setStatus(null); }} />{t('export.omitUsage')}</label>
      <p id="export-metadata-description" className="muted">{t('export.metadataDescription')}</p>
    </fieldset> : <p className="muted">{t('export.patternMetadataNotice')}</p>}
    <div className="warning export-warning"><AlertTriangle size={20} aria-hidden="true" /><div><strong>{t('export.warningTitle')}</strong><p>{t('export.warningBody')}</p></div></div>
    <button type="button" className="preview-toggle" aria-expanded={showPreview} onClick={() => setShowPreview(!showPreview)}><Braces size={16} aria-hidden="true" />{showPreview ? t('export.hidePreview') : t('export.showPreview')}</button>
    {showPreview && <div className="export-preview"><pre tabIndex={0} aria-label={t('export.previewAria')}>{preview.slice(0, 50000)}</pre>{preview.length > 50000 && <p className="warning">{t('export.previewTruncated')}</p>}</div>}
    <div className="dialog-actions"><button type="button" onClick={() => download('json')}><Braces size={16} aria-hidden="true" />{t('export.downloadJson')}</button><button type="button" className="primary" onClick={() => download('html')}><FileCode2 size={16} aria-hidden="true" />{t('export.downloadHtml')}<Download size={15} aria-hidden="true" /></button></div><p role="status" className="export-status">{status ? t(status.key, status.vars) : t('export.statusDefault')}</p>
  </dialog>;
}
