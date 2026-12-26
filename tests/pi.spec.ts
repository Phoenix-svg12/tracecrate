import { test as base, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Checked-in probe traces: real model runs on synthetic case inputs (non-benchmark).
const examples = {
  repeat: fileURLToPath(new URL('../examples/pi-repeat-probe.jsonl', import.meta.url)),
  timeout: fileURLToPath(new URL('../examples/pi-timeout-probe.jsonl', import.meta.url)),
};

const test = base.extend<{ runtimeGuard: void }>({
  runtimeGuard: [async ({ context }, runFixture) => {
    const errors: string[] = [];
    const onConsole = (message: import('@playwright/test').ConsoleMessage) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    };
    const onError = (error: import('@playwright/test').WebError) => {
      errors.push(`uncaught: ${error.error().message}`);
    };
    context.on('console', onConsole);
    context.on('weberror', onError);
    try { await runFixture(); }
    finally {
      context.off('console', onConsole);
      context.off('weberror', onError);
      expect(errors, 'No console errors or uncaught errors for pi trace flows').toEqual([]);
    }
  }, { auto: true }],
});

const upload = (page: Page) => page.getByLabel('Drop a trace. See the whole story.', { exact: true });
const timeline = (page: Page) => page.getByRole('region', { name: 'Event timeline' });
const rows = (page: Page) => timeline(page).getByTestId('event-row');
const details = (page: Page) => page.getByRole('complementary', { name: 'Event details' });
const importStatus = (page: Page) => page.locator('.import-status');
const field = (page: Page, name: string) => details(page).getByRole('heading', { name, exact: true }).locator('..').locator('pre');

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('main').getByRole('heading', { name: /Pagination fix.*baseline/ })).toBeVisible();
  await expect(upload(page)).toBeEnabled();
  await page.waitForLoadState('networkidle');
}

async function imported(page: Page) {
  await expect(importStatus(page)).toContainText('1 session imported locally.');
  await expect(importStatus(page)).not.toContainText(/could not|rejected|failed/i);
  await expect(upload(page)).toBeEnabled();
  await expect(upload(page)).toHaveValue('');
}

test.beforeEach(async ({ page }) => { await ready(page); });

test('imports the repeat probe, shows meta in event details, and surfaces the repeated-call insight', async ({ page }) => {
  await upload(page).setInputFiles(examples.repeat);
  await imported(page);
  await expect(page.getByRole('main').getByRole('heading', { name: 'case-01 / probe-repeat-a1', exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(5);
  await expect(timeline(page)).toContainText('log_search');
  await expect(importStatus(page)).not.toContainText(/could not|rejected|failed/i);

  await rows(page).first().click();
  await expect(details(page).getByRole('heading', { name: 'log_search', exact: true })).toBeVisible();
  const metadata = await field(page, 'Metadata').innerText();
  expect(metadata).toContain('"meta"');
  expect(metadata).toContain('"argsHash"');
  expect(metadata).toContain('"errorKind"');
  expect(metadata).toContain('"circuitState"');

  await page.getByRole('tab', { name: /^Insights\b/ }).click();
  const insights = page.getByRole('tabpanel', { name: /^Insights\b/ });
  await expect(insights.getByRole('heading', { name: 'Repeated tool calls observed', exact: true })).toBeVisible();
  await expect(insights.getByRole('heading', { name: 'Identical tool calls observed', exact: true })).toHaveCount(0);
});

test('imports the timeout probe, displays timeout content and meta, and searches meta values', async ({ page }) => {
  await upload(page).setInputFiles(examples.timeout);
  await imported(page);
  await expect(page.getByRole('main').getByRole('heading', { name: 'case-01 / probe-timeout-a1', exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText('timeout: log_parse');
  await expect(importStatus(page)).not.toContainText(/could not|rejected|failed/i);

  await rows(page).first().click();
  expect(await field(page, 'Content').innerText()).toContain('timeout: log_parse');
  const metadata = await field(page, 'Metadata').innerText();
  expect(metadata).toContain('"errorKind": "timeout"');
  expect(metadata).toContain('"argsHash"');
  expect(metadata).toContain('"timeoutAttempts": 1');

  const search = page.getByRole('searchbox', { name: 'Search events' });
  await search.fill('errorKind');
  await expect(rows(page)).toHaveCount(3);
  await search.fill('e279d820d43539bf');
  await expect(rows(page)).toHaveCount(3);
  await search.fill('conn_refused');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText('No matching events')).toBeVisible();
});

test('shows the diagnostic timeout insight and keeps repeated-call insight absent for the timeout probe', async ({ page }) => {
  await upload(page).setInputFiles(examples.timeout);
  await imported(page);
  await page.getByRole('tab', { name: /^Insights\b/ }).click();
  const insights = page.getByRole('tabpanel', { name: /^Insights\b/ });
  await expect(insights.getByRole('heading', { name: 'Diagnostic HTTP tool timeouts observed', exact: true })).toBeVisible();
  await expect(insights).toContainText('3 of 3');
  await expect(insights).toContainText('100.0%');
  await expect(insights.getByRole('heading', { name: 'Repeated tool calls observed', exact: true })).toHaveCount(0);
  await expect(importStatus(page)).not.toContainText(/could not|rejected|failed/i);
});
