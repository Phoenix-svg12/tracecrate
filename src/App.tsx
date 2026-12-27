import { useMemo, useRef, useState } from 'react';
import { Activity, ArrowDownToLine, ArrowUpRight, Box, Braces, Check, ChevronRight, CircleAlert, Clock3, FileJson, Fingerprint, FlaskConical, GitCompareArrows, Layers3, LockKeyhole, Plus, RotateCcw, ShieldCheck, Terminal, Trash2, Upload } from 'lucide-react';
import { getStats } from './core/analysis';
import type { Trace } from './core/types';
import { createDemoSessions } from './demo';
import Timeline from './components/Timeline';
import Insights from './components/Insights';
import Compare from './components/Compare';
import ExportDialog from './components/ExportDialog';
import { useTraceImport } from './components/useTraceImport';
import { clip, duration, number } from './components/format';
import { useI18n } from './i18n/I18nContext';
import './App.css';
import './components/workbench-v2.css';

const tabs = [
  { id: 'timeline', labelKey: 'explorer.timeline', icon: Activity },
  { id: 'insights', labelKey: 'explorer.insights', icon: Fingerprint },
  { id: 'compare', labelKey: 'explorer.compare', icon: GitCompareArrows },
] as const;
type Tab = typeof tabs[number]['id'];

export default function App() {
  const { lang, setLang, t } = useI18n();
  const [sessions, setSessions] = useState<Trace[]>(createDemoSessions);
  const [activeId, setActiveId] = useState('demo-baseline');
  const [selectedId, setSelectedId] = useState<string | null>('demo-baseline-3');
  const [tab, setTab] = useState<Tab>('timeline');
  const [exportOpen, setExportOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const inputGeneration = useRef(0);
  const dragDepth = useRef(0);
  const trace = sessions.find((session) => session.id === activeId) ?? sessions[0];
  const stats = useMemo(() => trace ? getStats(trace) : undefined, [trace]);
  const { busy, notice, importFiles, reset: resetImport, cancel: cancelImport } = useTraceImport((loaded) => {
    setSessions((previous) => [...previous, ...loaded]);
    setActiveId(loaded[0].id);
    setSelectedId(null);
    setTab('timeline');
    setExportOpen(false);
  });
  const selectSession = (id: string) => { setActiveId(id); setSelectedId(null); setExportOpen(false); };
  const clear = () => {
    inputGeneration.current++;
    resetImport();
    setSessions([]); setActiveId(''); setSelectedId(null); setExportOpen(false); setTab('timeline'); setEpoch((value) => value + 1);
    setDragging(false); dragDepth.current = 0;
    if (input.current) input.current.value = '';
  };
  const loadDemo = () => {
    if (busy || sessions.some((session) => session.demo) || sessions.length > 8) return;
    const demos = createDemoSessions();
    setSessions((previous) => [...previous, ...demos]); setActiveId(demos[0].id); setSelectedId(demos[0].events[2].id); setTab('timeline');
  };
  const acceptFiles = async (files: File[]) => {
    const generation = ++inputGeneration.current;
    try { await importFiles(files, sessions.length); }
    finally { if (generation === inputGeneration.current && input.current) input.current.value = ''; }
  };
  const showEvent = (id: string, sessionId?: string) => {
    if (sessionId) setActiveId(sessionId);
    setSelectedId(id); setTab('timeline'); setExportOpen(false);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.event-detail')?.focus());
  };
  const cancelPendingImport = () => {
    inputGeneration.current++;
    cancelImport();
    if (input.current) input.current.value = '';
    requestAnimationFrame(() => document.getElementById('choose-files')?.focus());
  };
  const metrics = stats ? [
    { label: t('metrics.reportedTokens'), value: number(stats.usage ? stats.usage.input + stats.usage.output : undefined), caption: stats.usage ? t('metrics.tokensCaption', { input: number(stats.usage.input), output: number(stats.usage.output) }) : t('metrics.tokensMissing'), icon: Braces, className: 'mint' },
    { label: t('metrics.toolCalls'), value: number(stats.tools), caption: t('metrics.toolCallsCaption'), icon: Terminal, className: 'purple' },
    { label: t('metrics.elapsedTime'), value: duration(stats.durationMs), caption: stats.durationMs === undefined ? t('metrics.elapsedMissing') : t('metrics.elapsedCaption'), icon: Clock3, className: 'blue' },
    { label: t('metrics.reportedErrors'), value: number(stats.errors), caption: t('metrics.reportedErrorsCaption'), icon: CircleAlert, className: stats.errors ? 'amber' : 'mint' },
  ] : [];

  return <div className={`app-shell ${dragging ? 'is-dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); if (event.dataTransfer.types.includes('Files')) { dragDepth.current++; setDragging(true); } }} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = busy ? 'none' : 'copy'; }} onDragLeave={(event) => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); dragDepth.current = 0; void acceptFiles(Array.from(event.dataTransfer.files)); }}>
    <a href="#main-content" className="skip-link">{t('app.skipLink')}</a>
    <aside className="sidebar" aria-label={t('app.sessionsSidebar')}>
      <a className="brand" href="#main-content" aria-label={t('app.workspaceHome')}><span className="brand-mark"><Box size={23} strokeWidth={1.7} aria-hidden="true" /></span><span>Trace<span className="brand-light">Crate</span><span className="brand-dot">.</span></span></a>
      <div className="workspace-label"><span className="workspace-icon"><Layers3 size={15} aria-hidden="true" /></span><span>{t('sidebar.workspace')}<small>{t('sidebar.workspaceHint')}</small></span><LockKeyhole size={12} aria-hidden="true" /></div>
      <button type="button" className="import-button" disabled={busy || sessions.length >= 10} onClick={() => input.current?.click()}><Plus size={17} aria-hidden="true" />{t('sidebar.import')}<span>↗</span></button>
      <div className="sessions-heading"><h2>{t('sidebar.sessions')}</h2><span>{sessions.length.toString().padStart(2, '0')}</span></div>
      <nav className="sessions" aria-label={t('sidebar.loadedSessions')}>{sessions.map((session) => <button type="button" key={session.id} className={`session-button ${session.id === trace?.id ? 'active' : ''}`} aria-current={session.id === trace?.id ? 'true' : undefined} onClick={() => selectSession(session.id)}><FileJson size={17} aria-hidden="true" /><span><strong>{clip(session.name, 64)}</strong><small>{session.demo ? t('common.syntheticDemo') : clip(session.source, 40)}<span> · {number(session.events.length)} {t('sidebar.events')}</span></small></span>{session.id === trace?.id && <span className="active-dot" />}</button>)}</nav>
      {!sessions.length && <p className="sidebar-empty">{t('sidebar.emptyTitle')}<br />{t('sidebar.emptyBody')}</p>}
      <button type="button" className="subtle-button load-demo" onClick={loadDemo} disabled={busy || sessions.some((session) => session.demo) || sessions.length > 8}><FlaskConical size={15} aria-hidden="true" />{t('common.loadSyntheticDemo')}</button>
      <div className="sidebar-bottom"><div className="local-card"><ShieldCheck size={19} aria-hidden="true" /><h3>{t('sidebar.stayYoursTitle')}</h3><p>{t('sidebar.stayYoursLine1')}<br />{t('sidebar.stayYoursLine2')}</p><span><span className="status-dot" />{t('sidebar.localByDesign')}</span></div><button type="button" className="subtle-button clear-button" onClick={clear}><Trash2 size={15} aria-hidden="true" />{t('sidebar.clearSessions')}</button><div className="sidebar-footer"><span>{t('sidebar.footerBrand')}</span><span>{t('sidebar.footerVersion')}</span></div></div>
    </aside>
    <div className="workspace">
      <header className="topbar"><div className="breadcrumb"><Layers3 size={15} aria-hidden="true" /><span>{t('topbar.workspace')}</span><ChevronRight size={12} aria-hidden="true" /><strong>{t('topbar.explorer')}</strong></div><div className="topbar-actions"><span className="privacy-pill"><span className="status-dot" /><LockKeyhole size={12} aria-hidden="true" />{t('topbar.localOnly')}<span className="privacy-extra">{t('topbar.privateByDefault')}</span></span><button type="button" className="lang-toggle" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')} aria-label={t('lang.switchLabel')} title={t('lang.switchLabel')}>{t('lang.toggle')}</button></div></header>
      <main id="main-content" tabIndex={-1}>
        <section className="hero"><div><span className="eyebrow hero-eyebrow"><span />{t('hero.eyebrow')}</span><h1>{t('hero.titleLine1')}<br /><span>{t('hero.titleLine2')}</span></h1><p>{t('hero.bodyLine1')}<br className="desktop-break" />{' '}{t('hero.bodyLine2')}</p></div><div className="hero-art" aria-hidden="true"><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" /><div className="art-core"><Box size={42} strokeWidth={1} /></div><span className="art-node node-one"><Braces size={18} /></span><span className="art-node node-two"><Terminal size={18} /></span><span className="art-node node-three"><Check size={18} /></span><span className="art-caption">{t('hero.caption')}</span></div></section>
        <section className="import-strip" aria-label={t('import.aria')}><div className="upload-icon"><Upload size={20} aria-hidden="true" /></div><div className="import-description"><label htmlFor="trace-upload">{t('import.label')}</label><p>{t('import.formats')}</p><small id="upload-limits">{t('import.limits')}</small></div><div className="upload-control"><input ref={input} id="trace-upload" type="file" accept=".json,.jsonl,.ndjson,application/json,application/x-ndjson" multiple disabled={busy} aria-describedby="upload-limits" onChange={(event) => { void acceptFiles(Array.from(event.currentTarget.files ?? [])); }} /><button id="choose-files" type="button" disabled={busy} onClick={() => input.current?.click()}>{busy ? t('import.importing') : t('import.chooseFiles')}<ArrowUpRight size={15} aria-hidden="true" /></button></div></section>
        {busy && <div className="import-progress"><span>{t('import.progress')}</span><button type="button" onClick={cancelPendingImport}>{t('import.cancel')}</button></div>}
        <p className={`import-status ${notice ? 'visible' : ''}`} role="status" aria-live="polite">{notice}</p>
        {trace && stats ? <>
          <section className="run-heading"><div><div className="run-kicker"><span className="eyebrow">{t('run.sessionOverview')}</span>{trace.demo && <span className="demo-badge"><FlaskConical size={12} aria-hidden="true" />{t('common.syntheticDemo')}</span>}</div><h2>{clip(trace.name, 160)}</h2><p>{clip(trace.source, 100)}<span> / </span>{number(stats.events)} {t('run.recordedEvents')}<span> / </span>{stats.models.length ? clip(stats.models.join(', '), 100) : t('run.modelNotReported')}</p></div><button type="button" className="export-button" onClick={() => setExportOpen(true)}><ArrowDownToLine size={15} aria-hidden="true" />{t('common.exportReport')}</button></section>
          {trace.demo && <div className="demo-notice"><span>{t('run.demoNoticeLabel')}</span>{t('run.demoNotice')}</div>}
          <section className="metrics-grid" aria-label={t('run.metricsAria')}>{metrics.map(({ label, value, caption, icon: Icon, className }) => <article className={`metric-card ${className}`} key={label}><div><h3>{label}</h3><Icon size={16} aria-hidden="true" /></div><strong>{value}</strong><p>{caption}</p></article>)}</section>
          <p className="metrics-note">{trace.demo ? t('metrics.syntheticPrefix') : ''}{t('metrics.note')}</p>
          {!!trace.warnings.length && !trace.demo && <details className="parse-warnings"><summary>{trace.warnings.length === 1 ? t('warnings.summaryOne', { count: number(trace.warnings.length) }) : t('warnings.summaryMany', { count: number(trace.warnings.length) })}</summary><ul>{trace.warnings.slice(0, 50).map((warning, index) => <li key={index}>{clip(warning, 600)}</li>)}</ul>{trace.warnings.length > 50 && <p>{t('warnings.first50')}</p>}</details>}
          <section className="explorer"><div className="explorer-top"><div className="tabs" role="tablist" aria-label={t('app.traceViews')}>{tabs.map(({ id, labelKey, icon: Icon }, index) => <button type="button" key={id} role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={tab === id ? `panel-${id}` : undefined} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={(event) => {
            const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
            if (next >= 0) { event.preventDefault(); setTab(tabs[next].id); document.getElementById(`tab-${tabs[next].id}`)?.focus(); }
          }}><Icon size={16} aria-hidden="true" />{t(labelKey)}{id === 'timeline' && <span className="count-badge">{number(stats.events)}</span>}</button>)}</div><span className="explorer-caption"><span className="status-dot" />{t('explorer.readOnly')}</span></div>
            <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} key={`${epoch}-${trace.id}-${tab}`} tabIndex={0}>{tab === 'timeline' && <Timeline trace={trace} selectedId={selectedId} onSelect={setSelectedId} />}{tab === 'insights' && <Insights trace={trace} onSelect={showEvent} />}{tab === 'compare' && <Compare sessions={sessions} onInspect={(sessionId, eventId) => showEvent(eventId, sessionId)} />}</div>
          </section>
        </> : <section className="empty-workspace"><span className="empty-cube"><Box size={40} strokeWidth={1.3} aria-hidden="true" /></span><span className="eyebrow">{t('empty.eyebrow')}</span><h2>{t('empty.title')}</h2><p>{t('empty.bodyLine1')}<br />{t('empty.bodyLine2')}</p><button type="button" className="primary" disabled={busy} onClick={loadDemo}><RotateCcw size={16} aria-hidden="true" />{t('common.loadSyntheticDemo')}</button></section>}
        <footer className="main-footer"><span><LockKeyhole size={12} aria-hidden="true" />{t('footer.local')}</span><span>{t('footer.motto')}</span></footer>
      </main>
    </div>
    {dragging && <div className="drop-overlay" aria-hidden="true"><Upload size={36} /><strong>{busy ? t('drop.busy') : t('drop.drop')}</strong><span>{t('drop.limit')}</span></div>}
    {exportOpen && trace && <ExportDialog trace={trace} onClose={() => setExportOpen(false)} />}
  </div>;
}
