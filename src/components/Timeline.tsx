import { useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, Bot, Check, ChevronLeft, ChevronRight, Clock3, Search, Settings2, Terminal, User, X } from 'lucide-react';
import type { EventKind, EventStatus, Trace, TraceEvent } from '../core/types';
import { filterEvents } from '../core/query';
import { useI18n } from '../i18n/I18nContext';
import { clip, duration, number } from './format';

const icons = { user: User, assistant: Bot, tool: Terminal, system: Settings2 };
const PAGE_SIZE = 100;
const DETAIL_LIMIT = 50000;

interface Props {
  trace: Trace;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export default function Timeline({ trace, selectedId, onSelect }: Props) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<EventKind | 'all'>('all');
  const [status, setStatus] = useState<EventStatus | 'all'>('all');
  const [minimum, setMinimum] = useState('');
  const [order, setOrder] = useState<'recorded' | 'longest'>('recorded');
  const [page, setPage] = useState(() => Math.floor(Math.max(0, trace.events.findIndex((event) => event.id === selectedId)) / PAGE_SIZE));
  const detail = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const rowElements = useRef(new Map<string, HTMLButtonElement>());
  const filtered = useMemo(() => filterEvents(trace.events, {
    search, kind, status, minDurationMs: minimum === '' ? undefined : Number(minimum), order,
  }), [trace, search, kind, status, minimum, order]);
  const selected = trace.events.find((event) => event.id === selectedId);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const maxDuration = useMemo(() => trace.events.reduce((max, event) => Math.max(max, event.durationMs ?? 0), 1), [trace]);
  const start = useMemo(() => trace.events.reduce<number | undefined>((min, event) => event.timestamp === undefined ? min : Math.min(min ?? event.timestamp, event.timestamp), undefined), [trace]);
  const choose = (event: TraceEvent, keyboard: boolean) => {
    onSelect(event.id);
    if (keyboard || window.matchMedia('(max-width: 1000px)').matches) requestAnimationFrame(() => detail.current?.focus());
  };
  const clearFilters = () => {
    setSearch(''); setKind('all'); setStatus('all'); setMinimum(''); setOrder('recorded'); setPage(0);
    searchInput.current?.focus();
  };
  const closeDetails = () => {
    const row = selectedId ? rowElements.current.get(selectedId) : undefined;
    onSelect(null);
    (row ?? searchInput.current)?.focus();
  };
  const hasFilters = !!search || kind !== 'all' || status !== 'all' || minimum !== '' || order !== 'recorded';
  let remaining = DETAIL_LIMIT;
  let truncated = false;
  const fields = selected ? [
    [t('timeline.fieldContent'), selected.content], [t('timeline.fieldToolInput'), selected.input], [t('timeline.fieldToolOutput'), selected.output],
    [t('timeline.fieldMetadata'), JSON.stringify({ id: selected.id, parentId: selected.parentId, kind: selected.kind, status: selected.status, model: selected.model, timestamp: selected.timestamp, durationMs: selected.durationMs, usage: selected.usage, ...(selected.meta ? { meta: selected.meta } : {}) }, null, 2)],
  ].flatMap(([label, value]) => {
    if (value === undefined) return [];
    const shown = value.slice(0, remaining);
    if (value.length > remaining) truncated = true;
    remaining -= shown.length;
    return [{ label, text: shown }];
  }) : [];

  return <div className={`timeline-layout ${selected ? 'has-detail' : ''}`}>
    <section className="timeline-list" aria-label={t('timeline.aria')}>
      <div className="filterbar">
        <div className="search-field"><Search size={16} aria-hidden="true" /><label className="sr-only" htmlFor="trace-search">{t('timeline.searchLabel')}</label><input ref={searchInput} id="trace-search" type="search" placeholder={t('timeline.searchPlaceholder')} value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} /><kbd aria-hidden="true">⌕</kbd></div>
        <label className="kind-filter"><Settings2 size={14} aria-hidden="true" /><span className="sr-only">{t('timeline.kindLabel')}</span><select aria-label={t('timeline.kindLabel')} value={kind} onChange={(event) => { setKind(event.target.value as EventKind | 'all'); setPage(0); }}><option value="all">{t('timeline.kindAll')}</option><option value="tool">{t('timeline.kindTool')}</option><option value="assistant">{t('timeline.kindAssistant')}</option><option value="user">{t('timeline.kindUser')}</option><option value="system">{t('timeline.kindSystem')}</option></select></label>
      </div>
      <div className="focus-filters" aria-label={t('timeline.focusAria')}>
        <label>{t('timeline.statusLabel')}<select aria-label={t('timeline.statusAria')} value={status} onChange={(event) => { setStatus(event.target.value as EventStatus | 'all'); setPage(0); }}><option value="all">{t('timeline.statusAll')}</option><option value="error">{t('common.statusReportedError')}</option><option value="ok">{t('common.statusReportedOk')}</option><option value="unknown">{t('timeline.statusUnknown')}</option></select></label>
        <label>{t('timeline.minDuration')}<input aria-label={t('timeline.minDurationAria')} type="number" min="0" step="any" placeholder={t('timeline.minDurationPlaceholder')} value={minimum} onChange={(event) => { setMinimum(event.target.value); setPage(0); }} /></label>
        <label>{t('timeline.orderLabel')}<select aria-label={t('timeline.orderAria')} value={order} onChange={(event) => { setOrder(event.target.value as 'recorded' | 'longest'); setPage(0); }}><option value="recorded">{t('timeline.orderRecorded')}</option><option value="longest">{t('timeline.orderLongest')}</option></select></label>
        {hasFilters && <button type="button" className="reset-filters" onClick={clearFilters}>{t('timeline.resetFilters')}</button>}
        {minimum !== '' && <p className="focus-note">{t('timeline.unknownDurationNote')}</p>}
      </div>
      <div className="timeline-columns"><span>{t('timeline.columnsEvent')} / {order === 'longest' ? t('timeline.columnsLongest') : t('timeline.columnsRecorded')}</span><span>{t('timeline.columnsRelative')}</span></div>
      <div className="event-rows">
        {filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((event) => {
          const Icon = icons[event.kind];
          return <button type="button" key={event.id} ref={(element) => { if (element) rowElements.current.set(event.id, element); else rowElements.current.delete(event.id); }} data-testid="event-row" data-event-id={event.id} aria-pressed={selectedId === event.id} className={`event-row kind-${event.kind} ${selectedId === event.id ? 'selected' : ''} ${event.status === 'error' ? 'event-error' : ''}`} onClick={(click) => choose(event, click.detail === 0)}>
            <span className={`event-icon ${event.kind}`}><Icon size={16} aria-hidden="true" /></span>
            <span className="event-copy"><span className="event-title">{clip(event.name, 100)} <span className={`event-label ${event.kind}`}>{event.kind}</span>{event.status === 'error' && <span className="error-label">{t('timeline.errorBadge')}</span>}</span><span className="event-snippet">{clip(event.content || event.input || event.output || t('timeline.noContent'), 120)}</span></span>
            <span className="event-timing"><span>{event.timestamp !== undefined && start !== undefined ? `+${duration(event.timestamp - start)}` : '—'}</span><span className="duration-track" aria-hidden="true">{event.durationMs !== undefined && <span style={{ width: `${Math.max(2, event.durationMs / maxDuration * 100)}%` }} />}</span><span className="duration-value">{duration(event.durationMs)}</span></span>
            <ChevronRight className="row-chevron" size={14} aria-hidden="true" />
          </button>;
        })}
        {!filtered.length && <div className="empty-inline"><Search size={24} aria-hidden="true" /><h3>{t('common.noMatchingEvents')}</h3><p>{t('timeline.noMatchingBody')}</p><button type="button" onClick={clearFilters}>{t('common.clearFilters')}</button></div>}
      </div>
      <div className="pagination"><span role="status">{t('timeline.pageStatus', { count: number(filtered.length), page: currentPage + 1, pages })}</span><div><button type="button" aria-label={t('timeline.prevPage')} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button><button type="button" aria-label={t('timeline.nextPage')} disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button></div></div>
    </section>
    <aside className="event-detail" aria-label={t('timeline.detailsAria')} tabIndex={-1} ref={detail} onKeyDown={(event) => { if (event.key === 'Escape' && selected) { event.preventDefault(); closeDetails(); } }}>
      <div className="detail-top"><span><ArrowDownLeft size={15} aria-hidden="true" /> {t('timeline.inspector')}</span>{selected && <button type="button" className="icon-button" aria-label={t('timeline.closeDetails')} onClick={closeDetails}><X size={16} /></button>}</div>
      {selected ? <>
        <div className="detail-heading"><span className={`event-label ${selected.kind}`}>{selected.kind}</span><h3>{clip(selected.name, 200)}</h3><div className="detail-status"><span className={selected.status === 'error' ? 'text-error' : ''}>{selected.status === 'ok' ? <Check size={13} aria-hidden="true" /> : null}{selected.status === 'unknown' ? t('timeline.detailStatusUnknown') : selected.status === 'error' ? t('common.statusReportedError') : t('common.statusReportedOk')}</span><span><Clock3 size={13} aria-hidden="true" /> {duration(selected.durationMs)}</span></div></div>
        {truncated && <p className="warning detail-warning" role="status">{t('timeline.truncated')}</p>}
        <div className="detail-fields">{fields.map((field) => <section key={field.label}><h4>{field.label}</h4><pre tabIndex={0}>{field.text || (truncated ? t('timeline.omitted') : t('timeline.empty'))}</pre></section>)}</div>
      </> : <div className="inspector-empty"><Terminal size={28} aria-hidden="true" /><h3>{t('timeline.inspectorEmptyTitle')}</h3><p>{t('timeline.inspectorEmptyBody')}</p><span>{t('timeline.inspectorEmptyNote')}</span></div>}
    </aside>
  </div>;
}
