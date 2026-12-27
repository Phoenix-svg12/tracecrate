import { describe, expect, it } from 'vitest';
import { getFindings } from './analysis';
import { parseTrace } from './import';
import { en } from '../i18n/en';
import { zh } from '../i18n/zh';
import { resolveLang, translate, type TranslationKey } from '../i18n/core';
import piRepeatProbe from '../../examples/pi-repeat-probe.jsonl?raw';
import piTimeoutProbe from '../../examples/pi-timeout-probe.jsonl?raw';

describe('i18n dictionaries', () => {
  it('has identical key sets in zh and en with no empty values', () => {
    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zh).sort();
    expect(zhKeys).toEqual(enKeys);
    for (const key of enKeys as TranslationKey[]) {
      expect(en[key].trim().length, `en:${key}`).toBeGreaterThan(0);
      expect(zh[key].trim().length, `zh:${key}`).toBeGreaterThan(0);
    }
  });

  it('interpolates placeholders in both languages', () => {
    expect(translate('en', 'importTask.progress', { current: 2, total: 5 }))
      .toBe('Importing file 2 of 5 locally… 30-second limit per file.');
    expect(translate('zh', 'importTask.progress', { current: 2, total: 5 }))
      .toBe('正在本地导入第 2 / 5 个文件… 每个文件限时 30 秒。');
    for (const lang of ['en', 'zh'] as const) {
      for (const key of Object.keys(en) as TranslationKey[]) {
        const placeholders = [...en[key].matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
        if (!placeholders.length) continue;
        const vars = Object.fromEntries(placeholders.map((name) => [name, 'X']));
        const rendered = translate(lang, key, vars);
        expect(rendered, `${lang}:${key}`).not.toMatch(/\{\w+\}/);
        expect(rendered, `${lang}:${key}`).toContain('X');
      }
    }
  });
});

describe('resolveLang', () => {
  it('prefers a valid ?lang= query value', () => {
    expect(resolveLang({ search: '?lang=en', stored: 'zh', navigatorLanguage: 'zh-CN' })).toBe('en');
    expect(resolveLang({ search: '?lang=zh', stored: 'en', navigatorLanguage: 'en-US' })).toBe('zh');
  });

  it('ignores invalid query values and prefers storage over navigator', () => {
    expect(resolveLang({ search: '?lang=fr', stored: 'en', navigatorLanguage: 'zh-CN' })).toBe('en');
    expect(resolveLang({ search: '', stored: 'zh', navigatorLanguage: 'en-US' })).toBe('zh');
    expect(resolveLang({ search: '?lang=', stored: 'en', navigatorLanguage: 'zh-CN' })).toBe('en');
  });

  it('uses navigator language when storage is empty', () => {
    expect(resolveLang({ search: '', stored: null, navigatorLanguage: 'zh-CN' })).toBe('zh');
    expect(resolveLang({ search: '', stored: null, navigatorLanguage: 'zh' })).toBe('zh');
    expect(resolveLang({ search: '', stored: null, navigatorLanguage: 'en-US' })).toBe('en');
    expect(resolveLang({ search: '', stored: null, navigatorLanguage: 'en' })).toBe('en');
  });

  it('defaults to zh for other or missing navigator languages', () => {
    expect(resolveLang({ search: '', stored: null, navigatorLanguage: 'fr-FR' })).toBe('zh');
    expect(resolveLang({ search: '', stored: null, navigatorLanguage: '' })).toBe('zh');
    expect(resolveLang({ search: '', stored: null, navigatorLanguage: null })).toBe('zh');
    expect(resolveLang({ search: '', stored: null })).toBe('zh');
  });
});

describe('getFindings locale', () => {
  it('keeps the default locale identical to English output', () => {
    const trace = parseTrace(piRepeatProbe, 'pi-repeat-probe.jsonl');
    expect(getFindings(trace)).toEqual(getFindings(trace, 'en'));
    const repeated = getFindings(trace, 'en').find((finding) => finding.id.startsWith('repeated-call-'));
    expect(repeated?.title).toBe('Repeated tool calls observed');
    expect(repeated?.description).toContain('5 calls to log_search');
  });

  it('returns Chinese titles/descriptions with identical findings and eventIds', () => {
    for (const text of [piRepeatProbe, piTimeoutProbe]) {
      const trace = parseTrace(text, 'probe.jsonl');
      const english = getFindings(trace, 'en');
      const chinese = getFindings(trace, 'zh');
      expect(chinese.length).toBeGreaterThan(0);
      expect(chinese.map((finding) => finding.id)).toEqual(english.map((finding) => finding.id));
      expect(chinese.map((finding) => finding.eventIds)).toEqual(english.map((finding) => finding.eventIds));
      for (const [index, finding] of chinese.entries()) {
        expect(finding.title).toMatch(/[\u4e00-\u9fff]/);
        expect(finding.description).toMatch(/[\u4e00-\u9fff]/);
        expect(finding.title).not.toBe(english[index].title);
        expect(finding.eventIds.length).toBeGreaterThan(0);
      }
    }
    const timeoutTrace = parseTrace(piTimeoutProbe, 'pi-timeout-probe.jsonl');
    const zhTimeout = getFindings(timeoutTrace, 'zh')
      .find((finding) => finding.id.startsWith('diagnostic-timeout-'));
    expect(zhTimeout?.description).toContain('3');
    expect(zhTimeout?.description).toContain('100.0%');
    expect(zhTimeout?.description).toContain('errorKind=timeout');
  });
});
