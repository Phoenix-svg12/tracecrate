import { describe, expect, it } from 'vitest';
import { compareEvents } from './compare';
import { exportTraceJson, redactTrace } from './export';
import { parseTrace } from './import';
import { getAdapters } from './registry';
import piFixture from '../../examples/pi.jsonl?raw';

const record = (overrides: Record<string, unknown> = {}) => ({
  seq: 1,
  eventId: 'evt-1',
  runId: 'run-001',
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
  evidenceRefs: [{ kind: 'log', ref: 'line:1-200' }],
  ...overrides,
});
const jsonl = (...records: unknown[]) => records.map((item) => JSON.stringify(item)).join('\n');

describe('pi adapter normalization', () => {
  it('auto-discovers the pi adapter and parses the synthetic fixture', () => {
    expect(getAdapters().map((adapter) => adapter.id)).toContain('pi');
    const trace = parseTrace(piFixture, 'pi.jsonl');
    expect(trace.schemaVersion).toBe(1);
    expect(trace.source).toBe('pi');
    expect(trace.id).toBe('run-demo-001');
    expect(trace.runId).toBe('run-demo-001');
    expect(trace.name).toBe('case-01 / run-demo-001');
    expect(trace.events).toHaveLength(9);
    expect(trace.events.filter((event) => event.kind === 'tool')).toHaveLength(7);
    expect(trace.events.filter((event) => event.kind === 'system')).toHaveLength(2);
  });

  it('lands every mapped field at its documented native path', () => {
    const trace = parseTrace(jsonl(record()), 'run-demo.jsonl');
    expect(trace.id).toBe('run-001');
    expect(trace.runId).toBe('run-001');
    expect(trace.name).toBe('case-01 / run-001');
    expect(trace.source).toBe('pi');
    const [event] = trace.events;
    expect(event.id).toBe('evt-1');
    expect(event.kind).toBe('tool');
    expect(event.name).toBe('log_parse');
    expect(event.content).toBe('');
    expect(event.input).toBe('parse app.log lines 1-200');
    expect(event.timestamp).toBe(1_700_000_000_000);
    expect(event.durationMs).toBe(120);
    expect(event.status).toBe('ok');
    expect(event.meta).toEqual({
      runId: 'run-001',
      caseId: 'case-01',
      seq: 1,
      argsHash: 'hash-a',
      errorKind: 'none',
      circuitState: 'closed',
      timeoutAttempts: 0,
    });
  });

  it('omits durationMs when null but preserves a recorded zero', () => {
    const trace = parseTrace(jsonl(
      record({ eventId: 'evt-null', seq: 1, durationMs: null }),
      record({ eventId: 'evt-zero', seq: 2, durationMs: 0 }),
    ));
    expect(trace.events[0]).not.toHaveProperty('durationMs');
    expect(trace.events[1]).toHaveProperty('durationMs', 0);
  });

  it('maps terminal statuses and keeps blocked/circuit_open out of tool events', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, eventId: 'ok', status: 'ok' }),
      record({ seq: 2, eventId: 'error', status: 'error', errorKind: 'auth' }),
      record({ seq: 3, eventId: 'timeout', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1 }),
      record({ seq: 4, eventId: 'blocked', toolName: 'bash', status: 'blocked', errorKind: 'contract' }),
      record({ seq: 5, eventId: 'open', status: 'circuit_open', errorKind: 'none' }),
    ));
    expect(trace.events.map(({ id, kind, status }) => ({ id, kind, status }))).toEqual([
      { id: 'ok', kind: 'tool', status: 'ok' },
      { id: 'error', kind: 'tool', status: 'error' },
      { id: 'timeout', kind: 'tool', status: 'error' },
      { id: 'blocked', kind: 'system', status: 'unknown' },
      { id: 'open', kind: 'system', status: 'unknown' },
    ]);
    expect(trace.events[3].content).toContain('P1 blocked: bash');
    expect(trace.events[4].content).toContain('Local circuit open: log_parse');
    expect(trace.events[2].meta?.errorKind).toBe('timeout');
    expect(trace.events[2].meta?.timeoutAttempts).toBe(1);
  });

  it('rejects a file containing more than one runId instead of merging runs', () => {
    expect(() => parseTrace(jsonl(
      record(),
      record({ seq: 2, eventId: 'evt-2', runId: 'run-002' }),
    ))).toThrow(/multiple runIds/i);
  });

  it('skips invalid records with one indexed warning each and preserves the event count invariant', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, eventId: 'ok-1' }),
      record({ seq: 2, eventId: 'bad-status', status: 'weird' }),
      record({ seq: 3, eventId: undefined }),
      record({ seq: 4, eventId: 'ok-1' }),
      record({ seq: 5, eventId: 'open', status: 'circuit_open' }),
      record({ seq: 6, eventId: 'bad-duration', durationMs: -1 }),
    ));
    expect(trace.events.map((event) => event.id)).toEqual(['ok-1', 'open']);
    expect(trace.events.map((event) => event.kind)).toEqual(['tool', 'system']);
    const skipped = trace.warnings.filter((warning) => warning.startsWith('Record '));
    expect(skipped).toEqual([
      'Record 2 skipped: unsupported status.',
      'Record 3 skipped: missing or invalid eventId.',
      'Record 4 skipped: duplicate eventId.',
      'Record 6 skipped: durationMs must be a non-negative number or null.',
    ]);
    expect(trace.events).toHaveLength(6 - skipped.length);
  });

  it('keeps malformed non-object JSONL lines as decode warnings', () => {
    const trace = parseTrace(jsonl(record(), null), 'pi.jsonl');
    expect(trace.events).toHaveLength(1);
    expect(trace.warnings).toContain('Skipped non-object JSONL line 2.');
  });

  it('throws when no record survives normalization', () => {
    expect(() => parseTrace(jsonl(record({ status: 'weird' })))).toThrow(/No supported events found/);
  });
});

describe('pi adapter detection boundary', () => {
  const input = (records: Record<string, unknown>[]) => ({ records, warnings: [] });
  const adapter = (id: string) => getAdapters().find((item) => item.id === id)!;

  it('requires every record to expose the pi signature and rejects schemaVersion input', () => {
    expect(adapter('pi').detect(input([record()]))).toBe(true);
    expect(adapter('pi').detect(input([]))).toBe(false);
    expect(adapter('pi').detect(input([record({ seq: '1' })]))).toBe(false);
    expect(adapter('pi').detect(input([record(), { runId: 'run-001' }]))).toBe(false);
    expect(adapter('pi').detect(input([record({ schemaVersion: 1 })]))).toBe(false);
  });

  it('does not claim existing formats and is not claimed by them', () => {
    const piRecords = [record()];
    for (const id of ['claude', 'codex', 'native', 'otlp']) {
      expect(adapter(id).detect(input(piRecords))).toBe(false);
    }
    expect(adapter('claude').detect(input([{ type: 'assistant', message: { content: 'hi' } }]))).toBe(true);
    expect(adapter('pi').detect(input([{ type: 'assistant', message: { content: 'hi' } }]))).toBe(false);
  });

  it('rejects undeclared keys inside meta through the strict schema', () => {
    const native = {
      schemaVersion: 1, id: 'trace', name: 'Synthetic', source: 'synthetic', warnings: [],
      events: [{ id: 'e1', kind: 'tool', name: 'log_parse', content: '', status: 'ok', meta: { runId: 'r', extra: true } }],
    };
    expect(() => parseTrace(JSON.stringify(native))).toThrow(/Invalid trace/);
  });
});

describe('pi adapter integration compatibility', () => {
  it('works with existing Compare and both export modes', () => {
    const trace = parseTrace(piFixture, 'pi.jsonl');
    const comparison = compareEvents(trace.events, trace.events);
    expect(comparison.unavailable).toBeUndefined();
    expect(comparison.counts.unchanged).toBe(trace.events.length);

    const structure = redactTrace(trace, 'structure');
    expect(structure.events).toHaveLength(trace.events.length);
    expect(structure).not.toHaveProperty('runId');
    expect(structure.events[0]).not.toHaveProperty('meta');
    expect(parseTrace(exportTraceJson(trace, 'structure')).events).toHaveLength(trace.events.length);

    const patternJson = exportTraceJson(trace, 'patterns');
    const reimported = parseTrace(patternJson);
    expect(reimported.events).toHaveLength(trace.events.length);
    expect(reimported.events[0].meta?.argsHash).toBe('hash-log-a');
  });
});
