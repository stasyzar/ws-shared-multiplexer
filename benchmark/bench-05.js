import { chromium } from '@playwright/test';
import { pathToFileURL } from 'url';
import { BENCH_CONFIG } from './config.js';
import { startServer, stopServer } from './server-control.js';
import { openConnectedTab, openTabs } from './browser-helpers.js';
import { round2 } from './stats.js';

const RECOVERY_TIMEOUT_MS = 20000;

async function pauseAndEnqueue(page, queueCount) {
    await page.evaluate(() => window.client.pause());
    await page.waitForFunction(
        () => document.getElementById('val-state')?.textContent?.trim() === 'DISCONNECTED',
        null,
        { timeout: RECOVERY_TIMEOUT_MS }
    );

    const lastQueuedMarker = `bench05-queued-${queueCount}`;
    await page.evaluate((count) => {
        for (let i = 1; i <= count; i++) {
            window.client.send(`bench05-queued-${i}`);
        }
    }, queueCount);

    await page.waitForFunction(
        (expected) => document.getElementById('val-queue')?.textContent?.trim() === String(expected),
        queueCount,
        { timeout: RECOVERY_TIMEOUT_MS }
    );

    return lastQueuedMarker;
}

async function sendMissedMessages(externalPage, missedCount) {
    const lastMissedMarker = `bench05-missed-${missedCount}`;

    await externalPage.evaluate((count) => {
        for (let i = 1; i <= count; i++) {
            window.client.send(`bench05-missed-${i}`);
        }
    }, missedCount);

    await externalPage.waitForFunction(
        (expected) =>
            (document.getElementById('log-list')?.textContent || '').includes(
                `Server confirmed: ${expected}`
            ),
        lastMissedMarker,
        { timeout: RECOVERY_TIMEOUT_MS }
    );

    return lastMissedMarker;
}

async function installRecoveryWatchers(pages, lastQueuedMarker, lastMissedMarker) {
    await Promise.all(
        pages.map((page, tabIndex) =>
            page.evaluate(
                ({ idx, queuedMarker, missedMarker }) => {
                    const stateEl = document.getElementById('val-state');
                    const queueEl = document.getElementById('val-queue');
                    const logEl = document.getElementById('log-list');

                    const isDone = () => {
                        const state = (stateEl?.textContent || '').trim();
                        const queue = (queueEl?.textContent || '').trim();
                        const logText = logEl?.textContent || '';
                        return (
                            state === 'CONNECTED' &&
                            queue === '0' &&
                            logText.includes(`Server confirmed: ${queuedMarker}`) &&
                            logText.includes(`Server confirmed: ${missedMarker}`)
                        );
                    };

                    if (isDone()) {
                        window.__bench05TabRecovered(idx);
                        return;
                    }

                    const observer = new MutationObserver(() => {
                        if (isDone()) {
                            observer.disconnect();
                            window.__bench05TabRecovered(idx);
                        }
                    });

                    const watchOpts = { childList: true, characterData: true, subtree: true };
                    if (stateEl) observer.observe(stateEl, watchOpts);
                    if (queueEl) observer.observe(queueEl, watchOpts);
                    if (logEl) observer.observe(logEl, watchOpts);
                },
                { idx: tabIndex, queuedMarker: lastQueuedMarker, missedMarker: lastMissedMarker }
            )
        )
    );
}

async function measurePoint(browser, mode, tabs, queueCount, missedCount) {
    const server = await startServer({ port: BENCH_CONFIG.port });
    let sharedContext = null;
    let externalContext = null;

    try {
        sharedContext = await browser.newContext();
        externalContext = await browser.newContext();

        const pages = await openTabs(sharedContext, server.baseUrl, mode, tabs);
        const externalPage = await openConnectedTab(externalContext, server.baseUrl, 'direct');

        const lastQueuedMarker = await pauseAndEnqueue(pages[0], queueCount);
        const lastMissedMarker = await sendMissedMessages(externalPage, missedCount);

        const remainingTabs = new Set(pages.map((_, idx) => idx));
        let resolveAll;
        let rejectAll;
        const allRecoveredPromise = new Promise((resolve, reject) => {
            resolveAll = resolve;
            rejectAll = reject;
        });
        allRecoveredPromise.catch(() => {});

        await sharedContext.exposeFunction('__bench05TabRecovered', (tabIndex) => {
            remainingTabs.delete(tabIndex);
            if (remainingTabs.size === 0) {
                resolveAll();
            }
        });

        await installRecoveryWatchers(pages, lastQueuedMarker, lastMissedMarker);

        const timer = setTimeout(() => {
            rejectAll(
                new Error(
                    `Offline recovery timed out after ${RECOVERY_TIMEOUT_MS}ms (${remainingTabs.size} tab(s) remaining)`
                )
            );
        }, RECOVERY_TIMEOUT_MS);

        const t0 = performance.now();
        try {
            await pages[0].evaluate(() => window.client.resume());
            await allRecoveredPromise;
        } finally {
            clearTimeout(timer);
        }

        const recoveryMs = round2(performance.now() - t0);

        return {
            scenario: 'BENCH-05',
            mode,
            tabs,
            queuedCount: queueCount,
            missedCount,
            recoveryMs
        };
    } finally {
        if (sharedContext) await sharedContext.close();
        if (externalContext) await externalContext.close();
        await stopServer(server);
    }
}

export async function runBench05({
    browser,
    modes = BENCH_CONFIG.sharedStrategies,
    tabCounts = BENCH_CONFIG.tabCounts,
    queueMessages = BENCH_CONFIG.bench05QueueMessages,
    missedMessages = BENCH_CONFIG.bench05MissedMessages
} = {}) {
    const ownsBrowser = !browser;
    const activeBrowser = browser ?? await chromium.launch({ headless: true });
    const results = [];

    try {
        for (const mode of modes) {
            for (const tabs of tabCounts) {
                const row = await measurePoint(
                    activeBrowser,
                    mode,
                    tabs,
                    queueMessages,
                    missedMessages
                );
                results.push(row);
                console.log(
                    `[BENCH-05] mode=${row.mode} tabs=${row.tabs} recoveryMs=${row.recoveryMs}ms`
                );
            }
        }

        return results;
    } finally {
        if (ownsBrowser) {
            await activeBrowser.close();
        }
    }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
    const results = await runBench05();
    console.table(results);
}
