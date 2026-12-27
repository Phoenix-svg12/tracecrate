import { useMemo, useState } from 'react';
import { ArrowRight, GitCompareArrows, Info } from 'lucide-react';
import { getStats, getToolBreakdown } from '../core/analysis';
import type { Trace } from '../core/types';
import { useI18n } from '../i18n/I18nContext';
import { clip, duration, number } from './format';
import EventComparison from './EventComparison';

export default function Compare({ sessions, onInspect }: { sessions: Trace[]; onInspect: (sessionId: string, eventId: string) => void }) {
  const { t } = useI18n();
  const [leftId, setLeftId] = useState(sessions[0]?.id ?? '');
  const [rightId, setRightId] = useState(sessions[1]?.id ?? '');
  const left = sessions.find((trace) => trace.id === leftId) ?? sessions[0];
  const right = sessions.find((trace) => trace.id === rightId) ?? sessions.find((trace) => trace.id !== left?.id);
  const a = useMemo(() => left ? getStats(left) : undefined, [left]);
  const b = useMemo(() => right ? getStats(right) : undefined, [right]);
  const at = useMemo(() => left ? getToolBreakdown(left) : [], [left]);
  const bt = useMemo(() => right ? getToolBreakdown(right) : [], [right]);
  if (!left || !right || !a || !b) return <div className="empty-inline"><GitCompareArrows size={28} aria-hidden="true" /><h3>{t('compare.emptyTitle')}</h3><p>{t('compare.emptyBody')}</p></div>;
  const metrics = [
    { name: t('compare.metricReportedTokens'), a: a.usage ? a.usage.input + a.usage.output : undefined, b: b.usage ? b.usage.input + b.usage.output : undefined, format: number },
    { name: t('compare.metricToolCalls'), a: a.tools, b: b.tools, format: number },
    { name: t('compare.metricElapsed'), a: a.durationMs, b: b.durationMs, format: duration },
    { name: t('compare.metricReportedErrors'), a: a.errors, b: b.errors, format: number },
  ];
  const toolNames = [...new Set([...at.map((tool) => tool.name), ...bt.map((tool) => tool.name)])].sort();
  return <section className="compare-panel" aria-label={t('compare.panelAria')}>
    <div className="compare-selects"><label><span className="eyebrow">{t('common.sessionA')}</span><select aria-label={t('common.sessionA')} value={left.id} onChange={(event) => setLeftId(event.target.value)}>{sessions.map((trace) => <option key={trace.id} value={trace.id}>{clip(trace.name, 100)}{trace.demo ? t('compare.syntheticSuffix') : ''}</option>)}</select></label><ArrowRight size={20} aria-hidden="true" /><label><span className="eyebrow">{t('common.sessionB')}</span><select aria-label={t('common.sessionB')} value={right.id} onChange={(event) => setRightId(event.target.value)}>{sessions.map((trace) => <option key={trace.id} value={trace.id}>{clip(trace.name, 100)}{trace.demo ? t('compare.syntheticSuffix') : ''}</option>)}</select></label></div>
    <p className="comparison-notice"><Info size={16} aria-hidden="true" /><span><strong>{t('compare.noticeLead')}</strong>{(left.demo || right.demo) && <span>{t('compare.noticeDemo')}</span>}{left.id === right.id && <span>{t('compare.noticeSame')}</span>}</span></p>
    <div className="table-wrap"><table><caption>{t('compare.metricsCaption')}</caption><thead><tr><th scope="col">{t('compare.metricHeader')}</th><th scope="col">{t('common.sessionA')}</th><th scope="col">{t('common.sessionB')}</th><th scope="col">{t('compare.differenceHeader')}</th></tr></thead><tbody>{metrics.map((metric) => {
      const delta = metric.a !== undefined && metric.b !== undefined ? metric.b - metric.a : undefined;
      return <tr key={metric.name}><th scope="row">{metric.name}</th><td>{metric.format(metric.a)}</td><td>{metric.format(metric.b)}</td><td className="delta">{delta !== undefined && delta > 0 ? '+' : ''}{metric.format(delta)}</td></tr>;
    })}</tbody></table></div>
    <p className="footnote">{t('compare.metricsFootnote')}</p>
    <div className="table-wrap"><table><caption>{t('compare.toolCountsCaption')}</caption><thead><tr><th scope="col">{t('compare.toolHeader')}</th><th scope="col">{t('common.sessionA')}</th><th scope="col">{t('common.sessionB')}</th><th scope="col">{t('compare.differenceHeader')}</th></tr></thead><tbody>{toolNames.slice(0, 100).map((name) => {
      const av = at.find((tool) => tool.name === name)?.calls ?? 0;
      const bv = bt.find((tool) => tool.name === name)?.calls ?? 0;
      return <tr key={name}><th scope="row" className="tool-name">{clip(name, 100)}</th><td>{number(av)}</td><td>{number(bv)}</td><td>{bv - av > 0 ? '+' : ''}{number(bv - av)}</td></tr>;
    })}</tbody></table></div>{!toolNames.length && <p className="muted">{t('compare.noTools')}</p>}{toolNames.length > 100 && <p className="footnote">{t('common.first100Tools')}</p>}
    <EventComparison key={`${left.id}:${right.id}`} left={left} right={right} onInspect={onInspect} />
  </section>;
}
