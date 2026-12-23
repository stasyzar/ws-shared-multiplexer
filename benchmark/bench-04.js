import { chromium } from '@playwright/test';
import { pathToFileURL } from 'url';
import { BENCH_CONFIG } from './config.js';
import { startServer, stopServer } from './server-control.js';
import { openConnectedTab, openTabs } from './browser-helpers.js';
import { round2 } from './stats.js';

const FAILOVER_TIMEOUT_MS = 15000;

async function splitLeaderAndFollowers(pages) {
    let leaderPage = null;
    const followers = [];

    for (const page of pages) {
        const badge = await page.locator('#tab-id-badge').textContent();
        if (!leaderPage && badge && badge.trim().startsWith('LEADER')) {
            leaderPage = page;
        } else {
            followers.push(page);
        }
    }

    if (!leaderPage) {
        throw new Error('Could not find active LEADER tab');
    }

    return { leaderPage, followers };
}

async function sendWarmupMessages(externalPage, allPages, count) {
    for (let i = 1; i <= count; i++) {
        const marker = `bench04-warmup-${i}`;
        await externalPage.evaluate((text) => window.client.send(text), marker);

        await Promise.all(
            allPages.map((page) =>
                page.waitForFunction(
                    (expected) =>
                        (document.getElementById('log-list')?.textContent || '').includes(
                            `Server confirmed: ${expected}`
                        ),
                    marker,
                    { timeout: FAILOVER_TIMEOUT_MS }
                )
            )
        );
    }
}

async function installFailoverWatchers(followers, marker) {
    await Promise.all(
        followers.map((page) =>
            page.evaluate((expectedMarker) => {
                const badgeEl = document.getElementById('tab-id-badge');
                const stateEl = document.getElementById('val-state');
                const logEl = document.getElementById('log-list');

                const isReady = () => {
                    const badge = (badgeEl?.textContent || '').trim();
                    const state = (stateEl?.textContent || '').trim();
                    const logText = logEl?.textContent || '';
                    return (
                        badge.startsWith('LEADER') &&
                        state === 'CONNECTED' &&
                        logText.includes(`Server confirmed: ${expectedMarker}`)
                    );
                };

                if (isReady()) {
                    window.__bench04LeaderReady();
                    return;
                }

                const observer = new MutationObserver(() => {
                    if (isReady()) {
                        observer.disconnect();
                        window.__bench04LeaderReady();
                    }
                });

                const watchOpts = { childList: true, characterData: true, subtree: true };
                if (badgeEl) observer.observe(badgeEl, watchOpts);
                if (stateEl) observer.observe(stateEl, watchOpts);
                if (logEl) observer.observe(logEl, watchOpts);
            }, marker)
        )
    );
}

async function measurePoint(browser, tabs, warmupMessages) {
    const server = await startServer({ port: BENCH_CONFIG.port });
    let leaderContext = null;
    let externalContext = null;

    try {
        leaderContext = await browser.newContext();
        externalContext = await browser.newContext();

        const pages = await openTabs(leaderContext, server.baseUrl, 'leader', tabs);
        const externalPage = await openConnectedTab(externalContext, server.baseUrl, 'direct');

        const { leaderPage, followers } = await splitLeaderAndFollowers(pages);
        await sendWarmupMessages(externalPage, pages, warmupMessages);

        const missedMarker = `bench04-missed-${Date.now()}`;
        let resolveReady;
        let rejectReady;
        const readyPromise = new Promise((resolve, reject) => {
            resolveReady = resolve;
            rejectReady = reject;
        });
        readyPromise.catch(() => {});

        let settled = false;
        await leaderContext.exposeFunction('__bench04LeaderReady', () => {
            if (!settled) {
                settled = true;
                resolveReady();
            }
        });

        await installFailoverWatchers(followers, missedMarker);

        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                rejectReady(new Error(`Failover timed out after ${FAILOVER_TIMEOUT_MS}ms`));
            }
        }, FAILOVER_TIMEOUT_MS);

        const t0 = performance.now();
        try {
            await leaderPage.close();
            await externalPage.evaluate((text) => window.client.send(text), missedMarker);
            await readyPromise;
        } finally {
            clearTimeout(timer);
        }

        const recoveryMs = round2(performance.now() - t0);

        return {
            scenario: 'BENCH-04',
            mode: 'leader',
            tabs,
            recoveryMs,
            missedSynced: true
        };
    } finally {
        if (leaderContext) await leaderContext.close();
        if (externalContext) await externalContext.close();
        await stopServer(server);
    }
}

export async function runBench04({
    browser,
    tabCounts = BENCH_CONFIG.tabCounts,
    warmupMessages = BENCH_CONFIG.bench04WarmupMessages
} = {}) {
    const validTabCounts = tabCounts.filter((n) => n >= 2);
    if (validTabCounts.length === 0) return [];

    const ownsBrowser = !browser;
    const activeBrowser = browser ?? await chromium.launch({ headless: true });
    const results = [];

    try {
        for (const tabs of validTabCounts) {
            const row = await measurePoint(activeBrowser, tabs, warmupMessages);
            results.push(row);
            console.log(
                `[BENCH-04] tabs=${row.tabs} recoveryMs=${row.recoveryMs}ms missedSynced=${row.missedSynced}`
            );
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
    const results = await runBench04();
    console.table(results);
}
