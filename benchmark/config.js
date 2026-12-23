import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALL_SCENARIOS = ['01', '02', '03', '04', '05'];

function parseTabCounts(raw) {
    if (!raw) return [1, 5, 10, 20, 50];
    return raw
        .split(',')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
}

function parsePositiveInt(raw, fallback) {
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseScenarios(raw) {
    if (!raw) return ALL_SCENARIOS;
    const requested = raw
        .split(',')
        .map((item) => item.trim().toLowerCase().replace(/^bench-?/, '').padStart(2, '0'))
        .filter((code) => ALL_SCENARIOS.includes(code));

    if (requested.length === 0) {
        throw new Error(`Invalid BENCH_SCENARIOS="${raw}". Expected comma-separated values from: ${ALL_SCENARIOS.join(', ')}`);
    }

    return [...new Set(requested)];
}

export const BENCH_CONFIG = {
    port: Number(process.env.BENCH_PORT) || 3001,
    runs: parsePositiveInt(process.env.BENCH_RUNS, 5),
    scenarios: parseScenarios(process.env.BENCH_SCENARIOS),
    tabCounts: parseTabCounts(process.env.BENCH_TABS),
    openBatchSize: 10,
    stabilizeDelayMs: 500,
    connectTimeoutMs: 30000,

    modes: ['direct', 'shared-ports', 'shared-broadcast', 'leader'],
    sharedStrategies: ['shared-ports', 'shared-broadcast'],

    warmupMessages: 10,
    bench02Messages: 100,
    bench03Messages: 50,
    bench04WarmupMessages: 2,
    bench05QueueMessages: 50,
    bench05MissedMessages: 50,

    resultsDir: path.join(__dirname, 'results')
};
