function roundMs(value) {
    return Math.round(value * 100) / 100;
}

function cleanNumbers(values) {
    if (!Array.isArray(values)) return [];
    return values.filter((v) => typeof v === 'number' && Number.isFinite(v));
}

function percentileFromSorted(sorted, p) {
    if (sorted.length === 0) return null;
    const rank = Math.ceil((p / 100) * sorted.length);
    const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
    return roundMs(sorted[index]);
}

/**
 * Computes the p-th percentile (0..100) using the nearest-rank method.
 */
export function percentile(values, p) {
    const sorted = cleanNumbers(values).sort((a, b) => a - b);
    return percentileFromSorted(sorted, p);
}

/**
 * Summarizes latency samples into count, min, p50, p95, max, and mean (in ms).
 */
export function summarizeLatencies(values) {
    const sorted = cleanNumbers(values).sort((a, b) => a - b);
    if (sorted.length === 0) {
        return { count: 0, min: null, p50: null, p95: null, max: null, mean: null };
    }

    const sum = sorted.reduce((acc, v) => acc + v, 0);

    return {
        count: sorted.length,
        min: roundMs(sorted[0]),
        p50: percentileFromSorted(sorted, 50),
        p95: percentileFromSorted(sorted, 95),
        max: roundMs(sorted[sorted.length - 1]),
        mean: roundMs(sum / sorted.length)
    };
}
