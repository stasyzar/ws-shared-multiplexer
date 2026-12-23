import { chromium } from '@playwright/test';
import { pathToFileURL } from 'url';
import WebSocket from 'ws';
import { BENCH_CONFIG } from './config.js';
import { startServer, stopServer } from './server-control.js';
import { openTabs, sleep } from './browser-helpers.js';
import { bytesToMB } from './stats.js';

async function fetchMetrics(baseUrl, gc = false) {
    const query = gc ? '?gc=1' : '';
    const res = await fetch(`${baseUrl}/metrics${query}`);
    if (!res.ok) {
        throw new Error(`Failed to fetch /metrics: HTTP ${res.status}`);
    }
    return res.json();
}

async function warmupServer(baseUrl) {
    const warmupRes = await fetch(`${baseUrl}/`);
    await warmupRes.text();
    if (!warmupRes.ok) {
        throw new Error(`Failed to fetch /: HTTP ${warmupRes.status}`);
    }

    const wsUrl = baseUrl.replace(/^http/, 'ws');
    await new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        ws.once('open', () => ws.send('bench01-warmup'));
        ws.once('message', () => ws.close());
        ws.once('close', () => resolve());
        ws.once('error', reject);
    });
}

async function measurePoint(browser, mode, tabs) {
    const server = await startServer({ port: BENCH_CONFIG.port });
    let context = null;

    try {
        context = await browser.newContext();
        await warmupServer(server.baseUrl);

        let baseline = await fetchMetrics(server.baseUrl, true);
        for (let attempt = 0; attempt < 10 && baseline.activeSockets !== 0; attempt++) {
            await sleep(20);
            baseline = await fetchMetrics(server.baseUrl, true);
        }
        if (baseline.activeSockets !== 0) {
            throw new Error(
                `[BENCH-01] Expected 0 active sockets after warmup, got ${baseline.activeSockets}`
            );
        }
        const baselineHeap = baseline.memory.heapUsed;

        await openTabs(context, server.baseUrl, mode, tabs);
        await sleep(BENCH_CONFIG.stabilizeDelayMs);

        const after = await fetchMetrics(server.baseUrl, true);
        const expectedSockets = mode === 'direct' ? tabs : 1;
        if (after.activeSockets !== expectedSockets) {
            throw new Error(
                `[BENCH-01] Expected ${expectedSockets} active socket(s) for mode=${mode}, tabs=${tabs}, got ${after.activeSockets}`
            );
        }

        return {
            scenario: 'BENCH-01',
            mode,
            tabs,
            activeSockets: after.activeSockets,
            baselineHeapMB: bytesToMB(baselineHeap),
            finalHeapMB: bytesToMB(after.memory.heapUsed),
            heapDeltaMB: bytesToMB(after.memory.heapUsed - baselineHeap)
        };
    } finally {
        await context?.close();
        await stopServer(server);
    }
}

export async function runBench01({
    browser,
    modes = BENCH_CONFIG.modes,
    tabCounts = BENCH_CONFIG.tabCounts
} = {}) {
    const ownsBrowser = !browser;
    const activeBrowser = browser ?? await chromium.launch({ headless: true });
    const results = [];

    try {
        for (const mode of modes) {
            for (const tabs of tabCounts) {
                const row = await measurePoint(activeBrowser, mode, tabs);
                results.push(row);
                console.log(
                    `[BENCH-01] mode=${row.mode} tabs=${row.tabs} sockets=${row.activeSockets} heapDelta=${row.heapDeltaMB}MB`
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
    const results = await runBench01();
    console.table(results);
}
