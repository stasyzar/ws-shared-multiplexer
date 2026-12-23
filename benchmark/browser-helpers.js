import { BENCH_CONFIG } from './config.js';

export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function openConnectedTab(
    context,
    baseUrl,
    mode,
    timeoutMs = BENCH_CONFIG.connectTimeoutMs
) {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/?mode=${mode}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
        () => document.getElementById('val-state')?.textContent?.trim() === 'CONNECTED',
        null,
        { timeout: timeoutMs }
    );
    return page;
}

export async function openTabs(
    context,
    baseUrl,
    mode,
    count,
    {
        batchSize = BENCH_CONFIG.openBatchSize,
        timeoutMs = BENCH_CONFIG.connectTimeoutMs
    } = {}
) {
    const pages = [];

    for (let opened = 0; opened < count; opened += batchSize) {
        const currentBatch = Math.min(batchSize, count - opened);
        const batchPromises = Array.from({ length: currentBatch }, () =>
            openConnectedTab(context, baseUrl, mode, timeoutMs)
        );
        const batchPages = await Promise.all(batchPromises);
        pages.push(...batchPages);
    }

    return pages;
}
