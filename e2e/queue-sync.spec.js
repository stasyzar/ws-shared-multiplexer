import { test, expect } from '@playwright/test';
import { spawn } from 'child_process';
import { expectActiveSockets, getMetrics, openTabs, sendMessage, waitForServerIdle } from './helpers.js';

function startStandaloneServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', ['server/server.js'], {
      env: { ...process.env, PORT: String(port) },
      stdio: 'pipe',
    });

    const timeout = setTimeout(() => reject(new Error('Server startup timeout')), 8000);

    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(`localhost:${port}`)) {
        clearTimeout(timeout);
        resolve(child);
      }
    });

    child.stderr.on('data', (chunk) => {
      clearTimeout(timeout);
      reject(new Error(chunk.toString()));
    });
  });
}

function stopStandaloneServer(child) {
  return new Promise((resolve) => {
    if (!child || child.killed || child.exitCode !== null) {
      resolve();
      return;
    }
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
}

test.describe('Message queue, auto-reconnect and history sync', () => {
  test.beforeEach(async ({ request }) => {
    await waitForServerIdle(request);
  });

  test('E2E-08: queues outgoing messages while paused and flushes FIFO on resume', async ({ browser }) => {
    const context = await browser.newContext();
    try {
      const [page] = await openTabs(context, 1, '/?mode=shared-ports');
      await expect(page.locator('#val-state')).toHaveText('CONNECTED');

      await page.click('#btn-pause');
      await expect(page.locator('#val-state')).toHaveText('DISCONNECTED');

      await sendMessage(page, 'queued-first');
      await sendMessage(page, 'queued-second');
      await sendMessage(page, 'queued-third');
      await expect(page.locator('#val-queue')).toHaveText('3');

      await page.click('#btn-resume');
      await expect(page.locator('#val-state')).toHaveText('CONNECTED');
      await expect(page.locator('#val-queue')).toHaveText('0');

      const logText = await page.locator('#log-list').innerText();
      const idx1 = logText.indexOf('Server confirmed: queued-first');
      const idx2 = logText.indexOf('Server confirmed: queued-second');
      const idx3 = logText.indexOf('Server confirmed: queued-third');
      expect(idx1).toBeGreaterThan(-1);
      expect(idx2).toBeGreaterThan(idx1);
      expect(idx3).toBeGreaterThan(idx2);
    } finally {
      await context.close();
    }
  });

  test('E2E-09: automatically reconnects after temporary server restart', async ({ browser }) => {
    const port = 3001;
    const baseUrl = `http://localhost:${port}`;
    let serverProcess = await startStandaloneServer(port);
    const context = await browser.newContext();

    try {
      const [page] = await openTabs(context, 1, `${baseUrl}/?mode=shared-ports`);
      await expect(page.locator('#val-state')).toHaveText('CONNECTED');

      await stopStandaloneServer(serverProcess);
      await expect(page.locator('#val-state')).toHaveText(/DISCONNECTED|RECONNECTING/, { timeout: 5000 });

      serverProcess = await startStandaloneServer(port);
      await expect(page.locator('#val-state')).toHaveText('CONNECTED', { timeout: 8000 });
      await expectActiveSockets(page.request, 1, baseUrl);
    } finally {
      await context.close();
      await stopStandaloneServer(serverProcess);
    }
  });

  test('E2E-10: syncs missed Server-to-Client messages on reconnect without duplicates', async ({ browser, request }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();

    try {
      const [pageA] = await openTabs(contextA, 1, '/?mode=shared-ports');
      const [pageB] = await openTabs(contextB, 1, '/?mode=direct');

      await expect(pageA.locator('#val-state')).toHaveText('CONNECTED');

      const beforeMetrics = await getMetrics(request);
      const startSeq = beforeMetrics.currentSeq;

      await sendMessage(pageA, 'initial-before-pause');
      await expect(pageA.locator('#log-list')).toContainText(`[#${startSeq + 1}] Server confirmed: initial-before-pause`);

      await pageA.click('#btn-pause');
      await expect(pageA.locator('#val-state')).toHaveText('DISCONNECTED');

      await sendMessage(pageB, 'missed-1');
      await sendMessage(pageB, 'missed-2');
      await sendMessage(pageB, 'missed-3');

      await expect(pageB.locator('#log-list')).toContainText(`[#${startSeq + 4}] Server confirmed: missed-3`);

      await pageA.click('#btn-resume');
      await expect(pageA.locator('#val-state')).toHaveText('CONNECTED');

      await expect(pageA.locator('#log-list')).toContainText(`[#${startSeq + 2}] Server confirmed: missed-1`);
      await expect(pageA.locator('#log-list')).toContainText(`[#${startSeq + 3}] Server confirmed: missed-2`);
      await expect(pageA.locator('#log-list')).toContainText(`[#${startSeq + 4}] Server confirmed: missed-3`);

      const logContent = await pageA.locator('#log-list').innerText();
      const occurrences = logContent.split(`[#${startSeq + 1}] Server confirmed: initial-before-pause`).length - 1;
      expect(occurrences).toBe(1);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('E2E-11: resets client lastSeq via SYNC_RESET when server restarts with lower seq', async ({ browser }) => {
    const port = 3002;
    const baseUrl = `http://localhost:${port}`;
    let serverProcess = await startStandaloneServer(port);
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();

    try {
      const [pageA] = await openTabs(contextA, 1, `${baseUrl}/?mode=shared-ports`);
      await expect(pageA.locator('#val-state')).toHaveText('CONNECTED');

      for (let i = 1; i <= 5; i++) {
        await sendMessage(pageA, `before-restart-${i}`);
      }
      await expect(pageA.locator('#log-list')).toContainText('[#5] Server confirmed: before-restart-5');

      await pageA.click('#btn-pause');
      await expect(pageA.locator('#val-state')).toHaveText('DISCONNECTED');

      await stopStandaloneServer(serverProcess);
      serverProcess = await startStandaloneServer(port);

      const [pageB] = await openTabs(contextB, 1, `${baseUrl}/?mode=direct`);
      await sendMessage(pageB, 'fresh-after-restart');
      await expect(pageB.locator('#log-list')).toContainText('[#1] Server confirmed: fresh-after-restart');

      await pageA.click('#btn-resume');
      await expect(pageA.locator('#val-state')).toHaveText('CONNECTED');
      await expect(pageA.locator('#log-list')).toContainText('[#1] Server confirmed: fresh-after-restart');
    } finally {
      await contextA.close();
      await contextB.close();
      await stopStandaloneServer(serverProcess);
    }
  });
});
