import { test, expect } from '@playwright/test';
import { expectActiveSockets, openTabs, waitForServerIdle } from './helpers.js';

test.describe('Tab lifecycle, Web Locks and Grace Period', () => {
  test.beforeEach(async ({ request }) => {
    await waitForServerIdle(request);
  });

  test('E2E-04: closing tabs decrements activeTabs without dropping the shared socket', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const pages = await openTabs(context, 3, '/?mode=shared-ports');

      await expect(pages[2].locator('#val-tabs')).toHaveText('3');
      await expectActiveSockets(request, 1);

      await pages[0].close();
      await expect(pages[2].locator('#val-tabs')).toHaveText('2');

      await pages[1].close();
      await expect(pages[2].locator('#val-tabs')).toHaveText('1');
      await expect(pages[2].locator('#val-state')).toHaveText('CONNECTED');

      await expectActiveSockets(request, 1);
    } finally {
      await context.close();
    }
  });

  test('E2E-05: reconnecting within 3s cancels Grace Period and keeps socket alive', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const [page] = await openTabs(context, 1, '/?mode=shared-ports');

      await expect(page.locator('#val-state')).toHaveText('CONNECTED');
      await expectActiveSockets(request, 1);

      await page.click('#btn-sim-disconnect');
      await expect(page.locator('#val-tabs')).toHaveText('0');
      await expect(page.locator('#log-list')).toContainText('Grace Period started');

      await page.waitForTimeout(1000);
      await page.click('#btn-sim-reconnect');

      await expect(page.locator('#val-state')).toHaveText('CONNECTED');
      await expect(page.locator('#val-tabs')).toHaveText('1');
      await expect(page.locator('#log-list')).toContainText('Grace Period canceled');
      await expectActiveSockets(request, 1);
    } finally {
      await context.close();
    }
  });

  test('E2E-06: Grace Period expires after 3s and reconnect restores the socket', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const [page] = await openTabs(context, 1, '/?mode=shared-ports');

      await expect(page.locator('#val-state')).toHaveText('CONNECTED');
      await expectActiveSockets(request, 1);

      await page.click('#btn-sim-disconnect');
      await expect(page.locator('#val-tabs')).toHaveText('0');
      await expect(page.locator('#log-list')).toContainText('Grace Period started');

      await expect(page.locator('#val-state')).toHaveText('DISCONNECTED', { timeout: 6000 });
      await expect(page.locator('#log-list')).toContainText('Grace Period expired');
      await expectActiveSockets(request, 0);

      await page.click('#btn-sim-reconnect');
      await expect(page.locator('#val-state')).toHaveText('CONNECTED');
      await expect(page.locator('#val-tabs')).toHaveText('1');
      await expectActiveSockets(request, 1);
    } finally {
      await context.close();
    }
  });

  test('E2E-07: Web Locks detects abrupt tab close without TAB_DISCONNECTED message', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const pages = await openTabs(context, 2, '/?mode=shared-ports');

      await expect(pages[0].locator('#val-tabs')).toHaveText('2');
      await expectActiveSockets(request, 1);

      await pages[1].evaluate(() => {
        const originalPostMessage = MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage = function (message, ...rest) {
          if (message && message.type === 'TAB_DISCONNECTED') {
            return;
          }
          return originalPostMessage.apply(this, [message, ...rest]);
        };
      });

      await pages[1].close();

      await expect(pages[0].locator('#val-tabs')).toHaveText('1', { timeout: 5000 });
      await expect(pages[0].locator('#val-state')).toHaveText('CONNECTED');
      await expectActiveSockets(request, 1);
    } finally {
      await context.close();
    }
  });
});
