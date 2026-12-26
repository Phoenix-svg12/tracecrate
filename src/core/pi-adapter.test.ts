import { describe, expect, it } from 'vitest';
import { getFindings } from './analysis';
import { compareEvents } from './compare';
import { exportTraceJson, redactTrace } from './export';
import { parseTrace } from './import';
import { getAdapters } from './registry';
import piFixture from '../../examples/pi.jsonl?raw';
import piRealSmokeFixture from '../../examples/pi-real-smoke.jsonl?raw';

const REAL_P3B_TRACE = 'E:\\Phoenix\\AgentProject\\pi\\artifacts\\raw\\p3b\\smoke-p3b.raw-trace.jsonl';

interface NodeFs {
  existsSync: (path: string) => boolean;
  readFileSync: (path: string, encoding: 'utf8') => string;
}

/** Read-only optional file load; avoids requiring Node types in the app tsconfig. */
async function loadRealTrace(path: string): Promise<string | undefined> {
  if (!('process' in globalThis)) return undefined;
  const moduleName = ['node', 'fs'].join(':');
  const fs = await import(/* @vite-ignore */ moduleName) as unknown as NodeFs;
  return fs.existsSync(path) ? fs.readFileSync(path, 'utf8') : undefined;
}

const record = (overrides: Record<string, unknown> = {}) => ({
  seq: 1,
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
    expect(trace.events[0].id).toBe('run-demo-001:1');
    expect(trace.events[4].id).toBe('run-demo-001:5');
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
    expect(event.id).toBe('run-001:1');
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

  it('derives stable event ids from runId and seq without requiring eventId', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 7, toolCallId: 'call-7', argsSummary: 'first line, seq 7' }),
      record({ seq: 2, toolCallId: 'call-2', argsSummary: 'second line, seq 2' }),
    ));
    expect(trace.events.map((event) => event.id)).toEqual(['run-001:7', 'run-001:2']);
  });

  it('omits durationMs when null but preserves a recorded zero', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, toolCallId: 'call-1', durationMs: null }),
      record({ seq: 2, toolCallId: 'call-2', durationMs: 0 }),
    ));
    expect(trace.events[0]).not.toHaveProperty('durationMs');
    expect(trace.events[1]).toHaveProperty('durationMs', 0);
  });

  it('maps terminal statuses and keeps blocked/circuit_open out of tool events', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, toolCallId: 'call-1', status: 'ok' }),
      record({ seq: 2, toolCallId: 'call-2', status: 'error', errorKind: 'auth' }),
      record({ seq: 3, toolCallId: 'call-3', status: 'timeout', errorKind: 'timeout', timeoutAttempts: 1 }),
      record({ seq: 4, toolCallId: 'call-4', toolName: 'bash', status: 'blocked', errorKind: 'contract' }),
      record({ seq: 5, toolCallId: 'call-5', status: 'circuit_open', errorKind: 'none' }),
    ));
    expect(trace.events.map(({ id, kind, status }) => ({ id, kind, status }))).toEqual([
      { id: 'run-001:1', kind: 'tool', status: 'ok' },
      { id: 'run-001:2', kind: 'tool', status: 'error' },
      { id: 'run-001:3', kind: 'tool', status: 'error' },
      { id: 'run-001:4', kind: 'system', status: 'unknown' },
      { id: 'run-001:5', kind: 'system', status: 'unknown' },
    ]);
    expect(trace.events[3].content).toContain('P1 blocked: bash');
    expect(trace.events[4].content).toContain('Local circuit open: log_parse');
    expect(trace.events[2].meta?.errorKind).toBe('timeout');
    expect(trace.events[2].meta?.timeoutAttempts).toBe(1);
  });

  it('writes readable content for error and timeout events', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, toolCallId: 'call-1', status: 'ok', errorKind: 'none' }),
      record({ seq: 2, toolCallId: 'call-2', status: 'error', errorKind: 'conn_refused', circuitState: 'half_open', timeoutAttempts: 0 }),
      record({ seq: 3, toolCallId: 'call-3', status: 'timeout', errorKind: 'timeout', circuitState: 'open', timeoutAttempts: 2 }),
      record({ seq: 4, toolCallId: 'call-4', toolName: 'bash', status: 'blocked', errorKind: 'contract', circuitState: 'open' }),
      record({ seq: 5, toolCallId: 'call-5', status: 'circuit_open', errorKind: 'none', circuitState: 'open' }),
    ));
    expect(trace.events[0].content).toBe('');
    expect(trace.events[1].content).toBe('log_parse failed: errorKind=conn_refused, circuitState=half_open, timeoutAttempts=0');
    expect(trace.events[2].content).toBe('timeout: log_parse (errorKind=timeout, circuitState=open, timeoutAttempts=2)');
    expect(trace.events[2].content).toContain('timeout');
    expect(trace.events[3].content).toContain('P1 blocked: bash');
    expect(trace.events[3].content).toContain('circuitState=open');
    expect(trace.events[4].content).toContain('Local circuit open: log_parse');
    expect(trace.events[4].content).toContain('circuitState=open');
  });

  it('skips a repeated toolCallId so each call has one terminal record', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, toolCallId: 'call-1' }),
      record({ seq: 2, toolCallId: 'call-1', argsSummary: 'retry with same call id' }),
      record({ seq: 3, toolCallId: 'call-3' }),
    ));
    expect(trace.events.map((event) => event.id)).toEqual(['run-001:1', 'run-001:3']);
    expect(trace.warnings).toContain('Record 2 skipped: duplicate toolCallId for tool call.');
  });

  it('warns once when a single run trace contains mixed caseId values', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, toolCallId: 'call-1', caseId: 'case-01' }),
      record({ seq: 2, toolCallId: 'call-2', caseId: 'case-02' }),
      record({ seq: 3, toolCallId: 'call-3', caseId: 'case-02' }),
      record({ seq: 4, toolCallId: 'call-4', caseId: 'case-03' }),
    ));
    expect(trace.name).toBe('case-01 / run-001');
    expect(trace.events).toHaveLength(4);
    expect(trace.warnings).toEqual(['Mixed caseId values in single run trace: expected one caseId per run.']);
  });

  it('rejects a file containing more than one runId instead of merging runs', () => {
    expect(() => parseTrace(jsonl(
      record(),
      record({ seq: 2, toolCallId: 'call-2', runId: 'run-002' }),
    ))).toThrow(/multiple runIds/i);
  });

  it('skips invalid records with one indexed warning each and preserves the event count invariant', () => {
    const trace = parseTrace(jsonl(
      record({ seq: 1, toolCallId: 'call-1', status: 'ok' }),
      record({ seq: 2, toolCallId: 'call-2', status: 'weird' }),
      record({ seq: 3, toolCallId: 'call-3', caseId: undefined }),
      record({ seq: 1, toolCallId: 'call-4', argsSummary: 'duplicate sequence' }),
      record({ seq: 5, toolCallId: 'call-5', status: 'circuit_open' }),
      record({ seq: 6, toolCallId: 'call-6', durationMs: -1 }),
    ));
    expect(trace.events.map((event) => event.id)).toEqual(['run-001:1', 'run-001:5']);
    expect(trace.events.map((event) => event.kind)).toEqual(['tool', 'system']);
    const skipped = trace.warnings.filter((warning) => warning.startsWith('Record '));
    expect(skipped).toEqual([
      'Record 2 skipped: unsupported status.',
      'Record 3 skipped: missing or invalid caseId.',
      'Record 4 skipped: duplicate runId/seq event id.',
      'Record 6 skipped: durationMs must be a non-negative number or null.',
    ]);
    expect(trace.events).toHaveLength(6 - skipped.length);
  });

  it('keeps malformed non-object JSONL lines as decode warnings', () => {
    const trace = parseTrace(jsonl(record(), null), 'pi.jsonl');
    expect(trace.events).toHaveLength(1);
    expect(trace.events[0].id).toBe('run-001:1');
    expect(trace.warnings).toContain('Skipped non-object JSONL line 2.');
  });

  it('throws when no record survives normalization', () => {
    expect(() => parseTrace(jsonl(record({ status: 'weird' })))).toThrow(/No supported events found/);
  });
});

describe('pi synthetic 15-field smoke fixture (pi-real-smoke.jsonl)', () => {
  it('parses synthetic 15-field records without eventId and omits blocked durationMs', () => {
    const trace = parseTrace(piRealSmokeFixture, 'pi-real-smoke.jsonl');
    expect(trace.id).toBe('run-smoke-001');
    expect(trace.name).toBe('case-01 / run-smoke-001');
    expect(trace.warnings).toEqual([]);
    expect(trace.events).toHaveLength(5);
    expect(trace.events.filter((event) => event.kind === 'tool')).toHaveLength(4);
    expect(trace.events.filter((event) => event.kind === 'system')).toHaveLength(1);
    expect(trace.events.map((event) => event.id)).toEqual([
      'run-smoke-001:1', 'run-smoke-001:2', 'run-smoke-001:3', 'run-smoke-001:4', 'run-smoke-001:5',
    ]);
    const blocked = trace.events[4];
    expect(blocked.name).toBe('bash');
    expect(blocked.kind).toBe('system');
    expect(blocked.status).toBe('unknown');
    expect(blocked).not.toHaveProperty('durationMs');
    expect(blocked.meta).toEqual({
      runId: 'run-smoke-001',
      caseId: 'case-01',
      seq: 5,
      argsHash: 'hash-smoke-bash-a',
      errorKind: 'none',
      circuitState: 'closed',
      timeoutAttempts: 0,
    });
    expect(getFindings(trace)).toEqual([]);
  });
});

const realTraceText = await loadRealTrace(REAL_P3B_TRACE);
if (realTraceText === undefined) console.info(`[real-pi-smoke] skipped: ${REAL_P3B_TRACE} not present`);
describe.skipIf(realTraceText === undefined)('optional local P3B smoke trace (read-only, external file, not the synthetic example)', () => {
  it('parses the real 15-field trace and evaluates findings without skipped records', () => {
    if (realTraceText === undefined) throw new Error('Real P3B trace was not readable.');
    const trace = parseTrace(realTraceText, 'smoke-p3b.raw-trace.jsonl');
    expect(trace.events).toHaveLength(5);
    expect(trace.events.filter((event) => event.kind === 'tool')).toHaveLength(4);
    expect(trace.events.filter((event) => event.kind === 'system')).toHaveLength(1);
    expect(trace.events[0].id).toBe(`${trace.id}:1`);
    const blocked = trace.events[4];
    expect(blocked.name).toBe('bash');
    expect(blocked.kind).toBe('system');
    expect(blocked).not.toHaveProperty('durationMs');
    expect(blocked.meta?.errorKind).toBe('none');
    expect(blocked.meta?.circuitState).toBe('closed');
    expect(typeof blocked.meta?.argsHash).toBe('string');
    expect(blocked.meta?.seq).toBe(5);
    expect(trace.warnings).toEqual([]);
    const findings = getFindings(trace);
    expect(Array.isArray(findings)).toBe(true);
    console.info(`[real-pi-smoke] findings=${findings.length}: ${findings.map((finding) => finding.title).join(' | ') || '(none)'}`);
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
