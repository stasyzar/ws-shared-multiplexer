export function round2(value) {
    return Math.round(value * 100) / 100;
}

export function bytesToMB(bytes) {
    return round2(bytes / (1024 * 1024));
}

function cleanNumbers(values) {
    if (!Array.isArray(values)) return [];
    return values.filter((v) => typeof v === 'number' && Number.isFinite(v));
}

function percentileFromSorted(sorted, p) {
    if (sorted.length === 0) return null;
    const rank = Math.ceil((p / 100) * sorted.length);
    const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
    return round2(sorted[index]);
}

export function percentile(values, p) {
    const sorted = cleanNumbers(values).sort((a, b) => a - b);
    return percentileFromSorted(sorted, p);
}

export function summarizeLatencies(values) {
    const sorted = cleanNumbers(values).sort((a, b) => a - b);
    if (sorted.length === 0) {
        return { count: 0, min: null, p50: null, p95: null, max: null, mean: null };
    }

    const sum = sorted.reduce((acc, v) => acc + v, 0);

    return {
        count: sorted.length,
        min: round2(sorted[0]),
        p50: percentileFromSorted(sorted, 50),
        p95: percentileFromSorted(sorted, 95),
        max: round2(sorted[sorted.length - 1]),
        mean: round2(sum / sorted.length)
    };
}
