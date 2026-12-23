import { chromium } from '@playwright/test';
import { pathToFileURL } from 'url';
import { BENCH_CONFIG } from './config.js';
import { startServer, stopServer } from './server-control.js';
import { openTabs } from './browser-helpers.js';
import { summarizeLatencies } from './stats.js';

const MESSAGE_TIMEOUT_MS = 10000;

async function selectTargetPage(pages, mode) {
    if (mode !== 'leader' || pages.length <= 1) {
        return pages[0];
    }

    for (const page of pages) {
        const badge = await page.locator('#tab-id-badge').textContent();
        if (badge && badge.trim().startsWith('FOLLOWER')) {
            return page;
        }
    }

    throw new Error('Expected at least one FOLLOWER tab in leader mode when tabs > 1');
}

async function measureInPageRtt(page, warmupCount, messageCount, timeoutMs = MESSAGE_TIMEOUT_MS) {
    return page.evaluate(
        async ({ warmup, total, timeout }) => {
            const logList = document.getElementById('log-list');
            const pending = new Map();

            const observer = new MutationObserver((mutations) => {
                const now = performance.now();
                for (const mutation of mutations) {
                    for (const node of mutation.addedNodes) {
                        const text = (node.textContent || '').trim();
                        for (const [marker, complete] of pending) {
                            if (text.endsWith(`Server confirmed: ${marker}`)) {
                                pending.delete(marker);
                                complete(now);
                                break;
                            }
                        }
                    }
                }
            });

            observer.observe(logList, { childList: true });

            const sendAndWait = (marker) =>
                new Promise((resolve, reject) => {
                    const start = performance.now();
                    const timer = setTimeout(() => {
                        pending.delete(marker);
                        reject(new Error(`Timed out waiting for response to ${marker} after ${timeout}ms`));
                    }, timeout);

                    pending.set(marker, (done) => {
                        clearTimeout(timer);
                        resolve(done - start);
                    });

                    window.client.send(marker);
                });

            try {
                for (let i = 1; i <= warmup; i++) {
                    await sendAndWait(`bench02-warmup-${i}`);
                }

                const samples = [];
                for (let i = 1; i <= total; i++) {
                    const dt = await sendAndWait(`bench02-msg-${i}`);
                    samples.push(dt);
                }
                return samples;
            } finally {
                observer.disconnect();
            }
        },
        { warmup: warmupCount, total: messageCount, timeout: timeoutMs }
    );
}

async function measurePoint(browser, mode, tabs, warmupCount, messageCount) {
    const server = await startServer({ port: BENCH_CONFIG.port });
    let context = null;

    try {
        context = await browser.newContext();
        const pages = await openTabs(context, server.baseUrl, mode, tabs);
        const targetPage = await selectTargetPage(pages, mode);
        const samples = await measureInPageRtt(targetPage, warmupCount, messageCount);

        return {
            scenario: 'BENCH-02',
            mode,
            tabs,
            samples
        };
    } finally {
        if (context) await context.close();
        await stopServer(server);
    }
}

export async function runBench02({
    browser,
    modes = BENCH_CONFIG.modes,
    tabCounts = BENCH_CONFIG.tabCounts,
    warmupMessages = BENCH_CONFIG.warmupMessages,
    messageCount = BENCH_CONFIG.bench02Messages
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
                    `[BENCH-02] mode=${row.mode} tabs=${row.tabs} samples=${row.samples.length}`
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
    const results = await runBench02();
    console.table(
        results.map(({ scenario, mode, tabs, samples }) => ({
            scenario,
            mode,
            tabs,
            ...summarizeLatencies(samples)
        }))
    );
}
