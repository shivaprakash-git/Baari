import { expect, test } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

test('poster QR decodes with jsQR to exact join URL and works in a fresh browser context', async ({
  browser,
}) => {
  const opCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const opPage = await opCtx.newPage();

  // Create a fresh queue on the real API
  await opPage.goto('/new');
  await opPage.getByLabel('Place name').fill('QR Proof Hospital');
  await opPage.getByLabel('4-digit PIN').fill('1357');
  await opPage.getByRole('button', { name: 'Create queue' }).click();
  await expect(opPage.getByRole('heading', { name: 'Queue created' })).toBeVisible();

  await opPage.getByRole('button', { name: 'Open gate poster' }).click();
  const qrCard = opPage.getByTestId('qr-code-card');
  await expect(qrCard).toBeVisible();
  const displayedUrl = (await opPage.getByTestId('poster-join-url').innerText()).trim();
  expect(displayedUrl).toMatch(/\/q\/[A-Z2-9]{6}\/join\?k=.+/);

  // Screenshot the QR code card and decode it with jsQR (real camera verification)
  const pngBuffer = await qrCard.screenshot({ type: 'png' });
  const img = PNG.sync.read(pngBuffer);
  const decoded = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
  expect(decoded?.data, 'QR code failed to decode with jsQR').toBe(displayedUrl);

  // In a fresh browser context, open the decoded URL and take a number
  const phoneCtx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const phonePage = await phoneCtx.newPage();
  const parsed = new URL(decoded?.data ?? '');
  await phonePage.goto(`${parsed.pathname}${parsed.search}`);
  await expect(phonePage.getByRole('button', { name: 'Take a number' })).toBeVisible();
  await phonePage.getByRole('button', { name: 'Take a number' }).click();
  await expect(phonePage).toHaveURL(/\/t\//);
  await expect(phonePage.getByText('Waiting', { exact: true })).toBeVisible();

  await opCtx.close();
  await phoneCtx.close();
});
