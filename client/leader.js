export function initLeaderMode(onMessageCallback, onStatusCallback = null) {

    let tabId = sessionStorage.getItem('tab_id');
    if (!tabId) {
        tabId = 'tab_' + crypto.randomUUID();
        sessionStorage.setItem('tab_id', tabId);
    }

    const channel = new BroadcastChannel('ws-leader-election-channel');

    let isLeader = false;
    let socket = null;
    let lastSeq = 0;
    let lastStatusPayload = { state: 'DISCONNECTED', activeTabs: 0, queuedMessages: 0 };

    if (typeof onStatusCallback === 'function') {
        onStatusCallback({ type: 'ROLE_CHANGE', role: 'FOLLOWER', isLeader: false });
    }
    channel.postMessage({ type: 'REQUEST_STATUS' });

    channel.onmessage = (event) => {
        const msg = event.data;

        if (isLeader && msg.type === 'SEND_TO_SERVER') {
            if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(msg.payload);
            }
        } else if (isLeader && msg.type === 'REQUEST_STATUS') {
            channel.postMessage({ type: 'STATUS_UPDATE', payload: lastStatusPayload });
        }

        if (!isLeader) {
            if (msg.type === 'SERVER_MESSAGE') {
                if (msg.seq && msg.seq > lastSeq) {
                    lastSeq = msg.seq;
                }
                onMessageCallback(msg.payload);
            } else if (msg.type === 'STATUS_UPDATE') {
                if (typeof onStatusCallback === 'function') {
                    onStatusCallback(msg);
                }
            }
        }
    };


    navigator.locks.request('ws-leader-lock', () => {
        isLeader = true;
        console.log(`[LeaderElection] Tab ${tabId} became LEADER!`);

        if (typeof onStatusCallback === 'function') {
            onStatusCallback({ type: 'ROLE_CHANGE', role: 'LEADER', isLeader: true });
        }

        socket = new WebSocket(`ws://${location.host}`);

        socket.onopen = () => {
            lastStatusPayload = { state: 'CONNECTED', activeTabs: 1, queuedMessages: 0 };
            const statusMsg = {
                type: 'STATUS_UPDATE',
                payload: lastStatusPayload
            };
            if (typeof onStatusCallback === 'function') onStatusCallback(statusMsg);
            channel.postMessage(statusMsg);

            if (lastSeq > 0) {
                socket.send(JSON.stringify({ type: 'SYNC', lastSeq }));
            }
        };

        socket.onmessage = (event) => {
            let text = event.data;
            let seqNum = null;
            try {
                const msg = JSON.parse(event.data);
                if (msg.type === 'SYNC_RESET') {
                    lastSeq = 0;
                    return;
                }
                if (msg.type === 'DATA') {
                    if (msg.seq <= lastSeq) return;
                    lastSeq = msg.seq;
                    seqNum = msg.seq;
                    text = `[#${msg.seq}] ${msg.payload}`;
                }
            } catch {
            }
            onMessageCallback(text);
            channel.postMessage({ type: 'SERVER_MESSAGE', payload: text, seq: seqNum });

        };

        socket.onclose = () => {
            lastStatusPayload = { state: 'DISCONNECTED', activeTabs: 0, queuedMessages: 0 };
            const statusMsg = {
                type: 'STATUS_UPDATE',
                payload: lastStatusPayload
            };
            if (typeof onStatusCallback === 'function') onStatusCallback(statusMsg);
            channel.postMessage(statusMsg);
        };

        return new Promise(() => { });
    });

    return {
        send: (text) => {
            if (isLeader) {
                if (socket && socket.readyState === WebSocket.OPEN) {
                    socket.send(text);
                }
            } else {
                channel.postMessage({
                    type: 'SEND_TO_SERVER',
                    payload: text
                });
            }
        }
    };
}