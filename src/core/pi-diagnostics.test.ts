import { describe, expect, it } from 'vitest';
import { getFindings } from './analysis';
import { parseTrace } from './import';
import piFixture from '../../examples/pi.jsonl?raw';
import piRepeatProbe from '../../examples/pi-repeat-probe.jsonl?raw';
import piTimeoutProbe from '../../examples/pi-timeout-probe.jsonl?raw';

const record = (overrides: Record<string, unknown> = {}) => ({
  seq: 1,
  runId: 'run-rules',
  caseId: 'case-01',
  sessionId: 'session-01',
  toolCallId: 'call-1',
  toolName: 'log_parse',
  argsHash: 'hash-a',
  argsSummary: 'parse app.log lines 1-200',
  startTs: 1_700_000_000_000,
  durationMs: 120,
  status: 'ok',
  errorKind: 'none',
  circuitState: 'closed',
  timeoutAttempts: 0,
  evidenceRefs: [],
  ...overrides,
});
const seqRecord = (seq: number, overrides: Record<string, unknown> = {}) =>
  record({ seq, toolCallId: `call-${seq}`, ...overrides });
const jsonl = (...records: unknown[]) => records.map((item) => JSON.stringify(item)).join('\n');
const parse = (...records: unknown[]) => parseTrace(jsonl(...records), 'run-rules.jsonl');
const newFindings = (trace: ReturnType<typeof parse>, prefix: string) =>
  getFindings(trace).filter((finding) => finding.id.startsWith(prefix));

describe('pi repeated-call diagnostic rule', () => {
  const t = 1_700_000_000_000;

  it('does not trigger below the threshold', () => {
    const trace = parse(
      seqRecord(1, { argsHash: 'same', argsSummary: 'summary-a' }),
      seqRecord(2, { argsHash: 'same', argsSummary: 'summary-b' }),
      seqRecord(3, { argsHash: 'same', argsSummary: 'summary-c' }),
    );
    expect(getFindings(trace)).toEqual([]);
  });

  it('triggers exactly one warning at the threshold and orders eventIds by seq', () => {
    const trace = parse(
      seqRecord(4, { argsHash: 'same', argsSummary: 'summary-d' }),
      seqRecord(1, { argsHash: 'same', argsSummary: 'summary-a' }),
      seqRecord(3, { argsHash: 'same', argsSummary: 'summary-c' }),
      seqRecord(2, { argsHash: 'same', argsSummary: 'summary-b' }),
    );
    const findings = getFindings(trace);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].title).toBe('Repeated tool calls observed');
    expect(findings[0].description).toContain('4 calls to log_parse');
    expect(findings[0].description).toContain('within a 60s window');
    expect(findings[0].description).toContain('This observation does not establish retries, intent, or a root cause.');
    expect(findings[0].eventIds).toEqual(['run-rules:1', 'run-rules:2', 'run-rules:3', 'run-rules:4']);
  });

  it('keeps different argsHash groups separate', () => {
    const trace = parse(
      seqRecord(1, { argsHash: 'hash-a', argsSummary: 'a1' }),
      seqRecord(2, { argsHash: 'hash-a', argsSummary: 'a2' }),
      seqRecord(3, { argsHash: 'hash-a', argsSummary: 'a3' }),
      seqRecord(4, { argsHash: 'hash-a', argsSummary: 'a4' }),
      seqRecord(5, { argsHash: 'hash-b', argsSummary: 'b1' }),
      seqRecord(6, { argsHash: 'hash-b', argsSummary: 'b2' }),
      seqRecord(7, { argsHash: 'hash-b', argsSummary: 'b3' }),
    );
    const findings = newFindings(trace, 'repeated-call-');
    expect(findings).toHaveLength(1);
    expect(findings[0].eventIds).toEqual(['run-rules:1', 'run-rules:2', 'run-rules:3', 'run-rules:4']);
  });

  it('does not trigger for 3 calls within the 60s window (threshold boundary)', () => {
    const trace = parse(
      seqRecord(1, { argsHash: 'same', argsSummary: 's1', startTs: t }),
      seqRecord(2, { argsHash: 'same', argsSummary: 's2', startTs: t + 10_000 }),
      seqRecord(3, { argsHash: 'same', argsSummary: 's3', startTs: t + 50_000 }),
    );
    expect(newFindings(trace, 'repeated-call-')).toEqual([]);
  });

  it('triggers when 4 calls fall within a 60s window (inclusive boundary)', () => {
    const trace = parse(
      seqRecord(1, { argsHash: 'same', argsSummary: 's1', startTs: t }),
      seqRecord(2, { argsHash: 'same', argsSummary: 's2', startTs: t + 20_000 }),
      seqRecord(3, { argsHash: 'same', argsSummary: 's3', startTs: t + 40_000 }),
      seqRecord(4, { argsHash: 'same', argsSummary: 's4', startTs: t + 60_000 }),
    );
    const findings = newFindings(trace, 'repeated-call-');
    expect(findings).toHaveLength(1);
    expect(findings[0].eventIds).toEqual(['run-rules:1', 'run-rules:2', 'run-rules:3', 'run-rules:4']);
    expect(findings[0].description).toContain('within a 60s window');
  });

  it('does not trigger when 4 same-parameter calls are hours apart with other work between', () => {
    const hour = 3_600_000;
    const trace = parse(
      seqRecord(1, { argsHash: 'same', argsSummary: 'repeat-1', startTs: t }),
      seqRecord(2, { toolName: 'log_anomaly', argsHash: 'other-1', argsSummary: 'other work 1', startTs: t + 30_000 }),
      seqRecord(3, { argsHash: 'same', argsSummary: 'repeat-2', startTs: t + hour }),
      seqRecord(4, { toolName: 'log_anomaly', argsHash: 'other-2', argsSummary: 'other work 2', startTs: t + hour + 30_000 }),
      seqRecord(5, { argsHash: 'same', argsSummary: 'repeat-3', startTs: t + 2 * hour }),
      seqRecord(6, { toolName: 'log_anomaly', argsHash: 'other-3', argsSummary: 'other work 3', startTs: t + 2 * hour + 30_000 }),
      seqRecord(7, { argsHash: 'same', argsSummary: 'repeat-4', startTs: t + 3 * hour }),
    );
    expect(newFindings(trace, 'repeated-call-')).toEqual([]);
  });

  it('merges overlapping triggering windows for one key into a single finding', () => {
    const trace = parse(...Array.from({ length: 6 }, (_, i) => seqRecord(i + 1, {
      argsHash: 'same', argsSummary: `same input ${i + 1}`, startTs: t + i * 10_000,
    })));
    const findings = newFindings(trace, 'repeated-call-');
    expect(findings).toHaveLength(1);
    expect(findings[0].eventIds).toEqual(['run-rules:1', 'run-rules:2', 'run-rules:3', 'run-rules:4', 'run-rules:5', 'run-rules:6']);
    expect(findings[0].description).toContain('6 calls to log_parse');
  });

  it('removes the upstream identical-input card when a repeated finding covers the same events', () => {
    const trace = parse(...Array.from({ length: 4 }, (_, i) => seqRecord(i + 1, {
      argsHash: 'same', argsSummary: '{"path":"app.log"}', startTs: t + i * 1_000,
    })));
    const findings = getFindings(trace);
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe('Repeated tool calls observed');
    expect(findings.some((finding) => finding.title === 'Identical tool calls observed')).toBe(false);
  });

  it('keeps blocked and circuit_open events out of repeated tool call statistics', () => {
    const trace = parse(
      seqRecord(1, { toolName: 'bash', argsHash: 'blocked-same', argsSummary: 'curl diagnostic endpoint', status: 'blocked', errorKind: 'contract', circuitState: 'open', durationMs: null, startTs: t }),
      seqRecord(2, { toolName: 'bash', argsHash: 'blocked-same', argsSummary: 'curl diagnostic endpoint', status: 'blocked', errorKind: 'contract', circuitState: 'open', durationMs: null, startTs: t + 100 }),
      seqRecord(3, { toolName: 'bash', argsHash: 'blocked-same', argsSummary: 'curl diagnostic endpoint', status: 'circuit_open', errorKind: 'none', circuitState: 'open', durationMs: null, startTs: t + 200 }),
      seqRecord(4, { toolName: 'bash', argsHash: 'blocked-same', argsSummary: 'curl diagnostic endpoint', status: 'blocked', errorKind: 'contract', circuitState: 'open', durationMs: null, startTs: t + 300 }),
    );
    expect(trace.events.map((event) => event.kind)).toEqual(['system', 'system', 'system', 'system']);
    expect(trace.events[0].content).toContain('P1 blocked');
    expect(newFindings(trace, 'repeated-call-')).toEqual([]);
  });
});

describe('pi diagnostic timeout count-threshold rule', () => {
  it('triggers on two final timeouts without counting P1 block, circuit_open or non-diagnostic tools', () => {
    const trace = parse(
      seqRecord(1, { toolName: 'log_parse', argsHash: 'h1', argsSummary: 't1', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      seqRecord(2, { toolName: 'log_anomaly', argsHash: 'h2', argsSummary: 't2', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 2, durationMs: null }),
      seqRecord(3, { toolName: 'log_parse', argsHash: 'h3', argsSummary: 'ok-diag', durationMs: 80 }),
      seqRecord(4, { toolName: 'bash', argsHash: 'h4', argsSummary: 'bash-timeout', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      seqRecord(5, { toolName: 'log_parse', argsHash: 'h5', argsSummary: 'blocked', status: 'blocked', errorKind: 'timeout', durationMs: null }),
      seqRecord(6, { toolName: 'log_anomaly', argsHash: 'h6', argsSummary: 'open', status: 'circuit_open', errorKind: 'timeout', durationMs: null }),
    );
    expect(trace.events.filter((event) => event.kind === 'system').map((event) => event.id)).toEqual(['run-rules:5', 'run-rules:6']);
    const findings = newFindings(trace, 'diagnostic-timeout-');
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].title).toBe('Diagnostic HTTP tool timeouts observed');
    expect(findings[0].description).toContain('2 of 3');
    expect(findings[0].description).toContain('66.7%');
    expect(findings[0].eventIds).toEqual(['run-rules:1', 'run-rules:2']);
  });

  it('does not trigger on one timeout even when blocked/circuit_open carry errorKind=timeout', () => {
    const trace = parse(
      seqRecord(1, { status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      seqRecord(2, { status: 'blocked', errorKind: 'timeout', durationMs: null }),
      seqRecord(3, { status: 'circuit_open', errorKind: 'timeout', durationMs: null }),
    );
    expect(newFindings(trace, 'diagnostic-timeout-')).toEqual([]);
  });

  it('requires at least 2 timeouts even when 1 of 1 diagnostic call timed out', () => {
    const trace = parse(
      seqRecord(1, { toolName: 'log_parse', argsHash: 'h1', argsSummary: 'only one', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
    );
    expect(newFindings(trace, 'diagnostic-timeout-')).toEqual([]);
  });

  it('triggers on 2 timeouts out of 100 diagnostic calls (count threshold, not a pure ratio threshold)', () => {
    const records = [
      seqRecord(1, { toolName: 'log_parse', argsHash: 'timeout-1', argsSummary: 'timeout 1', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      seqRecord(2, { toolName: 'log_anomaly', argsHash: 'timeout-2', argsSummary: 'timeout 2', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      ...Array.from({ length: 98 }, (_, i) => seqRecord(i + 3, {
        toolName: i % 2 ? 'log_anomaly' : 'log_parse', argsHash: `ok-${i}`, argsSummary: `ok diagnostic call ${i}`,
      })),
    ];
    const trace = parse(...records);
    const findings = newFindings(trace, 'diagnostic-timeout-');
    expect(findings).toHaveLength(1);
    expect(findings[0].description).toContain('2 of 100');
    expect(findings[0].description).toContain('2.0%');
    expect(findings[0].eventIds).toEqual(['run-rules:1', 'run-rules:2']);
  });

  it('evaluates the synthetic fixture produced through the T1 adapter', () => {
    const trace = parseTrace(piFixture, 'pi.jsonl');
    const repeated = newFindings(trace, 'repeated-call-');
    expect(repeated).toHaveLength(1);
    expect(repeated[0].eventIds).toEqual(['run-demo-001:1', 'run-demo-001:2', 'run-demo-001:3', 'run-demo-001:4']);
    expect(getFindings(trace).filter((finding) => finding.title === 'Identical tool calls observed')).toEqual([]);

    const timeouts = newFindings(trace, 'diagnostic-timeout-');
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0].eventIds).toEqual(['run-demo-001:5', 'run-demo-001:6']);
    expect(timeouts[0].description).toContain('2 of 7');
    expect(timeouts[0].description).toContain('28.6%');
  });
});

describe('checked-in real-model probe fixtures (synthetic case inputs, non-benchmark)', () => {
  it('detects repeated tool calls on examples/pi-repeat-probe.jsonl', () => {
    const trace = parseTrace(piRepeatProbe, 'pi-repeat-probe.jsonl');
    expect(trace.id).toBe('probe-repeat-a1');
    expect(trace.events).toHaveLength(5);
    expect(trace.warnings).toEqual([]);
    const findings = getFindings(trace);
    const repeated = findings.filter((finding) => finding.title === 'Repeated tool calls observed');
    expect(repeated).toHaveLength(1);
    expect(repeated[0].eventIds).toEqual([
      'probe-repeat-a1:1', 'probe-repeat-a1:2', 'probe-repeat-a1:3', 'probe-repeat-a1:4', 'probe-repeat-a1:5',
    ]);
    expect(findings.filter((finding) => finding.title === 'Identical tool calls observed')).toEqual([]);
    expect(findings.filter((finding) => finding.title === 'Diagnostic HTTP tool timeouts observed')).toEqual([]);
  });

  it('detects diagnostic tool timeouts on examples/pi-timeout-probe.jsonl', () => {
    const trace = parseTrace(piTimeoutProbe, 'pi-timeout-probe.jsonl');
    expect(trace.id).toBe('probe-timeout-a1');
    expect(trace.events).toHaveLength(3);
    expect(trace.warnings).toEqual([]);
    const findings = getFindings(trace);
    const timeouts = findings.filter((finding) => finding.title === 'Diagnostic HTTP tool timeouts observed');
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0].description).toContain('3 of 3');
    expect(timeouts[0].description).toContain('100.0%');
    expect(timeouts[0].eventIds).toEqual(['probe-timeout-a1:1', 'probe-timeout-a1:2', 'probe-timeout-a1:3']);
    expect(findings.filter((finding) => finding.title === 'Repeated tool calls observed')).toEqual([]);
    expect(trace.events.every((event) => event.content.startsWith('timeout: log_parse'))).toBe(true);
  });
});
