import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, GitCompareArrows } from 'lucide-react';
import { compareEvents, MAX_COMPARE_EVENTS } from '../core/compare';
import type { ComparisonScope, EventChange } from '../core/compare';
import type { Trace, TraceEvent } from '../core/types';
import type { TranslationKey } from '../i18n/core';
import { useI18n } from '../i18n/I18nContext';
import { clip, duration, number } from './format';

const PAGE_SIZE = 50;
const labelKeys: Record<EventChange, TranslationKey> = {
  unchanged: 'eventCompare.labelUnchanged',
  changed: 'eventCompare.labelChanged',
  added: 'eventCompare.labelAdded',
  removed: 'eventCompare.labelRemoved',
};
const fieldKeys: Record<string, TranslationKey> = {
  content: 'eventCompare.fieldContent',
  input: 'eventCompare.fieldInput',
  output: 'eventCompare.fieldOutput',
  status: 'eventCompare.fieldStatus',
  model: 'eventCompare.fieldModel',
  durationMs: 'eventCompare.fieldDuration',
  usage: 'eventCompare.fieldUsage',
  'meta.argsHash': 'eventCompare.fieldArgsHash',
  'meta.errorKind': 'eventCompare.fieldErrorKind',
  'meta.circuitState': 'eventCompare.fieldCircuitState',
  'meta.timeoutAttempts': 'eventCompare.fieldTimeoutAttempts',
};

interface Props {
  left: Trace;
  right: Trace;
  onInspect: (sessionId: string, eventId: string) => void;
}

export default function EventComparison({ left, right, onInspect }: Props) {
  const { t } = useI18n();
  const [scope, setScope] = useState<ComparisonScope>('all');
  const [differencesOnly, setDifferencesOnly] = useState(true);
  const [page, setPage] = useState(0);
  const comparison = useMemo(() => compareEvents(left.events, right.events, scope), [left, right, scope]);
  const rows = useMemo(() => comparison.rows.filter((row) => !differencesOnly || row.change !== 'unchanged'), [comparison, differencesOnly]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const fieldLabel = (field: string) => {
    const key = fieldKeys[field];
    return key ? t(key) : field;
  };
  const cell = (event: TraceEvent | undefined, index: number | undefined, session: Trace, side: 'A' | 'B') => event && index !== undefined
    ? <button type="button" className="compare-event-link" aria-label={t('eventCompare.inspectSession', { side, number: index + 1, name: clip(event.name, 100) })} onClick={() => onInspect(session.id, event.id)}>
      <strong>{clip(event.name, 100)}</strong><small>#{index + 1} · {event.kind} · {event.status} · {duration(event.durationMs)}</small>
    </button>
    : <span className="muted">{t('eventCompare.notAligned')}</span>;

  return <section className="event-comparison" aria-label={t('eventCompare.aria')}>
    <div className="comparison-heading"><div><span className="eyebrow">{t('eventCompare.eyebrow')}</span><h3><GitCompareArrows size={18} aria-hidden="true" />{t('eventCompare.title')}</h3></div><span className="feature-badge">V0.2</span></div>
    <p className="footnote">{t('eventCompare.footnote')}</p>
    <div className="comparison-controls"><label>{t('eventCompare.compareLabel')}<select aria-label={t('eventCompare.scopeAria')} value={scope} onChange={(event) => { setScope(event.target.value as ComparisonScope); setPage(0); }}><option value="all">{t('eventCompare.scopeAll')}</option><option value="tools">{t('eventCompare.scopeTools')}</option></select></label><label className="checkbox-label"><input type="checkbox" checked={differencesOnly} onChange={(event) => { setDifferencesOnly(event.target.checked); setPage(0); }} />{t('eventCompare.differencesOnly')}</label></div>
    {comparison.unavailable ? <p className="warning comparison-limit" role="status">{comparison.unavailable === 'size'
      ? t('eventCompare.limitSize', { max: number(MAX_COMPARE_EVENTS), left: number(comparison.leftCount), right: number(comparison.rightCount) })
      : t('eventCompare.limitBudget')} {t('eventCompare.limitSuffix')}</p>
      : <>
        <dl className="diff-summary">{(['changed', 'added', 'removed', 'unchanged'] as const).map((change) => <div key={change} className={`diff-${change}`}><dt>{t(labelKeys[change])}</dt><dd>{number(comparison.counts[change])}</dd></div>)}</dl>
        {!!rows.length && <div className="table-wrap"><table className="sequence-table"><caption>{t('eventCompare.alignedCaption')}</caption><thead><tr><th scope="col">{t('eventCompare.changeHeader')}</th><th scope="col">{t('common.sessionA')}</th><th scope="col">{t('common.sessionB')}</th><th scope="col">{t('eventCompare.changedFieldsHeader')}</th></tr></thead><tbody>{rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((row) => <tr key={row.id} data-testid="comparison-row"><th scope="row"><span className={`diff-label diff-${row.change}`}>{t(labelKeys[row.change])}</span></th><td>{cell(row.left, row.leftIndex, left, 'A')}</td><td>{cell(row.right, row.rightIndex, right, 'B')}</td><td className="changed-fields">{row.changedFields.length ? row.changedFields.map((field) => <span key={field}>{fieldLabel(field)}</span>) : row.change === 'unchanged' ? t('eventCompare.noComparedFieldsDiffer') : t('eventCompare.oneSided')}</td></tr>)}</tbody></table></div>}
        {!rows.length && <p className="comparison-empty">{differencesOnly && comparison.rows.length ? t('eventCompare.emptyDifferences') : t('eventCompare.emptyScope')}</p>}
        <div className="pagination"><span role="status">{t('eventCompare.pageStatus', { count: number(rows.length), page: currentPage + 1, pages })}</span><div><button type="button" aria-label={t('eventCompare.prevPage')} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button><button type="button" aria-label={t('eventCompare.nextPage')} disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button></div></div>
      </>}
  </section>;
}
