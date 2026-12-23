import http from 'http';
import express from 'express';
import path from 'path';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

let seq = 0;
const MAX_HISTORY = 150;
const messageHistory = [];

app.use(express.static(path.join(__dirname, '../client')));

app.get('/metrics', (req, res) => {
    if (req.query.gc === '1' && typeof global.gc === 'function') {
        global.gc();
    }
    res.json({
        activeSockets: wss.clients.size,
        currentSeq: seq,
        historySize: messageHistory.length,
        memory: process.memoryUsage()
    });
});

wss.on('connection', (socket) => {
    console.log(`[+] Client connected! Total active sockets: ${wss.clients.size}`);

    socket.on('message', (data) => {
        const rawText = data.toString();

        try {
            const parsed = JSON.parse(rawText);
            if (parsed && parsed.type === 'SYNC') {
                const clientLastSeq = Number(parsed.lastSeq) || 0;
                if (clientLastSeq > seq) {
                    socket.send(JSON.stringify({ type: 'SYNC_RESET' }));
                    messageHistory.forEach((item) => {
                        socket.send(JSON.stringify(item));
                    });
                    console.log(`[Sync] Server restarted. Reset client seq from ${clientLastSeq} to ${seq}`);
                    return;
                }
                const missed = messageHistory.filter((item) => item.seq > clientLastSeq);
                missed.forEach((item) => {
                    socket.send(JSON.stringify(item));
                });
                console.log(`[Sync] Sent ${missed.length} missed message(s) after seq=${clientLastSeq}`);
                return;
            }
        } catch {
        }

        console.log(`[Message received]: ${data}`);

        const entry = {
            type: 'DATA',
            seq: ++seq,
            payload: `Server confirmed: ${rawText}`
        };

        messageHistory.push(entry);
        if (messageHistory.length > MAX_HISTORY) {
            messageHistory.shift();
        }

        const serialized = JSON.stringify(entry);
        wss.clients.forEach((client) => {
            if (client.readyState === socket.OPEN) {
                client.send(serialized);
            }
        });
    });

    socket.on('close', () => {
        console.log(`[-] Client disconnected. Total active sockets: ${wss.clients.size}`);
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`🚀 Server is running on http://localhost:${PORT}`);
});