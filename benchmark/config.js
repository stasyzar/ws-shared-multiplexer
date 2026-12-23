import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseTabCounts(raw) {
    if (!raw) return [1, 5, 10, 20, 50];
    return raw
        .split(',')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
}

export const BENCH_CONFIG = {
    port: Number(process.env.BENCH_PORT) || 3001,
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

    resultsDir: path.join(__dirname, 'results'),
    chartsDir: path.join(__dirname, 'charts')
};
