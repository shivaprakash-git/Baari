import { expect, test } from '@playwright/test';

test('saved token remains visible when the connection drops', async ({ page, request, context }) => {
  const created = await request.post('http://127.0.0.1:3001/queues', {
    data: { name: 'Offline test hospital', serviceStart: '07:00', pin: '2468' },
  });
  expect(created.ok()).toBeTruthy();
  const queue = await created.json();
  const joined = await request.post(`http://127.0.0.1:3001/queues/${queue.queueId}/tokens`, {
    data: { joinKey: queue.joinKey },
  });
  expect(joined.ok()).toBeTruthy();
  const token = await joined.json();
  await page.goto(`/t/${token.tokenId}`);
  await expect(page.locator('main').getByText('Offline test hospital')).toBeVisible();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('main').getByText('Offline test hospital')).toBeVisible();
  await expect(page.getByText(/No internet. Showing last known status/i)).toBeVisible();
});
