import { useMemo } from 'react';
import { ArrowUpRight, CircleAlert, Fingerprint, Terminal } from 'lucide-react';
import { getFindings, getToolBreakdown } from '../core/analysis';
import type { Trace } from '../core/types';
import { useI18n } from '../i18n/I18nContext';
import { clip, duration, number } from './format';

export default function Insights({ trace, onSelect }: { trace: Trace; onSelect: (id: string) => void }) {
  const { lang, t } = useI18n();
  const findings = useMemo(() => getFindings(trace, lang), [trace, lang]);
  const tools = useMemo(() => getToolBreakdown(trace), [trace]);
  const maxCalls = Math.max(1, ...tools.map((tool) => tool.calls));
  return <div className="insights-layout">
    <section><div className="section-title"><Fingerprint size={18} aria-hidden="true" /><h3>{t('insights.signalsTitle')}</h3><span className="count-badge">{findings.length}</span></div><p className="muted section-description">{t('insights.signalsDescription')}</p>
      <div className="finding-list">{findings.slice(0, 100).map((finding) => <article className="finding" key={finding.id}><CircleAlert size={18} aria-hidden="true" /><div><span className="eyebrow">{finding.severity === 'warning' ? t('insights.severityWarning') : t('insights.severityInfo')}</span><h4>{finding.title}</h4><p>{clip(finding.description, 800)}</p><div className="finding-links">{finding.eventIds.slice(0, 8).map((id, index) => <button type="button" key={id} onClick={() => onSelect(id)}>{t('insights.inspectEvent', { number: index + 1 })}<ArrowUpRight size={13} aria-hidden="true" /></button>)}{finding.eventIds.length > 8 && <span className="muted">{t('insights.moreOccurrences', { count: finding.eventIds.length - 8 })}</span>}</div></div></article>)}</div>
      {!findings.length && <div className="empty-inline"><Fingerprint size={26} aria-hidden="true" /><h3>{t('insights.emptyTitle')}</h3><p>{t('insights.emptyBody')}</p></div>}
      {findings.length > 100 && <p className="muted">{t('common.first100Findings')}</p>}
    </section>
    <section className="tool-breakdown"><div className="section-title"><Terminal size={18} aria-hidden="true" /><h3>{t('insights.toolBreakdown')}</h3></div><p className="muted section-description">{t('insights.toolBreakdownDescription')}</p>{tools.slice(0, 100).map((tool) => {
      const timed = trace.events.some((event) => event.kind === 'tool' && event.name === tool.name && event.durationMs !== undefined);
      return <button type="button" className="tool-breakdown-row" key={tool.name} onClick={() => onSelect(trace.events.find((event) => event.kind === 'tool' && event.name === tool.name)!.id)}><span className="tool-line"><strong>{clip(tool.name, 80)}</strong><span>{t('insights.calls', { count: number(tool.calls) })}</span></span><span className="tool-meter"><span style={{ width: `${tool.calls / maxCalls * 100}%` }} /></span><span className="tool-line muted"><span>{t('insights.reportedErrors', { count: tool.errors })}</span><span>{t('insights.recordedDuration', { duration: timed ? duration(tool.durationMs) : '—' })}</span></span></button>;
    })}{!tools.length && <p className="muted">{t('insights.noTools')}</p>}{tools.length > 100 && <p className="muted">{t('common.first100Tools')}</p>}<p className="footnote">{t('insights.toolFootnote')}</p></section>
  </div>;
}
