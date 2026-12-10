export function initDirectMode(onMessageCallback, onStatusCallback = null) {
    const socket = new WebSocket(`ws://${location.host}`);

    socket.onopen = () => {
        if (typeof onStatusCallback === 'function') {
            onStatusCallback({
                type: 'STATUS_UPDATE',
                payload: { state: 'CONNECTED', activeTabs: 1, queuedMessages: 0 }
            });
        }
    };

    socket.onclose = () => {
        if (typeof onStatusCallback === 'function') {
            onStatusCallback({
                type: 'STATUS_UPDATE',
                payload: { state: 'DISCONNECTED', activeTabs: 0, queuedMessages: 0 }
            });
        }
    };

    socket.onmessage = (event) => {
        try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'DATA') {
                onMessageCallback(`[#${msg.seq}] ${msg.payload}`);
                return;
            }
        } catch {
        }
        onMessageCallback(event.data);
    }

    return {
        send: (text) => {
            if (socket.readyState === WebSocket.OPEN) {
                socket.send(text);
            }
        }
    };
}