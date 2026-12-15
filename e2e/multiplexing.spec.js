import { test, expect } from '@playwright/test';
import { expectActiveSockets, openTabs, sendMessage, waitForServerIdle } from './helpers.js';

test.describe('Multiplexing modes', () => {
  test.beforeEach(async ({ request }) => {
    await waitForServerIdle(request);
  });

  test('E2E-01: direct mode opens an isolated WebSocket per tab', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const pages = await openTabs(context, 5, '/?mode=direct');

      for (const page of pages) {
        await expect(page.locator('#val-state')).toHaveText('CONNECTED');
      }

      await expectActiveSockets(request, 5);

      const message = 'direct-mode-hello';
      await sendMessage(pages[0], message);

      for (const page of pages) {
        await expect(page.locator('#log-list')).toContainText(`Server confirmed: ${message}`);
      }
    } finally {
      await context.close();
    }
  });

  test('E2E-02: shared-ports mode shares one WebSocket across 5 tabs', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const pages = await openTabs(context, 5, '/?mode=shared-ports');

      for (const page of pages) {
        await expect(page.locator('#val-state')).toHaveText('CONNECTED');
        await expect(page.locator('#val-tabs')).toHaveText('5');
      }

      await expectActiveSockets(request, 1);

      const message = 'shared-ports-hello';
      await sendMessage(pages[2], message);

      for (const page of pages) {
        await expect(page.locator('#log-list')).toContainText(`Server confirmed: ${message}`);
      }
    } finally {
      await context.close();
    }
  });

  test('E2E-03: shared-broadcast mode shares one WebSocket and broadcasts ordered messages', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const pages = await openTabs(context, 5, '/?mode=shared-broadcast');

      for (const page of pages) {
        await expect(page.locator('#val-state')).toHaveText('CONNECTED');
        await expect(page.locator('#val-tabs')).toHaveText('5');
      }

      await expectActiveSockets(request, 1);

      const messages = ['bc-msg-1', 'bc-msg-2', 'bc-msg-3'];
      await sendMessage(pages[0], messages[0]);
      await sendMessage(pages[2], messages[1]);
      await sendMessage(pages[4], messages[2]);

      for (const page of pages) {
        for (const msg of messages) {
          await expect(page.locator('#log-list')).toContainText(`Server confirmed: ${msg}`);
        }
      }
    } finally {
      await context.close();
    }
  });
});
