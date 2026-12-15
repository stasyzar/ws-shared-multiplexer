import { test, expect } from '@playwright/test';
import { expectActiveSockets, getMetrics, openTabs, sendMessage, waitForServerIdle } from './helpers.js';

test.describe('Leader Election fallback', () => {
  test.beforeEach(async ({ request }) => {
    await waitForServerIdle(request);
  });

  test('E2E-12: assigns LEADER and FOLLOWER roles and routes follower messages through one socket', async ({ browser, request }) => {
    const context = await browser.newContext();
    try {
      const pages = await openTabs(context, 2, '/?mode=leader');

      await expect(pages[0].locator('#tab-id-badge')).toContainText('LEADER');
      await expect(pages[0].locator('#val-state')).toHaveText('CONNECTED');
      await expect(pages[1].locator('#tab-id-badge')).toContainText('FOLLOWER');
      await expect(pages[1].locator('#val-state')).toHaveText('CONNECTED');

      await expectActiveSockets(request, 1);

      const message = 'from-follower-tab';
      await sendMessage(pages[1], message);

      await expect(pages[0].locator('#log-list')).toContainText(`Server confirmed: ${message}`);
      await expect(pages[1].locator('#log-list')).toContainText(`Server confirmed: ${message}`);
    } finally {
      await context.close();
    }
  });

  test('E2E-13: promotes FOLLOWER to LEADER on leader close and syncs missed messages', async ({ browser, request }) => {
    const contextMain = await browser.newContext();
    const contextExternal = await browser.newContext();

    try {
      const [leaderPage, followerPage] = await openTabs(contextMain, 2, '/?mode=leader');
      const [externalPage] = await openTabs(contextExternal, 1, '/?mode=direct');

      await expect(leaderPage.locator('#tab-id-badge')).toContainText('LEADER');
      await expect(followerPage.locator('#tab-id-badge')).toContainText('FOLLOWER');

      const startSeq = (await getMetrics(request)).currentSeq;

      await sendMessage(leaderPage, 'before-failover-1');
      await sendMessage(followerPage, 'before-failover-2');

      await expect(followerPage.locator('#log-list')).toContainText(`[#${startSeq + 2}] Server confirmed: before-failover-2`);

      await leaderPage.close();
      await sendMessage(externalPage, 'during-failover-3');

      await expect(followerPage.locator('#tab-id-badge')).toContainText('LEADER', { timeout: 6000 });
      await expect(followerPage.locator('#val-state')).toHaveText('CONNECTED', { timeout: 6000 });
      await expect(followerPage.locator('#log-list')).toContainText(`[#${startSeq + 3}] Server confirmed: during-failover-3`, { timeout: 6000 });
    } finally {
      await contextMain.close();
      await contextExternal.close();
    }
  });
});
