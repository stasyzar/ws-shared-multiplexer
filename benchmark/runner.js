import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { pathToFileURL } from 'url';
import { chromium } from '@playwright/test';
import { BENCH_CONFIG } from './config.js';
import { percentile, round2, summarizeLatencies } from './stats.js';
import { runBench01 } from './bench-01.js';
import { runBench02 } from './bench-02.js';
import { runBench03 } from './bench-03.js';
import { runBench04 } from './bench-04.js';
import { runBench05 } from './bench-05.js';

const SCENARIO_RUNNERS = {
    '01': runBench01,
    '02': runBench02,
    '03': runBench03,
    '04': runBench04,
    '05': runBench05
};

const DERIVED_DIFF_SPECS = [
    {
        scenario: 'BENCH-02',
        baseMode: 'direct',
        pairs: [
            ['p50', 'overheadP50Ms'],
            ['p95', 'overheadP95Ms']
        ]
    },
    {
        scenario: 'BENCH-03',
        baseMode: 'shared-ports',
        pairs: [
            ['p50', 'diffFromPortsP50Ms'],
            ['p95', 'diffFromPortsP95Ms']
        ]
    },
    {
        scenario: 'BENCH-05',
        baseMode: 'shared-ports',
        pairs: [['recoveryMs', 'diffFromPortsMs']]
    }
];

const ID_FIELDS = new Set(['run', 'scenario', 'mode', 'tabs']);
const DERIVED_FIELDS = new Set(
    DERIVED_DIFF_SPECS.flatMap((spec) => spec.pairs.map(([, diffKey]) => diffKey))
);

const CSV_COLUMNS = [
    'scenario',
    'mode',
    'tabs',
    'runs',
    'activeSockets',
    'baselineHeapMB',
    'finalHeapMB',
    'heapDeltaMB',
    'count',
    'min',
    'p50',
    'p95',
    'max',
    'mean',
    'overheadP50Ms',
    'overheadP95Ms',
    'diffFromPortsP50Ms',
    'diffFromPortsP95Ms',
    'queuedCount',
    'missedCount',
    'recoveryMs',
    'diffFromPortsMs',
    'missedSynced'
];

function applyDerivedDiffs(summary) {
    for (const spec of DERIVED_DIFF_SPECS) {
        const scenarioRows = summary.filter((row) => row.scenario === spec.scenario);
        if (scenarioRows.length === 0) continue;

        const baseByTabs = new Map(
            scenarioRows
                .filter((row) => row.mode === spec.baseMode)
                .map((row) => [row.tabs, row])
        );

        for (const row of scenarioRows) {
            const base = baseByTabs.get(row.tabs);
            for (const [metricKey, diffKey] of spec.pairs) {
                row[diffKey] =
                    base && row[metricKey] != null && base[metricKey] != null
                        ? round2(row[metricKey] - base[metricKey])
                        : null;
            }
        }
    }
}

export function aggregateResults(rawRuns) {
    const groups = new Map();

    for (const row of rawRuns) {
        const key = `${row.scenario}|${row.mode}|${row.tabs}`;
        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key).push(row);
    }

    const summary = [];

    for (const rows of groups.values()) {
        const first = rows[0];
        const aggregated = {
            scenario: first.scenario,
            mode: first.mode,
            tabs: first.tabs,
            runs: rows.length
        };

        if (rows.some((row) => Array.isArray(row.samples))) {
            const allSamples = rows.flatMap((row) => (Array.isArray(row.samples) ? row.samples : []));
            Object.assign(aggregated, summarizeLatencies(allSamples));
            summary.push(aggregated);
            continue;
        }

        const metricKeys = new Set();
        for (const row of rows) {
            for (const key of Object.keys(row)) {
                if (!ID_FIELDS.has(key) && !DERIVED_FIELDS.has(key)) {
                    metricKeys.add(key);
                }
            }
        }

        for (const key of metricKeys) {
            const values = rows.map((row) => row[key]).filter((v) => v !== undefined && v !== null);
            if (values.length === 0) {
                aggregated[key] = null;
            } else if (values.every((v) => typeof v === 'boolean')) {
                aggregated[key] = values.every(Boolean);
            } else {
                aggregated[key] = percentile(values, 50);
            }
        }

        summary.push(aggregated);
    }

    applyDerivedDiffs(summary);
    return summary;
}

function escapeCsvCell(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function toCsv(rows) {
    const header = CSV_COLUMNS.join(',');
    const lines = rows.map((row) =>
        CSV_COLUMNS.map((col) => escapeCsvCell(row[col])).join(',')
    );
    return [header, ...lines].join('\n') + '\n';
}

async function persistResults(resultsDir, payload) {
    await mkdir(resultsDir, { recursive: true });

    const jsonPath = path.join(resultsDir, 'results.json');
    const csvPath = path.join(resultsDir, 'results.csv');

    await Promise.all([
        writeFile(jsonPath, JSON.stringify(payload, null, 2) + '\n', 'utf8'),
        writeFile(csvPath, toCsv(payload.summary), 'utf8')
    ]);

    return { jsonPath, csvPath };
}

const CHROMIUM_ARGS = [
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
];

export async function runAllBenchmarks({
    runs = BENCH_CONFIG.runs,
    scenarios = BENCH_CONFIG.scenarios,
    tabCounts = BENCH_CONFIG.tabCounts,
    resultsDir = BENCH_CONFIG.resultsDir
} = {}) {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
    const rawRuns = [];
    let latestPayload = null;
    let savedPaths = null;

    try {
        for (let run = 1; run <= runs; run++) {
            console.log(`\n=== Benchmark round ${run}/${runs} (scenarios=${scenarios.join(',')}, tabs=${tabCounts.join(',')}) ===`);

            for (const code of scenarios) {
                const runScenario = SCENARIO_RUNNERS[code];
                if (!runScenario) {
                    throw new Error(`Unknown benchmark scenario code: ${code}`);
                }

                const rows = await runScenario({ browser, tabCounts });
                for (const row of rows) {
                    rawRuns.push({ run, ...row });
                }
            }

            const summary = aggregateResults(rawRuns);
            latestPayload = {
                meta: {
                    generatedAt: new Date().toISOString(),
                    completedRuns: run,
                    targetRuns: runs,
                    scenarios,
                    tabCounts,
                    modes: BENCH_CONFIG.modes
                },
                summary,
                rawRuns
            };

            savedPaths = await persistResults(resultsDir, latestPayload);
        }

        return { ...latestPayload, ...savedPaths };
    } finally {
        await browser.close();
    }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
    const result = await runAllBenchmarks();
    console.log('\n=== Median Summary ===');
    console.table(result.summary);
    console.log(`Saved JSON: ${result.jsonPath}`);
    console.log(`Saved CSV:  ${result.csvPath}`);
}
