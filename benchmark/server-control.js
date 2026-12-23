import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, '../server/server.js');

const DEFAULT_PORT = 3001;
const DEFAULT_TIMEOUT_MS = 10000;
const POLL_INTERVAL_MS = 100;
const KILL_GRACE_MS = 2000;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(baseUrl, child, getStderr, timeoutMs) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        if (child.exitCode !== null || child.signalCode !== null) {
            const details = getStderr().trim();
            throw new Error(
                `Server exited early (code=${child.exitCode}, signal=${child.signalCode})` +
                (details ? `: ${details}` : '')
            );
        }

        try {
            const res = await fetch(`${baseUrl}/metrics`);
            if (res.ok) return;
        } catch {
        }

        await sleep(POLL_INTERVAL_MS);
    }

    await stopServer(child);
    throw new Error(`Server did not respond at ${baseUrl}/metrics within ${timeoutMs}ms`);
}

export async function startServer({ port = DEFAULT_PORT, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const baseUrl = `http://localhost:${port}`;
    const child = spawn(process.execPath, ['--expose-gc', SERVER_PATH], {
        env: { ...process.env, PORT: String(port) },
        stdio: ['ignore', 'ignore', 'pipe']
    });

    let stderrOutput = '';
    child.stderr.on('data', (chunk) => {
        if (stderrOutput.length < 4096) {
            stderrOutput += chunk.toString();
        }
    });

    await waitForServer(baseUrl, child, () => stderrOutput, timeoutMs);
    return { child, port, baseUrl };
}

export async function stopServer(target) {
    const child = target?.child ?? target;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
        return;
    }

    await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(forceTimer);
            resolve();
        };

        const forceTimer = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill('SIGKILL');
            }
            finish();
        }, KILL_GRACE_MS);

        child.once('exit', finish);
        child.kill('SIGTERM');
    });
}
