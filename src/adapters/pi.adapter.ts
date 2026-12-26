import { number, TraceBuilder } from '../core/helpers';
import { registerAdapter } from '../core/registry';
import type { Adapter, EventKind, EventMeta, EventStatus } from '../core/types';

const PI_STATUSES = new Set(['ok', 'error', 'blocked', 'timeout', 'circuit_open']);
const PI_ERROR_KINDS = new Set(['conn_refused', 'timeout', 'invalid_json', 'contract', 'auth', 'param', 'none']);
const PI_CIRCUIT_STATES = new Set(['closed', 'half_open', 'open']);
const MAX_IDENTIFIER = 512;
const MAX_NAME = 1024;
const MAX_CONTENT = 2 * 1024 * 1024;

function boundedString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
}

function finiteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

const adapter: Adapter = {
  id: 'pi',
  label: 'pi incident-triage tool terminal event JSONL',
  detect: ({ records }) => records.length > 0
    && !records.some((item) => Object.hasOwn(item, 'schemaVersion'))
    && records.every((item) =>
      typeof item.runId === 'string'
      && typeof item.seq === 'number'
      && typeof item.toolCallId === 'string'
      && typeof item.toolName === 'string'),
  parse: ({ records, warnings }, filename) => {
    const runIds = new Set<string>();
    for (const raw of records) {
      const runId = boundedString(raw.runId, MAX_IDENTIFIER);
      if (runId) runIds.add(runId);
    }
    if (runIds.size > 1) throw new Error('pi import contains records from multiple runIds. Export one run per file.');
    const traceRunId = [...runIds][0];

    const builder = new TraceBuilder('pi', filename, warnings);
    const seen = new Set<string>();
    const seenToolCallIds = new Set<string>();
    const seenCaseIds = new Set<string>();
    let caseId: string | undefined;

    records.forEach((raw, index) => {
      const skip = (reason: string) => builder.warn(`Record ${index + 1} skipped: ${reason}.`);

      const durationMs = raw.durationMs;
      if (durationMs !== null && !finiteNonNegative(durationMs)) {
        skip('durationMs must be a non-negative number or null');
        return;
      }
      const seq = raw.seq;
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1) {
        skip('seq must be a positive integer');
        return;
      }
      const argsSummary = raw.argsSummary;
      if (typeof argsSummary !== 'string' || argsSummary.length > MAX_CONTENT) {
        skip('argsSummary must be a string');
        return;
      }
      if (!Array.isArray(raw.evidenceRefs)) {
        skip('evidenceRefs must be an array');
        return;
      }

      const runId = boundedString(raw.runId, MAX_IDENTIFIER);
      if (!runId) {
        skip('missing or invalid runId');
        return;
      }
      const recordCaseId = boundedString(raw.caseId, MAX_IDENTIFIER);
      if (!recordCaseId) {
        skip('missing or invalid caseId');
        return;
      }
      if (!boundedString(raw.sessionId, MAX_IDENTIFIER)) {
        skip('missing or invalid sessionId');
        return;
      }
      const toolCallId = boundedString(raw.toolCallId, MAX_IDENTIFIER);
      if (!toolCallId) {
        skip('missing or invalid toolCallId');
        return;
      }
      const toolName = boundedString(raw.toolName, MAX_NAME);
      if (!toolName) {
        skip('missing or invalid toolName');
        return;
      }
      const argsHash = boundedString(raw.argsHash, MAX_IDENTIFIER);
      if (!argsHash) {
        skip('missing or invalid argsHash');
        return;
      }
      const startTs = number(raw.startTs);
      if (startTs === undefined) {
        skip('missing or invalid startTs');
        return;
      }
      const status = boundedString(raw.status, MAX_IDENTIFIER);
      if (!status || !PI_STATUSES.has(status)) {
        skip('unsupported status');
        return;
      }
      const errorKind = boundedString(raw.errorKind, MAX_IDENTIFIER);
      if (!errorKind || !PI_ERROR_KINDS.has(errorKind)) {
        skip('unsupported errorKind');
        return;
      }
      const circuitState = boundedString(raw.circuitState, MAX_IDENTIFIER);
      if (!circuitState || !PI_CIRCUIT_STATES.has(circuitState)) {
        skip('unsupported circuitState');
        return;
      }
      const timeoutAttempts = number(raw.timeoutAttempts);
      if (timeoutAttempts === undefined) {
        skip('missing or invalid timeoutAttempts');
        return;
      }

      const id = `${runId}:${seq}`;
      if (seen.has(id)) {
        skip('duplicate runId/seq event id');
        return;
      }
      seen.add(id);
      if (seenToolCallIds.has(toolCallId)) {
        skip('duplicate toolCallId for tool call');
        return;
      }
      seenToolCallIds.add(toolCallId);

      if (!seenCaseIds.has(recordCaseId)) {
        seenCaseIds.add(recordCaseId);
        if (seenCaseIds.size > 1) {
          builder.warn('Mixed caseId values in single run trace: expected one caseId per run.');
        }
      }
      if (!caseId) caseId = recordCaseId;

      let kind: EventKind = 'tool';
      let nativeStatus: EventStatus = status === 'ok' ? 'ok' : 'error';
      let content = '';
      if (status === 'blocked' || status === 'circuit_open') {
        kind = 'system';
        nativeStatus = 'unknown';
        const prefix = status === 'blocked' ? 'P1 blocked' : 'Local circuit open';
        content = `${prefix}: ${toolName}${argsSummary ? ` - ${argsSummary}` : ''} (circuitState=${circuitState})`;
      } else if (status === 'timeout') {
        content = `timeout: ${toolName} (errorKind=${errorKind}, circuitState=${circuitState}, timeoutAttempts=${timeoutAttempts})`;
      } else if (status === 'error' || errorKind !== 'none') {
        content = `${toolName} failed: errorKind=${errorKind}, circuitState=${circuitState}, timeoutAttempts=${timeoutAttempts}`;
      }

      const meta: EventMeta = {
        runId,
        caseId: recordCaseId,
        seq,
        argsHash,
        errorKind,
        circuitState,
        timeoutAttempts,
      };

      builder.add({
        id,
        kind,
        name: toolName,
        content,
        input: argsSummary,
        timestamp: startTs,
        ...(durationMs === null ? {} : { durationMs }),
        status: nativeStatus,
        meta,
      });
    });

    if (traceRunId) {
      builder.trace.id = traceRunId;
      builder.trace.runId = traceRunId;
    }
    const label = [caseId, traceRunId].filter(Boolean).join(' / ');
    if (label) builder.trace.name = label;
    return builder.trace;
  },
};

registerAdapter(adapter);
