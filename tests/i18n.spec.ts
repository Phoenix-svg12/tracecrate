import { test as base, expect, type Request } from '@playwright/test';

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
      expect(errors, 'No console errors or uncaught errors during language switching').toEqual([]);
    }
  }, { auto: true }],
});

test('defaults to English under en-US, switches to Chinese with persistence, and returns to English', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: /^Timeline\b/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^时间线/ })).toHaveCount(0);
  await expect(page.getByLabel('Drop a trace. See the whole story.', { exact: true })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  expect(await page.evaluate(() => document.title)).toBe('TraceCrate — understand your AI agent runs');
  expect(await page.evaluate(() => localStorage.getItem('tracecrate-lang'))).toBeNull();
  await page.waitForLoadState('networkidle');

  let tracking = false;
  const requests: string[] = [];
  const onRequest = (request: Request) => {
    if (tracking && /^https?:/i.test(request.url())) {
      requests.push(`${request.method()} ${request.resourceType()} ${request.url()}`);
    }
  };
  context.on('request', onRequest);
  try {
    tracking = true;
    await page.getByRole('button', { name: 'Switch to Chinese', exact: true }).click();
    await expect(page.getByRole('tab', { name: /^时间线/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Timeline\b/ })).toHaveCount(0);
    await expect(page.getByLabel('拖入 trace 文件，看清整个故事', { exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
    expect(await page.evaluate(() => document.title)).toBe('TraceCrate — 看懂你的 AI 智能体运行记录');
    expect(await page.evaluate(() => localStorage.getItem('tracecrate-lang'))).toBe('zh');
    expect(requests, 'Switching to Chinese must not perform network requests').toEqual([]);

    tracking = false;
    await page.reload();
    await expect(page.getByRole('tab', { name: /^时间线/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Timeline\b/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
    expect(await page.evaluate(() => localStorage.getItem('tracecrate-lang'))).toBe('zh');
    await page.waitForLoadState('networkidle');

    tracking = true;
    await page.getByRole('button', { name: '切换到英文', exact: true }).click();
    await expect(page.getByRole('tab', { name: /^Timeline\b/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^时间线/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
    expect(await page.evaluate(() => document.title)).toBe('TraceCrate — understand your AI agent runs');
    expect(await page.evaluate(() => localStorage.getItem('tracecrate-lang'))).toBe('en');
    expect(requests, 'Switching back to English must not perform network requests').toEqual([]);
  } finally {
    context.off('request', onRequest);
  }
});

test('a zh-CN browser defaults to Chinese without writing localStorage', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'zh-CN', baseURL: 'http://127.0.0.1:4173' });
  const page = await context.newPage();
  const errors: string[] = [];
  context.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  context.on('weberror', (error) => errors.push(`uncaught: ${error.error().message}`));
  try {
    await page.goto('/');
    await expect(page.getByRole('tab', { name: /^时间线/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Timeline\b/ })).toHaveCount(0);
    await expect(page.getByLabel('拖入 trace 文件，看清整个故事', { exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
    expect(await page.evaluate(() => document.title)).toBe('TraceCrate — 看懂你的 AI 智能体运行记录');
    expect(await page.evaluate(() => localStorage.getItem('tracecrate-lang'))).toBeNull();
    expect(errors, 'No console errors or uncaught errors for the zh-CN default').toEqual([]);
  } finally {
    await context.close();
  }
});
