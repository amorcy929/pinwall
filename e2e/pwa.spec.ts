import { expect, test } from '@playwright/test';

test('Pinwall opens offline and retries the same page when the network returns', async ({
  context,
  page,
}) => {
  const signIn = '/signin?return_to=%2Fsearch';
  await page.goto(signIn);
  await expect(page.getByRole('heading', { name: 'Sign in to Pinwall' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
    .toBe(new URL('/sw.js', page.url()).href);

  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors).toEqual([]);

  await context.setOffline(true);
  const home = await page.goto('/');
  expect(home?.status()).toBe(503);
  expect(home?.fromServiceWorker()).toBe(true);

  const offline = await page.goto(signIn);
  expect(offline?.status()).toBe(503);
  await expect(page.getByRole('heading', { name: 'Can’t connect to Pinwall' })).toBeVisible();
  await expect(page).toHaveURL(signIn);

  await context.setOffline(false);
  await page.getByRole('link', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Pinwall' })).toBeVisible();
  await expect(page).toHaveURL(signIn);

  await context.setOffline(true);
  for (const path of ['/api/v1/config', '/a/art_test/raw', '/s/test/original', '/c/test/']) {
    await expect(page.goto(path)).rejects.toThrow('net::ERR_');
  }
});
