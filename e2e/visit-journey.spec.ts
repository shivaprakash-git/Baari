import { expect, test } from '@playwright/test';

test('prepare, save a visit, and resume its stages', async ({ page }) => {
  await page.goto('/ready');
  await expect(page.getByRole('button', { name: 'Show checklist' })).toBeEnabled();
  await expect(page.locator('select').first()).toContainText('Demo General Hospital');
  await page.getByRole('button', { name: 'Show checklist' }).click();
  await expect(page.getByText('Government photo ID (Aadhaar / Voter ID)')).toBeVisible();
  await page.getByRole('button', { name: 'Save to Pocket Pass' }).click();
  await page.getByRole('button', { name: 'Visit', exact: true }).click();
  await page.getByRole('button', { name: 'Create Visit Passport' }).click();
  await expect(page.getByText('REGISTRATION', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByText('CONSULTATION', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Resume saved visit' }).click();
  await expect(page.getByText('CONSULTATION', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Pass', exact: true }).click();
  await expect(page.getByText(/Passport stage:.*CONSULTATION/)).toBeVisible();
});
