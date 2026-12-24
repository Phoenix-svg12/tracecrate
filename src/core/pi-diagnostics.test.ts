import { describe, expect, it } from 'vitest';
import { getFindings } from './analysis';
import { parseTrace } from './import';
import piFixture from '../../examples/pi.jsonl?raw';

const record = (overrides: Record<string, unknown> = {}) => ({
  seq: 1,
  eventId: 'evt-1',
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
const jsonl = (...records: unknown[]) => records.map((item) => JSON.stringify(item)).join('\n');
const parse = (...records: unknown[]) => parseTrace(jsonl(...records), 'run-rules.jsonl');
const newFindings = (trace: ReturnType<typeof parse>, prefix: string) =>
  getFindings(trace).filter((finding) => finding.id.startsWith(prefix));

describe('pi repeated-call diagnostic rule', () => {
  it('does not trigger below the threshold', () => {
    const trace = parse(
      record({ seq: 1, eventId: 'r1', argsHash: 'same', argsSummary: 'summary-a' }),
      record({ seq: 2, eventId: 'r2', argsHash: 'same', argsSummary: 'summary-b' }),
      record({ seq: 3, eventId: 'r3', argsHash: 'same', argsSummary: 'summary-c' }),
    );
    expect(getFindings(trace)).toEqual([]);
  });

  it('triggers exactly one warning at the threshold and orders eventIds by seq', () => {
    const trace = parse(
      record({ seq: 4, eventId: 'r4', argsHash: 'same', argsSummary: 'summary-d' }),
      record({ seq: 1, eventId: 'r1', argsHash: 'same', argsSummary: 'summary-a' }),
      record({ seq: 3, eventId: 'r3', argsHash: 'same', argsSummary: 'summary-c' }),
      record({ seq: 2, eventId: 'r2', argsHash: 'same', argsSummary: 'summary-b' }),
    );
    const findings = getFindings(trace);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].title).toBe('Repeated tool calls observed');
    expect(findings[0].description).toContain('4 calls to log_parse');
    expect(findings[0].eventIds).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('keeps different argsHash groups separate', () => {
    const trace = parse(
      record({ seq: 1, eventId: 'a1', argsHash: 'hash-a', argsSummary: 'a1' }),
      record({ seq: 2, eventId: 'a2', argsHash: 'hash-a', argsSummary: 'a2' }),
      record({ seq: 3, eventId: 'a3', argsHash: 'hash-a', argsSummary: 'a3' }),
      record({ seq: 4, eventId: 'a4', argsHash: 'hash-a', argsSummary: 'a4' }),
      record({ seq: 5, eventId: 'b1', argsHash: 'hash-b', argsSummary: 'b1' }),
      record({ seq: 6, eventId: 'b2', argsHash: 'hash-b', argsSummary: 'b2' }),
      record({ seq: 7, eventId: 'b3', argsHash: 'hash-b', argsSummary: 'b3' }),
    );
    const findings = newFindings(trace, 'repeated-call-');
    expect(findings).toHaveLength(1);
    expect(findings[0].eventIds).toEqual(['a1', 'a2', 'a3', 'a4']);
  });
});

describe('pi final timeout failure-rate diagnostic rule', () => {
  it('triggers on two final timeouts without counting P1 block, circuit_open or non-diagnostic tools', () => {
    const trace = parse(
      record({ seq: 1, eventId: 'to-1', toolName: 'log_parse', argsHash: 'h1', argsSummary: 't1', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      record({ seq: 2, eventId: 'to-2', toolName: 'log_anomaly', argsHash: 'h2', argsSummary: 't2', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 2, durationMs: null }),
      record({ seq: 3, eventId: 'ok-diag', toolName: 'log_parse', argsHash: 'h3', argsSummary: 'ok-diag', durationMs: 80 }),
      record({ seq: 4, eventId: 'bash-timeout', toolName: 'bash', argsHash: 'h4', argsSummary: 'bash-timeout', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      record({ seq: 5, eventId: 'blocked-p1', toolName: 'log_parse', argsHash: 'h5', argsSummary: 'blocked', status: 'blocked', errorKind: 'timeout', durationMs: null }),
      record({ seq: 6, eventId: 'circuit-open', toolName: 'log_anomaly', argsHash: 'h6', argsSummary: 'open', status: 'circuit_open', errorKind: 'timeout', durationMs: null }),
    );
    expect(trace.events.filter((event) => event.kind === 'system').map((event) => event.id)).toEqual(['blocked-p1', 'circuit-open']);
    const findings = newFindings(trace, 'diagnostic-timeout-');
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].title).toBe('Diagnostic HTTP tool timeouts observed');
    expect(findings[0].description).toContain('2 of 3');
    expect(findings[0].description).toContain('66.7%');
    expect(findings[0].eventIds).toEqual(['to-1', 'to-2']);
  });

  it('does not trigger on one timeout even when blocked/circuit_open carry errorKind=timeout', () => {
    const trace = parse(
      record({ seq: 1, eventId: 'to-1', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1, durationMs: null }),
      record({ seq: 2, eventId: 'blocked', status: 'blocked', errorKind: 'timeout', durationMs: null }),
      record({ seq: 3, eventId: 'open', status: 'circuit_open', errorKind: 'timeout', durationMs: null }),
    );
    expect(newFindings(trace, 'diagnostic-timeout-')).toEqual([]);
  });

  it('evaluates the synthetic fixture produced through the T1 adapter', () => {
    const trace = parseTrace(piFixture, 'pi.jsonl');
    const repeated = newFindings(trace, 'repeated-call-');
    expect(repeated).toHaveLength(1);
    expect(repeated[0].eventIds).toEqual(['pi-evt-1', 'pi-evt-2', 'pi-evt-3', 'pi-evt-4']);

    const timeouts = newFindings(trace, 'diagnostic-timeout-');
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0].eventIds).toEqual(['pi-evt-5', 'pi-evt-6']);
    expect(timeouts[0].description).toContain('2 of 7');
    expect(timeouts[0].description).toContain('28.6%');
  });
});
