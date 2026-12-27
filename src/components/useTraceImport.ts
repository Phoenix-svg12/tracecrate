import { useCallback, useEffect, useRef, useState } from 'react';
import type { Trace } from '../core/types';
import { runImportTask } from '../core/import-task';
import type { TranslationKey } from '../i18n/core';
import { useI18n } from '../i18n/I18nContext';
import ImportWorker from './import.worker.ts?worker&inline';

const MAX_BYTES = 20 * 1024 * 1024;
type NoticeSpec = { key: TranslationKey; vars?: Record<string, string | number> };

export function useTraceImport(onImported: (traces: Trace[]) => void) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [noticeSpec, setNoticeSpec] = useState<NoticeSpec | null>(null);
  const notice = noticeSpec ? t(noticeSpec.key, noticeSpec.vars) : '';
  const locked = useRef(false);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    generation.current++;
    pending.current?.abort();
    pending.current = null;
    locked.current = false;
  }, []);
  useEffect(() => stop, [stop]);

  const reset = () => { stop(); setBusy(false); setNoticeSpec({ key: 'importTask.noticeCleared' }); };
  const cancel = () => { stop(); setBusy(false); setNoticeSpec({ key: 'importTask.noticeCancelled' }); };
  const importFiles = async (files: File[], sessionCount: number) => {
    if (locked.current) return;
    if (!files.length) return;
    if (files.length > 5) { setNoticeSpec({ key: 'importTask.tooManyFiles' }); return; }
    if (sessionCount + files.length > 10) { setNoticeSpec({ key: 'importTask.tooManySessions' }); return; }
    if (files.some((file) => file.size > MAX_BYTES)) { setNoticeSpec({ key: 'importTask.tooLarge' }); return; }
    if (typeof Worker === 'undefined') { setNoticeSpec({ key: 'importTask.noWorker' }); return; }
    locked.current = true;
    setBusy(true);
    const controller = new AbortController();
    pending.current = controller;
    const token = generation.current;
    const traces: Trace[] = [];
    let failures = 0;
    let timeouts = 0;
    try {
      for (const [index, file] of files.entries()) {
        if (generation.current !== token) return;
        setNoticeSpec({ key: 'importTask.progress', vars: { current: index + 1, total: files.length } });
        // Keep the worker inline: a cold first import after disconnecting
        // must not depend on an additional HTTP request.
        const outcome = await runImportTask(file, () => new ImportWorker(), controller.signal);
        if (generation.current !== token) return;
        if (outcome.status === 'cancelled') return;
        if (outcome.status === 'success') traces.push({ ...outcome.trace, id: `import-${crypto.randomUUID()}` });
        else { failures++; if (outcome.status === 'timeout') timeouts++; }
      }
      if (traces.length) onImported(traces);
      const unit = traces.length === 1 ? t('importTask.sessionUnitOne') : t('importTask.sessionUnitMany');
      if (!failures) {
        setNoticeSpec({ key: 'importTask.successClean', vars: { count: traces.length, unit } });
      } else if (timeouts) {
        setNoticeSpec({ key: 'importTask.successWithTimeouts', vars: { count: traces.length, unit, failures, timeouts } });
      } else {
        setNoticeSpec({ key: 'importTask.successSomeFailed', vars: { count: traces.length, unit, failures } });
      }
    } catch {
      if (generation.current === token) setNoticeSpec({ key: 'importTask.failed' });
    } finally {
      if (generation.current === token) { pending.current = null; locked.current = false; setBusy(false); }
    }
  };
  return { busy, notice, importFiles, reset, cancel };
}
