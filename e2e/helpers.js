import { expect } from '@playwright/test';

export async function getMetrics(request, baseUrl = 'http://localhost:3000') {
  const response = await request.get(`${baseUrl}/metrics`);
  expect(response.ok()).toBeTruthy();
  return response.json();
}

export async function expectActiveSockets(request, expected, baseUrl = 'http://localhost:3000') {
  await expect
    .poll(async () => {
      const metrics = await getMetrics(request, baseUrl);
      return metrics.activeSockets;
    }, { timeout: 7000 })
    .toBe(expected);
}

export async function openTabs(context, count, path = '/') {
  const pages = [];
  for (let i = 0; i < count; i++) {
    const page = await context.newPage();
    await page.goto(path);
    pages.push(page);
  }
  return pages;
}

export async function sendMessage(page, text) {
  await page.fill('#input-message', text);
  await page.click('#btn-send');
}

export async function waitForServerIdle(request, baseUrl = 'http://localhost:3000') {
  await expectActiveSockets(request, 0, baseUrl);
}
