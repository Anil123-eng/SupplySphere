import { expect, test, type Page } from '@playwright/test';

const ADMIN = { email: 'admin@supplysphere.local', password: 'SupplySphere!2026' };

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: /Enter operations/i }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
}

test.describe('SupplySphere smoke journey', () => {
  test('unauthenticated visitors are redirected to sign in', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('admin signs in and sees the command centre', async ({ page }) => {
    await signIn(page);

    await expect(page.getByRole('heading', { name: /command centre|operations/i }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Procurement/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Warehouse/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Production/i })).toBeVisible();
  });

  test('admin can open every operational module', async ({ page }) => {
    await signIn(page);

    const modules = ['Procurement', 'Suppliers', 'Warehouse', 'Production', 'Quality', 'Dispatch', 'Scan & trace'];

    for (const moduleName of modules) {
      await page.getByRole('link', { name: new RegExp(moduleName, 'i') }).first().click();
      await expect(page).not.toHaveURL(/\/login/);
      await expect(page.locator('main, body')).toBeVisible();
    }
  });
});
