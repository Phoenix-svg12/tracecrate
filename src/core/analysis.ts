import type { Finding, Trace, TraceEvent, TraceStats, Usage } from './types';

export interface ToolBreakdown {
  name: string;
  calls: number;
  errors: number;
  /** Sum of known durations only; may be partial, NOT wall time (calls may overlap).
   * Absent when no valid durations were observed; recorded zero remains zero. */
  durationMs?: number;
}

/** Same-parameter repeats usually stay <=2; >=4 within a short window suggests spinning without progress. */
export const REPEATED_CALL_THRESHOLD = 4;
/** A normal call hours earlier must not combine with later calls into a "spinning" observation; cluster within 60 seconds. */
export const REPEATED_CALL_WINDOW_MS = 60_000;
/** One timeout can be transient noise; >=2 final timeouts on diagnostic HTTP tools is a signal (count threshold, not a pure ratio threshold). */
export const TIMEOUT_MIN_COUNT = 2;
const DIAGNOSTIC_HTTP_TOOLS = new Set(['log_parse', 'log_anomaly']);

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export function getStats(trace: Trace): TraceStats {
  const stats: TraceStats = {
    events: trace.events.length,
    tools: trace.events.filter((event) => event.kind === 'tool').length,
    errors: trace.events.filter((event) => event.status === 'error').length,
    models: [...new Set(trace.events.map((event) => event.model).filter(
      (model): model is string => typeof model === 'string' && model.length > 0,
    ))].sort(),
  };

  // Trace-level usage is authoritative, including an explicitly all-zero total.
  // input already includes cacheRead/cacheWrite; those are subsets, not additions.
  const usages = trace.events.flatMap((event) => event.usage ? [event.usage] : []);
  if (trace.usage) stats.usage = { ...trace.usage };
  else if (usages.length) {
    stats.usage = usages.reduce<Usage>((sum, usage) => ({
      input: sum.input + usage.input,
      output: sum.output + usage.output,
      cacheRead: sum.cacheRead + usage.cacheRead,
      cacheWrite: sum.cacheWrite + usage.cacheWrite,
    }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  }

  // Only real timestamps establish a timeline. A duration can supply an end
  // for a timestamped event, but unanchored durations are never summed.
  const timed = trace.events.filter((event) => isNumber(event.timestamp));
  if (timed.length > 1 || timed.some((event) =>
    isNumber(event.durationMs) && event.durationMs >= 0)) {
    let first = Infinity;
    let last = -Infinity;
    for (const event of timed) {
      const start = event.timestamp!;
      const duration = isNumber(event.durationMs) && event.durationMs >= 0
        ? event.durationMs : 0;
      first = Math.min(first, start);
      last = Math.max(last, start + duration);
    }
    stats.durationMs = last - first;
  }
  return stats;
}

export function getToolBreakdown(trace: Trace): ToolBreakdown[] {
  const groups = new Map<string, ToolBreakdown>();
  for (const event of trace.events) {
    if (event.kind !== 'tool') continue;
    const group = groups.get(event.name) ?? {
      name: event.name, calls: 0, errors: 0,
    };
    group.calls += 1;
    group.errors += Number(event.status === 'error');
    if (isNumber(event.durationMs) && event.durationMs >= 0) {
      group.durationMs = (group.durationMs ?? 0) + event.durationMs;
    }
    groups.set(event.name, group);
  }
  return [...groups.values()].sort((a, b) =>
    b.calls - a.calls || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export type FindingLocale = 'en' | 'zh';

export function getFindings(trace: Trace, locale: FindingLocale = 'en'): Finding[] {
  const zh = locale === 'zh';
  const findings: Finding[] = [];
  const identical = new Map<string, string[]>();
  for (const [index, event] of trace.events.entries()) {
    if (event.kind === 'tool') {
      // Missing input is not evidence that the inputs were identical.
      if (typeof event.input === 'string') {
        const key = JSON.stringify([event.name, event.input]);
        const ids = identical.get(key) ?? [];
        ids.push(event.id);
        identical.set(key, ids);
      }
      // Upstream rule kept as-is: every error event (including pi timeouts) still gets this observation.
      if (event.status === 'error') findings.push({
        id: `tool-error-${index + 1}`, severity: 'warning',
        title: zh ? '工具报告了错误' : 'Tool reported an error',
        description: zh
          ? `${event.name} 的状态为错误。此观测不指向具体原因。`
          : `${event.name} has an error status. This observation does not identify a cause.`,
        eventIds: [event.id],
      });
      if (isNumber(event.durationMs) && event.durationMs >= 10_000) findings.push({
        id: `tool-duration-${index + 1}`, severity: 'warning',
        title: zh ? '工具耗时较长' : 'Long tool duration',
        description: zh
          ? `${event.name} 的已记录耗时为 ${event.durationMs} ms（至少 10,000 ms）。`
          : `${event.name} has a recorded duration of ${event.durationMs} ms (at least 10,000 ms).`,
        eventIds: [event.id],
      });
    }
    const output = event.output ?? (
      event.kind === 'tool' || event.kind === 'assistant' ? event.content : ''
    );
    if (output.length >= 12_000) findings.push({
      id: `large-output-${index + 1}`, severity: 'warning',
      title: zh ? '记录了较大的输出' : 'Large recorded output',
      description: zh
        ? `已记录的输出包含 ${output.length} 个字符（至少 12,000）。`
        : `Recorded output contains ${output.length} characters (at least 12,000).`,
      eventIds: [event.id],
    });
  }
  for (const ids of identical.values()) {
    if (ids.length < 3) continue;
    findings.push({
      id: `identical-input-${findings.length + 1}`, severity: 'warning',
      title: zh ? '观测到相同的工具调用' : 'Identical tool calls observed',
      description: zh
        ? `${ids.length} 次调用使用了完全相同的工具名与输入文本。此观测不能确定重试、意图或根因。`
        : `${ids.length} calls have exactly the same tool name and input text. This does not establish retries, intent, or a root cause.`,
      eventIds: [...ids],
    });
  }

  // pi diagnostic rule: repeated same-parameter calls within one run.
  // Missing argsHash is not evidence of identical parameters, so those events
  // are excluded instead of being grouped under an anonymous key.
  // blocked / circuit_open map to kind='system' in the pi adapter and are
  // intentionally excluded from this tool-spinning rule so rejected commands are
  // not counted as tool execution loops; they stay visible via "P1 blocked" /
  // "Local circuit open" content and UI search.
  const toolEvents = trace.events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.kind === 'tool'
      && typeof event.meta?.argsHash === 'string' && event.meta.argsHash.length > 0);
  const bySeq = (a: { event: TraceEvent; index: number }, b: { event: TraceEvent; index: number }) => {
    const aSeqValue = a.event.meta?.seq;
    const bSeqValue = b.event.meta?.seq;
    const aSeq = isNumber(aSeqValue) ? aSeqValue : a.index;
    const bSeq = isNumber(bSeqValue) ? bSeqValue : b.index;
    return aSeq - bSeq || a.index - b.index;
  };
  const byTime = (a: { event: TraceEvent; index: number }, b: { event: TraceEvent; index: number }) => {
    const aTime = a.event.timestamp;
    const bTime = b.event.timestamp;
    if (isNumber(aTime) && isNumber(bTime) && aTime !== bTime) return aTime - bTime;
    return bySeq(a, b);
  };
  const repeated = new Map<string, { event: TraceEvent; index: number }[]>();
  for (const item of toolEvents) {
    const key = `${item.event.name}::${item.event.meta!.argsHash!}`;
    const group = repeated.get(key) ?? [];
    group.push(item);
    repeated.set(key, group);
  }
  for (const group of repeated.values()) {
    if (group.length < REPEATED_CALL_THRESHOLD) continue;
    const timed = group.every(({ event }) => isNumber(event.timestamp));
    const ordered = [...group].sort(timed ? byTime : bySeq);
    let covered = new Set<number>();
    let peakCount = 0;
    if (timed) {
      // Sliding window: find every 60s window with >= threshold calls and merge covered events.
      let left = 0;
      for (let right = 0; right < ordered.length; right++) {
        while (ordered[right].event.timestamp! - ordered[left].event.timestamp! > REPEATED_CALL_WINDOW_MS) left++;
        const count = right - left + 1;
        if (count >= REPEATED_CALL_THRESHOLD) {
          peakCount = Math.max(peakCount, count);
          for (let i = left; i <= right; i++) covered.add(i);
        }
      }
    } else {
      // Missing timestamps fall back to seq/recorded order (no wall-clock window available).
      peakCount = ordered.length;
      covered = new Set(ordered.map((_, i) => i));
    }
    if (!covered.size) continue;
    const events = ordered.filter((_, i) => covered.has(i)).map(({ event }) => event);
    findings.push({
      id: `repeated-call-${findings.length + 1}`, severity: 'warning',
      title: zh ? '观测到重复的工具调用' : 'Repeated tool calls observed',
      description: zh
        ? `在 ${REPEATED_CALL_WINDOW_MS / 1000}s 窗口内，对 ${events[0].name} 的 ${peakCount} 次调用共享相同的 argsHash（阈值 ${REPEATED_CALL_THRESHOLD}${events.length > peakCount ? `；触发窗口内共覆盖 ${events.length} 次调用` : ''}）。此观测不能确定重试、意图或根因。`
        : `${peakCount} calls to ${events[0].name} share the same argsHash within a ${REPEATED_CALL_WINDOW_MS / 1000}s window (threshold ${REPEATED_CALL_THRESHOLD}${events.length > peakCount ? `; ${events.length} occurrences across triggering windows` : ''}). This observation does not establish retries, intent, or a root cause.`,
      eventIds: events.map((event) => event.id),
    });
  }

  // pi diagnostic rule: cumulative diagnostic HTTP tool timeouts (count threshold, not a
  // pure ratio threshold; the description also reports the observed share).
  // blocked / circuit_open are mapped to kind='system' by the pi adapter and
  // therefore never enter this denominator or numerator.
  const diagnostic = trace.events.filter((event) =>
    event.kind === 'tool' && DIAGNOSTIC_HTTP_TOOLS.has(event.name));
  const timeouts = diagnostic.filter((event) => event.meta?.errorKind === 'timeout');
  if (timeouts.length >= TIMEOUT_MIN_COUNT) {
    const total = diagnostic.length;
    const rate = total > 0 ? (timeouts.length / total) * 100 : 0;
    findings.push({
      id: `diagnostic-timeout-${findings.length + 1}`, severity: 'warning',
      title: zh ? '观测到诊断 HTTP 工具超时' : 'Diagnostic HTTP tool timeouts observed',
      description: zh
        ? `${total} 次诊断 HTTP 工具调用中有 ${timeouts.length} 次以 errorKind=timeout 结束（最终超时失败率 ${rate.toFixed(1)}%；阈值 ${TIMEOUT_MIN_COUNT} 次超时）。此观测不能确定根因。`
        : `${timeouts.length} of ${total} diagnostic HTTP tool calls ended with errorKind=timeout (final timeout failure rate ${rate.toFixed(1)}%; threshold ${TIMEOUT_MIN_COUNT} timeouts). This observation does not establish a root cause.`,
      eventIds: timeouts.map((event) => event.id),
    });
  }

  // Avoid duplicate cards: when our pi repeated-call finding fully covers an upstream
  // identical-input finding (all its eventIds are a subset), drop the less specific card.
  // Match by finding id prefix so localized zh titles keep the same dedup behavior.
  // Non-pi traces never produce repeated findings, so upstream output is unchanged there.
  const repeatedEventSets = findings
    .filter((finding) => finding.id.startsWith('repeated-call-'))
    .map((finding) => new Set(finding.eventIds));
  if (!repeatedEventSets.length) return findings;
  return findings.filter((finding) => !(finding.id.startsWith('identical-input-')
    && finding.eventIds.length > 0
    && repeatedEventSets.some((ids) => finding.eventIds.every((id) => ids.has(id)))));
}
