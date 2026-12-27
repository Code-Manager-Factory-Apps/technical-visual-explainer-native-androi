import { expect, test } from '@playwright/test';

test('standalone browser starts without Tauri and exposes paste fallback', async ({ page }) => {
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {
    if (!request.url().startsWith('http://127.0.0.1:4173/')) externalRequests.push(request.url());
  });
  await page.addInitScript(() => {
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Make the instructions make sense.' })).toBeVisible();
  await expect(page.getByText(/Browser mode/)).toBeVisible();
  await page.getByRole('button', { name: 'Paste text' }).click();
  await expect(page.getByRole('textbox', { name: 'Technical text' })).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(externalRequests).toEqual([]);
});
