import { expect, test } from '@playwright/test';

const IS_REAL = process.env.VITE_API_MODE !== 'mock';

test('back navigation behaves sensibly on every route (direct entry and history)', async ({
  page,
}) => {
  // 1. /new -> /
  await page.goto('/new');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/$/);

  // Create a queue if in real mode so hub/poster/board/operator resolve cleanly
  let queueId = 'DEMO26';
  let joinKey = 'warm2026';
  if (IS_REAL) {
    await page.getByRole('button', { name: 'Create a queue' }).click();
    await page.getByLabel('Place name').fill('Nav Test Clinic');
    await page.getByLabel('4-digit PIN').fill('2468');
    await page.getByRole('button', { name: 'Create queue' }).click();
    await expect(page.getByRole('heading', { name: 'Queue created' })).toBeVisible();
    await page.getByRole('button', { name: 'Open queue hub' }).click();
    const m = /\/q\/([^/]+)/.exec(page.url());
    queueId = decodeURIComponent(m?.[1] ?? '');
    joinKey = await page.evaluate(
      (qid) => localStorage.getItem(`baari:op-joinkey:${qid}`) || '',
      queueId
    );
  }

  // 2. Direct entry to /q/:id/poster -> Back goes to /q/:id hub
  await page.goto(`/q/${queueId}/poster`);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(new RegExp(`/q/${queueId}$`));

  // 3. Direct entry to /q/:id/board -> Back goes to /q/:id hub
  await page.goto(`/q/${queueId}/board`);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(new RegExp(`/q/${queueId}$`));

  // 4. Direct entry to /q/:id/operator -> Back goes to /q/:id hub
  await page.goto(`/q/${queueId}/operator`);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(new RegExp(`/q/${queueId}$`));

  // 5. /q/:id hub -> Back goes to /
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/$/);

  // 6. Direct entry to /q/:id/join -> Back goes to /
  await page.goto(`/q/${queueId}/join?k=${joinKey}`);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/$/);

  // 7. Missing join key shows friendly error (never a broken button)
  await page.goto(`/q/${queueId}/join`);
  await expect(page.getByText('This link cannot join the queue')).toBeVisible();
});
