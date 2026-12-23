import { chromium } from '@playwright/test';
import { pathToFileURL } from 'url';
import { BENCH_CONFIG } from './config.js';
import { startServer, stopServer } from './server-control.js';
import { openTabs } from './browser-helpers.js';
import { summarizeLatencies } from './stats.js';

const FANOUT_TIMEOUT_MS = 10000;
const CONFIRMED_PREFIX = 'Server confirmed: ';

async function installLogObservers(pages, prefix) {
    await Promise.all(
        pages.map((page, tabIndex) =>
            page.evaluate(
                ({ idx, confirmedPrefix }) => {
                    const logList = document.getElementById('log-list');
                    const observer = new MutationObserver((mutations) => {
                        const now = performance.timeOrigin + performance.now();
                        for (const mutation of mutations) {
                            for (const node of mutation.addedNodes) {
                                const text = (node.textContent || '').trim();
                                const pos = text.indexOf(confirmedPrefix);
                                if (pos !== -1) {
                                    const marker = text.slice(pos + confirmedPrefix.length);
                                    window.__bench03Notify(marker, idx, now);
                                }
                            }
                        }
                    });
                    observer.observe(logList, { childList: true });
                },
                { idx: tabIndex, confirmedPrefix: prefix }
            )
        )
    );
}

function sendAndWaitFanout(pages, inflight, marker) {
    return new Promise((resolve, reject) => {
        const entry = {
            remainingTabs: new Set(pages.map((_, idx) => idx)),
            sentAt: null,
            maxReceivedAt: 0,
            timer: null,
            tryFinish: () => {
                if (entry.sentAt !== null && entry.remainingTabs.size === 0) {
                    clearTimeout(entry.timer);
                    inflight.delete(marker);
                    resolve(Math.max(0, entry.maxReceivedAt - entry.sentAt));
                }
            }
        };

        entry.timer = setTimeout(() => {
            inflight.delete(marker);
            reject(
                new Error(
                    `Timed out waiting for ${entry.remainingTabs.size} tab(s) on ${marker}`
                )
            );
        }, FANOUT_TIMEOUT_MS);

        inflight.set(marker, entry);

        pages[0].evaluate((text) => {
            const t0 = performance.timeOrigin + performance.now();
            window.client.send(text);
            return t0;
        }, marker).then((sentAt) => {
            entry.sentAt = sentAt;
            entry.tryFinish();
        }).catch((err) => {
            clearTimeout(entry.timer);
            inflight.delete(marker);
            reject(err);
        });
    });
}

async function measureFanout(context, pages, warmupCount, messageCount) {
    const inflight = new Map();

    await context.exposeFunction('__bench03Notify', (marker, tabIndex, receivedAt) => {
        const entry = inflight.get(marker);
        if (!entry) return;

        entry.remainingTabs.delete(tabIndex);
        if (receivedAt > entry.maxReceivedAt) {
            entry.maxReceivedAt = receivedAt;
        }
        entry.tryFinish();
    });

    await installLogObservers(pages, CONFIRMED_PREFIX);

    for (let i = 1; i <= warmupCount; i++) {
        await sendAndWaitFanout(pages, inflight, `bench03-warmup-${i}`);
    }

    const samples = [];
    for (let i = 1; i <= messageCount; i++) {
        const dt = await sendAndWaitFanout(pages, inflight, `bench03-msg-${i}`);
        samples.push(dt);
    }

    return samples;
}

async function measurePoint(browser, mode, tabs, warmupCount, messageCount) {
    const server = await startServer({ port: BENCH_CONFIG.port });
    let context = null;

    try {
        context = await browser.newContext();
        const pages = await openTabs(context, server.baseUrl, mode, tabs);
        const samples = await measureFanout(context, pages, warmupCount, messageCount);

        return {
            scenario: 'BENCH-03',
            mode,
            tabs,
            samples
        };
    } finally {
        if (context) await context.close();
        await stopServer(server);
    }
}

export async function runBench03({
    browser,
    modes = BENCH_CONFIG.sharedStrategies,
    tabCounts = BENCH_CONFIG.tabCounts,
    warmupMessages = BENCH_CONFIG.warmupMessages,
    messageCount = BENCH_CONFIG.bench03Messages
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
                    warmupMessages,
                    messageCount
                );
                results.push(row);
                console.log(
                    `[BENCH-03] mode=${row.mode} tabs=${row.tabs} samples=${row.samples.length}`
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
    const results = await runBench03();
    console.table(
        results.map(({ scenario, mode, tabs, samples }) => ({
            scenario,
            mode,
            tabs,
            ...summarizeLatencies(samples)
        }))
    );
}
